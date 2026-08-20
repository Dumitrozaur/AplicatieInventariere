// Verifica mecanica fazei 3: legatura productie -> utilizare -> contor de uzura,
// si administrarea zilelor de productie.
//
// Testeaza EXACT secventele SQL pe care le executa functiile din src/lib/productie.ts.
// Aici e cel mai usor sa apara o desincronizare intre ce ai produs si cat s-a uzat scula.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const baza = 'd:/AplicatieInventariere/src-tauri/migrations/';
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
db.exec(readFileSync(baza + '001_init.sql', 'utf8'));
db.exec(readFileSync(baza + '003_scule_piesa.sql', 'utf8'));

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
const run = (q, ...p) => db.prepare(q).run(...p);

// --- date de pornire ---
run(`INSERT INTO item_types (id,category_id,code,name,default_life) VALUES (1,1,'FR-08','Freza 8mm',3000)`);
run(`INSERT INTO item_units (id,item_type_id,label,meter_limit) VALUES (1,1,'FR-08 #1',3000)`);
run(`INSERT INTO item_types (id,category_id,code,name) VALUES (2,2,'CNC-1','Centru de prelucrare')`);
run(`INSERT INTO item_units (id,item_type_id,label) VALUES (2,2,'CNC-1 #1')`);
run(`INSERT INTO part_categories (id,name,color) VALUES (1,'Flanse','#2563eb')`);
run(`INSERT INTO parts (id,category_id,code,name) VALUES (1,1,'FL-100','Flansa 100')`);
run(`INSERT INTO parts (id,category_id,code,name) VALUES (2,1,'FL-200','Flansa 200')`);

const contor = (id = 1) => one('SELECT meter_value m FROM item_units WHERE id=?', id).m;
const ziStatus = (d) => one('SELECT status s FROM production_days WHERE prod_date=?', d)?.s ?? null;
const ZI = '2026-08-14';

// ---------------------------------------------------------------------------
// addProduction() — cu scula completata
// ---------------------------------------------------------------------------
console.log('\n=== ADAUGARE PRODUCTIE CU SCULA ===');

function addProduction({ date, partId, qty, toolIds = [], machineId = null }) {
	const res = run(
		`INSERT INTO production_log (prod_date,part_id,qty,machine_unit_id,tool_unit_id) VALUES (?,?,?,?,?)`,
		date,
		partId,
		qty,
		machineId,
		toolIds[0] ?? null
	);
	const id = Number(res.lastInsertRowid);
	// Fiecare scula primeste cantitatea INTREAGA: doua freze care lucreaza aceeasi
	// piesa au taiat amandoua acelasi numar de piese.
	for (const toolId of toolIds) {
		run(
			`INSERT INTO usage_log (unit_id,amount,source,source_id,job_ref) VALUES (?,?,'productie',?,?)`,
			toolId,
			qty,
			id,
			date
		);
	}
	run(
		`INSERT INTO production_days (prod_date,status) VALUES (?,'notat')
		 ON CONFLICT(prod_date) DO UPDATE SET status=excluded.status, closed_at=datetime('now')`,
		date
	);
	return id;
}

const p1 = addProduction({ date: ZI, partId: 1, qty: 40, toolIds: [1], machineId: 2 });
verifica('contorul sculei a crescut cu piesele produse', contor(), 40);
verifica('s-a generat un singur rand de utilizare', one(`SELECT COUNT(*) n FROM usage_log WHERE source='productie'`).n, 1);
verifica('randul de utilizare e legat de inregistrarea de productie', one(`SELECT source_id s FROM usage_log WHERE source='productie'`).s, p1);
verifica('ziua a fost marcata ca notata', ziStatus(ZI), 'notat');

// ---------------------------------------------------------------------------
// addProduction() — fara scula
// ---------------------------------------------------------------------------
console.log('\n=== ADAUGARE FARA SCULA ===');
const p2 = addProduction({ date: ZI, partId: 2, qty: 15 });
verifica('contorul NU se misca daca n-ai spus cu ce scula', contor(), 40);
verifica('inregistrarea de productie exista totusi', one('SELECT qty q FROM production_log WHERE id=?', p2).q, 15);

// ---------------------------------------------------------------------------
// updateProductionQty()
// ---------------------------------------------------------------------------
console.log('\n=== CORECTIA CANTITATII ===');

function updateQty(id, qty) {
	run('UPDATE production_log SET qty=? WHERE id=?', qty, id);
	run(`UPDATE usage_log SET amount=? WHERE source='productie' AND source_id=?`, qty, id);
}

updateQty(p1, 55);
verifica('contorul urmeaza corectia 40 -> 55', contor(), 55);
updateQty(p1, 30);
verifica('contorul urmeaza si in jos, 55 -> 30', contor(), 30);

// ---------------------------------------------------------------------------
// deleteProduction()
// ---------------------------------------------------------------------------
console.log('\n=== STERGEREA UNEI INREGISTRARI ===');

