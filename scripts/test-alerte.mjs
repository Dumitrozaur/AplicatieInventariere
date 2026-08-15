// Verifica motorul de alerte: aceleasi interogari pe care le executa
// src-tauri/src/alerts.rs, rulate pe o baza curata.
//
// Ce ne intereseaza cel mai mult nu e ca alerta apare, ci ca NU apare de doua ori
// si ca dispare singura cand motivul dispare. Fara asta, utilizatorul invata sa
// ignore notificarile, si atunci toata faza 5 e degeaba.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const sql = readFileSync('d:/AplicatieInventariere/src-tauri/migrations/001_init.sql', 'utf8');
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
db.exec(sql);

let treceri = 0;
let caderi = 0;

function verifica(nume, real, asteptat) {
	const ok = JSON.stringify(real) === JSON.stringify(asteptat);
	if (ok) {
		treceri++;
		console.log(`  [OK]    ${nume}`);
	} else {
		caderi++;
		console.log(
			`  [PICAT] ${nume}\n           asteptat: ${JSON.stringify(asteptat)}\n           primit:   ${JSON.stringify(real)}`
		);
	}
}

const one = (q, ...p) => db.prepare(q).get(...p);
const all = (q, ...p) => db.prepare(q).all(...p);
const run = (q, ...p) => db.prepare(q).run(...p);

const MOMENT = '2026-08-14 10:00:00';
const PRAG = 0.8;

// --- oglinda motorului din Rust -------------------------------------------

function candidatiUzura() {
	return all(
		`SELECT u.id, u.label, u.meter_value AS valoare,
		        COALESCE(u.meter_limit, t.default_life) AS limita
		 FROM item_units u
		 JOIN item_types t ON t.id = u.item_type_id
		 JOIN categories c ON c.id = t.category_id
		 WHERE t.archived = 0
		   AND u.status NOT IN ('casat','la_reascutit','in_reparatie')
		   AND COALESCE(u.meter_limit, t.default_life) > 0
		   AND u.meter_value >= COALESCE(u.meter_limit, t.default_life) * ?`,
		PRAG
	).map((r) => ({
		source_type: 'uzura',
		source_id: String(r.id),
		severity: r.valoare >= r.limita ? 'critic' : 'avertisment',
		title:
			r.valoare >= r.limita
				? `${r.label} si-a atins durata de viata`
				: `${r.label} e la ${Math.round((r.valoare / r.limita) * 100)}%`
	}));
}

function candidatiStoc() {
	return all(
		`SELECT t.id, t.name, t.qty_on_hand AS stoc
		 FROM item_types t JOIN categories c ON c.id = t.category_id
		 WHERE t.archived = 0 AND c.tracking_mode = 'bulk'
		   AND t.min_qty IS NOT NULL AND t.qty_on_hand <= t.min_qty`
	).map((r) => ({
		source_type: 'stoc',
		source_id: String(r.id),
		severity: r.stoc <= 0 ? 'critic' : 'avertisment',
		title: r.stoc <= 0 ? `${r.name} s-a terminat` : `${r.name} e sub prag`
	}));
}

function candidatiTask(momentul, zileInainte = 3) {
	const limita = new Date(new Date(momentul.replace(' ', 'T')).getTime() + zileInainte * 864e5)
		.toISOString()
		.slice(0, 19)
		.replace('T', ' ');
	return all(
		`SELECT id, title, due_at FROM tasks
		 WHERE status IN ('deschis','in_lucru') AND due_at IS NOT NULL AND due_at <= ?`,
		limita
	).map((r) => ({
		source_type: 'task',
		source_id: String(r.id),
		severity: r.due_at < momentul ? 'critic' : 'avertisment',
		title: r.due_at < momentul ? `Termen depasit: ${r.title}` : `Se apropie: ${r.title}`
	}));
}