function deleteProduction(id) {
	const r = one('SELECT prod_date d FROM production_log WHERE id=?', id);
	if (!r) return;
	run(`DELETE FROM usage_log WHERE source='productie' AND source_id=?`, id);
	run('DELETE FROM production_log WHERE id=?', id);
	const rest = one('SELECT COUNT(*) n FROM production_log WHERE prod_date=?', r.d).n;
	if (rest === 0) {
		run(`DELETE FROM production_days WHERE prod_date=? AND status='notat'`, r.d);
	}
}

deleteProduction(p1);
verifica('contorul a scazut inapoi la zero', contor(), 0);
verifica('randul de utilizare a disparut odata cu productia', one(`SELECT COUNT(*) n FROM usage_log WHERE source='productie'`).n, 0);
verifica('ziua ramane notata cat timp are alte randuri', ziStatus(ZI), 'notat');

deleteProduction(p2);
verifica('ziua se redeschide cand ramane goala', ziStatus(ZI), null);

// ---------------------------------------------------------------------------
// "Nimic produs azi"
// ---------------------------------------------------------------------------
console.log('\n=== NIMIC PRODUS ===');
run(`INSERT INTO production_days (prod_date,status) VALUES (?,'nimic_produs')
     ON CONFLICT(prod_date) DO UPDATE SET status=excluded.status`, ZI);
verifica('ziua poate fi inchisa ca "nimic produs"', ziStatus(ZI), 'nimic_produs');

const p3 = addProduction({ date: ZI, partId: 1, qty: 10, toolIds: [1] });
verifica('adaugarea de productie suprascrie "nimic produs"', ziStatus(ZI), 'notat');

run(`DELETE FROM production_days WHERE prod_date=? AND status='nimic_produs'`, ZI);
verifica('redeschiderea nu atinge o zi deja notata', ziStatus(ZI), 'notat');

// ---------------------------------------------------------------------------
// Jurnal manual de utilizare (ore de masina)
// ---------------------------------------------------------------------------
console.log('\n=== UTILIZARE MANUALA (ORE MASINA) ===');
run(`INSERT INTO usage_log (unit_id,amount,source,note) VALUES (2,7.5,'manual','tura de zi')`);
verifica('orele de masina se aduna in contor', contor(2), 7.5);
run(`INSERT INTO usage_log (unit_id,amount,source) VALUES (2,4.25,'manual')`);
verifica('se aduna si zecimalele corect', contor(2), 11.75);

// stergerea manuala nu are voie sa atinga randurile venite din productie
const inainte = contor();
run(`DELETE FROM usage_log WHERE id=? AND source='manual'`, one(`SELECT id FROM usage_log WHERE source='productie' AND source_id=?`, p3).id);
verifica('un rand din productie NU poate fi sters ca manual', contor(), inainte);

// ---------------------------------------------------------------------------
// Rezumatul zilelor recente
// ---------------------------------------------------------------------------
console.log('\n=== ZILE RECENTE ===');
run(`INSERT INTO production_days (prod_date,status) VALUES ('2026-08-13','nimic_produs')`);
const zile = db
	.prepare(
		`SELECT z.prod_date, z.status, COALESCE(p.linii,0) linii, COALESCE(p.total,0) total
		 FROM (
		     SELECT prod_date, status FROM production_days
		     UNION
		     SELECT DISTINCT prod_date, NULL FROM production_log
		         WHERE prod_date NOT IN (SELECT prod_date FROM production_days)
		 ) z
		 LEFT JOIN (SELECT prod_date, COUNT(*) linii, SUM(qty) total FROM production_log GROUP BY prod_date) p
		     ON p.prod_date = z.prod_date
		 ORDER BY z.prod_date DESC`
	)
	.all();
verifica('doua zile in rezumat', zile.length, 2);
verifica('ziua cu productie arata totalul', zile.find((z) => z.prod_date === ZI).total, 10);
verifica('ziua inchisa apare cu statusul ei', zile.find((z) => z.prod_date === '2026-08-13').status, 'nimic_produs');

// ---------------------------------------------------------------------------
// Protectii
// ---------------------------------------------------------------------------
console.log('\n=== PROTECTII ===');
let codDublu = null;
try {
	run(`INSERT INTO parts (category_id,code,name) VALUES (1,'FL-100','Duplicat')`);
	codDublu = 'a trecut';
} catch {
	codDublu = 'respinsa';
}
verifica('cod de piesa duplicat e respins', codDublu, 'respinsa');

let catDubla = null;
try {
	run(`INSERT INTO part_categories (name) VALUES ('Flanse')`);
	catDubla = 'a trecut';
} catch {
	catDubla = 'respinsa';
}
verifica('categorie de produs duplicata e respinsa', catDubla, 'respinsa');

let qtyNeg = null;
try {
	run(`INSERT INTO production_log (prod_date,part_id,qty) VALUES ('2026-08-14',1,-5)`);
	qtyNeg = 'a trecut';
} catch {
	qtyNeg = 'respinsa';
}
verifica('cantitate negativa e respinsa de CHECK', qtyNeg, 'respinsa');