/** O rulare completa a motorului. Intoarce alertele de anuntat. */
function evalueaza(momentul = MOMENT) {
	const candidati = [...candidatiUzura(), ...candidatiStoc(), ...candidatiTask(momentul)];

	for (const c of candidati) {
		run(
			`INSERT OR IGNORE INTO alerts (source_type, source_id, severity, title, status, first_raised_at)
			 VALUES (?,?,?,?, 'noua', ?)`,
			c.source_type,
			c.source_id,
			c.severity,
			c.title,
			momentul
		);
		run(
			`UPDATE alerts
			 SET title = ?,
			     last_notified_at = CASE WHEN severity <> ? THEN NULL ELSE last_notified_at END,
			     severity = ?
			 WHERE source_type = ? AND source_id = ? AND status IN ('noua','vazuta','amanata')`,
			c.title,
			c.severity,
			c.severity,
			c.source_type,
			c.source_id
		);
	}

	for (const fel of ['uzura', 'stoc', 'task']) {
		const active = candidati.filter((c) => c.source_type === fel).map((c) => c.source_id);
		let q = `UPDATE alerts SET status='rezolvata', resolved_at=? WHERE status IN ('noua','vazuta','amanata') AND source_type=?`;
		if (active.length) q += ` AND source_id NOT IN (${active.map(() => '?').join(',')})`;
		run(q, momentul, fel, ...active);
	}

	run(
		`UPDATE alerts SET status='noua', snooze_until=NULL, last_notified_at=NULL
		 WHERE status='amanata' AND snooze_until IS NOT NULL AND snooze_until <= ?`,
		momentul
	);

	const deAnuntat = all(
		`SELECT id, title FROM alerts WHERE status='noua' AND last_notified_at IS NULL ORDER BY id`
	);
	for (const a of deAnuntat) {
		run('UPDATE alerts SET last_notified_at = ? WHERE id = ?', momentul, a.id);
	}
	return deAnuntat;
}

const active = () =>
	one(`SELECT COUNT(*) n FROM alerts WHERE status IN ('noua','vazuta','amanata')`).n;

/**
 * Alerte active de un anumit fel.
 *
 * Verificarile trebuie tintite pe tipul de sursa: „Emulsie" are prag minim 20 si
 * stoc 0 din start, deci genereaza o alerta de stoc de la prima evaluare. Un
 * numar total ar amesteca cele doua reguli si ar da rezultate care par gresite
 * fara sa fie.
 */
const activeDe = (fel) =>
	one(
		`SELECT COUNT(*) n FROM alerts WHERE status IN ('noua','vazuta','amanata') AND source_type=?`,
		fel
	).n;

// --- date de pornire -------------------------------------------------------

run(`INSERT INTO item_types (id,category_id,code,name,default_life) VALUES (1,1,'FR-08','Freza 8mm',100)`);
run(`INSERT INTO item_units (id,item_type_id,label,meter_limit) VALUES (1,1,'FR-08 #1',100)`);
run(`INSERT INTO item_types (id,category_id,code,name,unit,min_qty) VALUES (2,5,'EMU','Emulsie','litri',20)`);

// ---------------------------------------------------------------------------
console.log('\n=== UZURA: PRAGUL DE AVERTIZARE ===');
run(`INSERT INTO usage_log (unit_id,at,amount) VALUES (1,'2026-08-14 09:00:00',70)`);
evalueaza();
verifica('sub 80% nu se ridica nicio alerta de uzura', activeDe('uzura'), 0);
// prima evaluare a ridicat deja alerta de stoc pentru emulsie (prag 20, stoc 0)
verifica('dar consumabilul gol chiar alerteaza', activeDe('stoc'), 1);

run(`INSERT INTO usage_log (unit_id,at,amount) VALUES (1,'2026-08-14 09:10:00',15)`);
const la85 = evalueaza();
verifica('la 85% apare o alerta', la85.length, 1);
verifica('severitatea e avertisment', one(`SELECT severity s FROM alerts WHERE source_type='uzura'`).s, 'avertisment');

console.log('\n=== IDEMPOTENTA ===');
verifica('a doua rulare NU mai anunta nimic', evalueaza().length, 0);
verifica('a treia rulare la fel', evalueaza().length, 0);
verifica('exista o singura alerta de uzura', one(`SELECT COUNT(*) n FROM alerts WHERE source_type='uzura'`).n, 1);

console.log('\n=== AGRAVAREA REANUNTA ===');
run(`INSERT INTO usage_log (unit_id,at,amount) VALUES (1,'2026-08-14 09:30:00',20)`);
const la105 = evalueaza();
verifica('trecerea la 100% anunta din nou', la105.length, 1);
verifica('severitatea a devenit critic', one(`SELECT severity s FROM alerts WHERE source_type='uzura'`).s, 'critic');
verifica('tot o singura alerta, nu doua', one(`SELECT COUNT(*) n FROM alerts WHERE source_type='uzura'`).n, 1);
verifica('urmatoarea rulare tace din nou', evalueaza().length, 0);

console.log('\n=== INCHIDEREA AUTOMATA ===');
run(`UPDATE item_units SET meter_value=0, regrind_count=regrind_count+1, status='nou' WHERE id=1`);
evalueaza();
verifica('dupa reascutire alerta se inchide singura', activeDe('uzura'), 0);
verifica(
	'a fost marcata rezolvata, nu stearsa',
	one(`SELECT status s FROM alerts WHERE source_type='uzura'`).s,
	'rezolvata'
);