// ---------------------------------------------------------------------------
// Mai multe scule pentru aceeasi piesa (1.1.0)
//
// Cazul real: o piesa degrosata cu o freza si finisata cu alta. Pana in 1.1.0 se
// putea nota o singura scula, deci a doua se uza nevazuta.
// ---------------------------------------------------------------------------
console.log('');
console.log('=== MAI MULTE SCULE PE O PIESA ===');

run(`INSERT INTO item_types (id,category_id,code,name,default_life) VALUES (3,1,'FR-06','Freza 6mm',2000)`);
run(`INSERT INTO item_units (id,item_type_id,label,meter_limit,status) VALUES (10,3,'FR-06 #1',2000,'in_uz')`);
run(`INSERT INTO item_units (id,item_type_id,label,meter_limit,status) VALUES (11,3,'FR-06 #2',2000,'nou')`);
run(`INSERT INTO item_types (id,category_id,code,name,default_life) VALUES (4,1,'FR-03','Freza 3mm',1200)`);
run(`INSERT INTO item_units (id,item_type_id,label,meter_limit,status) VALUES (12,4,'FR-03 #1',1200,'in_uz')`);

const ZI2 = '2026-08-19';
const pm = addProduction({ date: ZI2, partId: 2, qty: 40, toolIds: [10, 12] });

verifica('prima scula a primit cantitatea intreaga', contor(10), 40);
verifica('a doua scula a primit tot cantitatea intreaga, nu jumatate', contor(12), 40);
verifica('s-au generat doua randuri de utilizare', one(`SELECT COUNT(*) n FROM usage_log WHERE source='productie' AND source_id=?`, pm).n, 2);
verifica('coloana mostenita tool_unit_id tine prima scula', one('SELECT tool_unit_id t FROM production_log WHERE id=?', pm).t, 10);
verifica('bucata neatinsa a ramas pe zero', contor(11), 0);

// GROUP_CONCAT peste usage_log e exact ce afiseaza tabelul zilei
const etichete = one(
	`SELECT GROUP_CONCAT(su.label, ', ') e
	   FROM usage_log ul JOIN item_units su ON su.id = ul.unit_id
	  WHERE ul.source='productie' AND ul.source_id=?`,
	pm
).e;
verifica('tabelul zilei arata ambele scule', etichete, 'FR-06 #1, FR-03 #1');

// Corectia cantitatii trebuie sa miste AMANDOUA contoarele: filtrul e pe
// source_id, fara conditie pe bucata.
updateQty(pm, 25);
verifica('corectia coboara primul contor', contor(10), 25);
verifica('corectia coboara si pe al doilea', contor(12), 25);

deleteProduction(pm);
verifica('stergerea goleste primul contor', contor(10), 0);
verifica('stergerea goleste si pe al doilea', contor(12), 0);

// ---------------------------------------------------------------------------
// Reteta piesei — part_tools
// ---------------------------------------------------------------------------
console.log('');
console.log('=== RETETA PIESEI ===');

function setPartTools(partId, typeIds) {
	run('DELETE FROM part_tools WHERE part_id=?', partId);
	const unice = [...new Set(typeIds)];
	unice.forEach((t, i) =>
		run('INSERT INTO part_tools (part_id,item_type_id,ordine) VALUES (?,?,?)', partId, t, i)
	);
}

setPartTools(2, [3, 4]);
verifica('reteta are doua scule', one('SELECT COUNT(*) n FROM part_tools WHERE part_id=2').n, 2);
verifica(
	'ordinea e pastrata',
	db.prepare('SELECT item_type_id t FROM part_tools WHERE part_id=2 ORDER BY ordine').all().map((r) => r.t),
	[3, 4]
);

setPartTools(2, [4]);
verifica('rescrierea retetei o inlocuieste, nu o adauga', one('SELECT COUNT(*) n FROM part_tools WHERE part_id=2').n, 1);

let dublu = null;
try {
	run('INSERT INTO part_tools (part_id,item_type_id) VALUES (2,4)');
	dublu = 'a trecut';
} catch {
	dublu = 'respinsa';
}
verifica('aceeasi scula de doua ori in reteta e respinsa', dublu, 'respinsa');

// Reteta nu tine piesa in viata: stearsa piesa, dispare si reteta.
run(`INSERT INTO parts (id,category_id,code,name) VALUES (9,1,'TMP-1','Piesa temporara')`);
setPartTools(9, [3]);
run('DELETE FROM parts WHERE id=9');
verifica('reteta dispare odata cu piesa', one('SELECT COUNT(*) n FROM part_tools WHERE part_id=9').n, 0);

// Nici o scula stearsa din inventar nu lasa in urma o reteta care arata in gol.
setPartTools(2, [3, 4]);
run('DELETE FROM item_types WHERE id=4');
verifica('scula stearsa iese si din retete', one('SELECT COUNT(*) n FROM part_tools WHERE part_id=2').n, 1);

console.log(`\n===== ${treceri} trecute, ${caderi} picate =====\n`);
process.exit(caderi > 0 ? 1 : 0);