console.log('\n=== RIDICARE DIN NOU DUPA REZOLVARE ===');
run(`INSERT INTO usage_log (unit_id,at,amount) VALUES (1,'2026-08-14 09:40:00',90)`);
verifica('scula uzata din nou -> alerta noua', evalueaza().length, 1);
verifica('acum sunt doua randuri in istoric', one(`SELECT COUNT(*) n FROM alerts WHERE source_type='uzura'`).n, 2);
verifica('dar o singura alerta de uzura activa', activeDe('uzura'), 1);

console.log('\n=== SCULA TRIMISA LA REASCUTIT NU MAI ALERTEAZA ===');
run(`UPDATE item_units SET status='la_reascutit' WHERE id=1`);
evalueaza();
verifica('alerta se inchide cat timp e la reascutit', activeDe('uzura'), 0);
run(`UPDATE item_units SET status='in_uz' WHERE id=1`);
evalueaza();

console.log('\n=== STOC ===');
run(`INSERT INTO stock_moves (item_type_id,delta,reason) VALUES (2,15,'intrare')`);
evalueaza();
verifica('15 litri sub pragul de 20 -> avertisment', one(`SELECT severity s FROM alerts WHERE source_type='stoc' AND status<>'rezolvata'`).s, 'avertisment');
run(`INSERT INTO stock_moves (item_type_id,delta,reason) VALUES (2,-15,'consum')`);
evalueaza();
verifica('stoc zero -> critic', one(`SELECT severity s FROM alerts WHERE source_type='stoc' AND status<>'rezolvata'`).s, 'critic');
run(`INSERT INTO stock_moves (item_type_id,delta,reason) VALUES (2,100,'intrare')`);
evalueaza();
verifica('dupa reaprovizionare alerta dispare', one(`SELECT COUNT(*) n FROM alerts WHERE source_type='stoc' AND status<>'rezolvata'`).n, 0);

console.log('\n=== TASK-URI ===');
run(`INSERT INTO tasks (id,title,due_at,priority) VALUES (1,'Gresat masina','2026-08-13 23:59:00','normala')`);
run(`INSERT INTO tasks (id,title,due_at,priority) VALUES (2,'Comandat placute','2026-08-16 23:59:00','normala')`);
run(`INSERT INTO tasks (id,title,due_at,priority) VALUES (3,'Curatat filtru','2026-09-30 23:59:00','normala')`);
evalueaza();
verifica('termenul depasit e critic', one(`SELECT severity s FROM alerts WHERE source_type='task' AND source_id='1' AND status<>'rezolvata'`).s, 'critic');
verifica('termenul apropiat e avertisment', one(`SELECT severity s FROM alerts WHERE source_type='task' AND source_id='2' AND status<>'rezolvata'`).s, 'avertisment');
verifica('termenul indepartat nu produce alerta', one(`SELECT COUNT(*) n FROM alerts WHERE source_type='task' AND source_id='3'`).n, 0);

run(`UPDATE tasks SET status='facut' WHERE id=1`);
evalueaza();
verifica('bifarea task-ului inchide alerta', one(`SELECT COUNT(*) n FROM alerts WHERE source_type='task' AND source_id='1' AND status<>'rezolvata'`).n, 0);

console.log('\n=== AMANARE ===');
const idAmanat = one(`SELECT id FROM alerts WHERE source_type='task' AND source_id='2' AND status<>'rezolvata'`).id;
run(`UPDATE alerts SET status='amanata', snooze_until='2026-08-14 16:00:00' WHERE id=?`, idAmanat);
verifica('cat e amanata nu se reanunta', evalueaza('2026-08-14 12:00:00').length, 0);
verifica('ramane amanata', one('SELECT status s FROM alerts WHERE id=?', idAmanat).s, 'amanata');

const dupaAmanare = evalueaza('2026-08-14 17:00:00');
verifica('dupa expirare se anunta din nou', dupaAmanare.some((a) => a.id === idAmanat), true);
verifica('a redevenit activa', one('SELECT status s FROM alerts WHERE id=?', idAmanat).s, 'noua');

console.log('\n=== INDEXUL UNIC NU BLOCHEAZA ISTORICUL ===');
verifica(
	'pot exista mai multe alerte rezolvate pe aceeasi sursa',
	one(`SELECT COUNT(*) n FROM alerts WHERE source_type='uzura'`).n >= 2,
	true
);
let dublura = null;
try {
	run(`INSERT INTO alerts (source_type,source_id,title,status) VALUES ('stoc','2','Duplicat','noua')`);
	run(`INSERT INTO alerts (source_type,source_id,title,status) VALUES ('stoc','2','Duplicat 2','noua')`);
	dublura = 'a trecut';
} catch {
	dublura = 'respinsa';
}
verifica('doua alerte ACTIVE pe aceeasi sursa raman imposibile', dublura, 'respinsa');

console.log(`\n===== ${treceri} trecute, ${caderi} picate =====\n`);
process.exit(caderi > 0 ? 1 : 0);
