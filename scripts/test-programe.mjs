// Verifica schema catalogului de programe: ce se intampla cu un program verificat
// cand dispare proiectul, piesa sau scula de langa el.
//
// Miza e ca un program caruia i-ai dat unda verde sa nu poata fi pierdut din
// greseala, prin stergerea altui lucru. Fisierul lui sta in magazie, iar randul
// din baza e singura cale spre el.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { ordineDinNume } from '../src/lib/sortare.ts';

const baza = 'd:/AplicatieInventariere/src-tauri/migrations/';
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
for (const m of [
	'001_init.sql',
	'002_imagini.sql',
	'003_scule_piesa.sql',
	'004_programe.sql',
	'005_programe_piesa.sql'
]) {
	db.exec(readFileSync(baza + m, 'utf8'));
}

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
const respinsa = (fn) => {
	try {
		fn();
		return 'a trecut';
	} catch {
		return 'respinsa';
	}
};

// --- date de pornire ---
run(`INSERT INTO item_types (id,category_id,code,name) VALUES (1,1,'FR-28','Bullnose 2.8')`);
run(`INSERT INTO item_types (id,category_id,code,name) VALUES (2,2,'CNC-1','AMAN')`);
run(`INSERT INTO item_units (id,item_type_id,label) VALUES (1,2,'AMAN #1')`);
run(`INSERT INTO part_categories (id,name) VALUES (1,'Caluse')`);
run(`INSERT INTO parts (id,category_id,code,name) VALUES (1,1,'CAL-150','Calus Vioara 150')`);


function adauga(id, nume, fisier, extra = {}) {
	run(
		`INSERT INTO programe (id,part_id,ordine,name,stare,fisier,nume_original,cale_sursa,amprenta,octeti,
		   masina_unit_id,dialect,citit,scula_diam,scula_desc,item_type_id,created_at)
		 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		id,
		extra.part_id ?? 1,
		extra.ordine ?? 0,
		nume,
		extra.stare ?? 'verificat',
		fisier,
		`${nume}.cnc`,
		`D:/Munca/Lucru/Coduri Bune/${nume}.cnc`,
		`amprenta-${id}`,
		180000,
		extra.masina_unit_id ?? 1,
		'cnc',
		1,
		2.8,
		'bullnose end mill',
		extra.item_type_id ?? 1,
		'2026-10-04 20:00:00'
	);
}

adauga(1, 'c150Calus', 'aaaa111122223333.cnc');
adauga(2, 'i150Calus', 'bbbb111122223333.cnc');

const prog = (id) => one('SELECT * FROM programe WHERE id=?', id);

// ---------------------------------------------------------------------------
console.log('\n=== CE SUPRAVIETUIESTE STERGERILOR ===');
// ---------------------------------------------------------------------------

run('DELETE FROM item_types WHERE id=1');
verifica('programul supravietuieste stergerii sculei din inventar', prog(1) !== undefined, true);
verifica('legatura cu scula se goleste', prog(1).item_type_id, null);
verifica('ce-a-citit-din-cod ramane, ca nu depinde de inventar', prog(1).scula_desc, 'bullnose end mill');

run('DELETE FROM item_units WHERE id=1');
verifica('programul supravietuieste stergerii masinii', prog(1) !== undefined, true);
verifica('legatura cu masina se goleste', prog(1).masina_unit_id, null);

// Piesa nu e stearsa de aplicatie cand are istoric, dar chiar daca ar fi, un
// program verificat n-are voie sa plece cu ea: fisierul lui e in magazie, iar
// randul din baza e singura cale spre el.
run('DELETE FROM parts WHERE id=1');
verifica('programul supravietuieste stergerii piesei', prog(1) !== undefined, true);
verifica('legatura cu piesa se goleste', prog(1).part_id, null);

// ---------------------------------------------------------------------------
console.log('\n=== PROTECTII ===');
// ---------------------------------------------------------------------------

verifica(
	'acelasi fisier din magazie nu poate fi inregistrat de doua ori',
	respinsa(() =>
		adauga(9, 'copie', 'aaaa111122223333.cnc', {
			part_id: null,
			item_type_id: null,
			masina_unit_id: null
		})
	),
	'respinsa'
);

verifica(
	'o stare inventata e respinsa',
	respinsa(() =>
		run(
			`INSERT INTO programe (name,stare,fisier,nume_original,amprenta,octeti,created_at)
			 VALUES ('x','aproape-bun','z.cnc','z.cnc','a',1,'2026-10-04 20:00:00')`
		)
	),
	'respinsa'
);

for (const s of ['ciorna', 'verificat', 'scos']) {
	verifica(
		`starea "${s}" e primita`,
		respinsa(() =>
			run(
				`INSERT INTO programe (name,stare,fisier,nume_original,amprenta,octeti,created_at)
				 VALUES (?,?,?,?,?,?,'2026-10-04 20:00:00')`,
				s,
				s,
				`f-${s}.cnc`,
				`${s}.cnc`,
				`amp-${s}`,
				1
			)
		),
		'a trecut'
	);
}

// ---------------------------------------------------------------------------
console.log('\n=== POTRIVIREA INVATATA A SCULELOR ===');
// ---------------------------------------------------------------------------

run(`INSERT INTO item_types (id,category_id,code,name) VALUES (10,1,'BN-28','Bullnose 2.8mm')`);
run(`INSERT INTO mapare_scule (semnatura,item_type_id,created_at)
     VALUES ('2.8 bullnose end mill',10,'2026-10-04 20:00:00')`);
verifica(
	'semnatura se tine minte o singura data',
	respinsa(() =>
		run(`INSERT INTO mapare_scule (semnatura,item_type_id,created_at)
		     VALUES ('2.8 bullnose end mill',10,'2026-10-04 20:00:00')`)
	),
	'respinsa'
);
run('DELETE FROM item_types WHERE id=10');
verifica(
	'potrivirea dispare cand scula iese din inventar',
	one(`SELECT COUNT(*) n FROM mapare_scule WHERE semnatura='2.8 bullnose end mill'`).n,
	0
);

// ---------------------------------------------------------------------------
console.log('\n=== LANTUL DE VERSIUNI ===');
// ---------------------------------------------------------------------------

run(`UPDATE programe SET inlocuieste_id=1 WHERE id=2`);
verifica('programul nou arata spre cel pe care il inlocuieste', prog(2).inlocuieste_id, 1);
run('DELETE FROM programe WHERE id=1');
verifica('stergerea celui vechi nu duce si pe cel nou', prog(2) !== undefined, true);
verifica('doar veriga se rupe', prog(2).inlocuieste_id, null);

// ---------------------------------------------------------------------------
// Ordinea citita din nume
//
// Numele reale din atelier incep cu cifra pasului, deci ordinea corecta e deja
// scrisa acolo si atribuirea o poate ghici fara sa aranjezi nimic de mana.
// Greseala nu se vede pe ecran, se vede in piesa stricata: la gatul de vioara
// se degroseaza cu freza de 22 si abia la final se decupeaza.
// ---------------------------------------------------------------------------
console.log('');
console.log('=== ORDINEA CITITA DIN NUME ===');

verifica(
	'cele cinci programe reale se aseaza 1..5',
	ordineDinNume([
		{ id: 50, name: '5diDecupajNEW' },
		{ id: 10, name: '1diModelareNEW' },
		{ id: 40, name: '4diFuriNEW' },
		{ id: 20, name: '2diZgusaturaNEW' },
		{ id: 30, name: '3diFileuNEW' }
	]),
	[10, 20, 30, 40, 50]
);

verifica(
	'10 vine dupa 9, nu intre 1 si 2 — se compara ca numar, nu ca text',
	ordineDinNume([
		{ id: 1, name: '10final' },
		{ id: 2, name: '9final' },
		{ id: 3, name: '2final' }
	]),
	[3, 2, 1]
);

verifica(
	'ce nu incepe cu cifra se duce la urma, nu la inceput',
	ordineDinNume([
		{ id: 1, name: 'conturExterior' },
		{ id: 2, name: '1degrosare' },
		{ id: 3, name: '2finisare' }
	]),
	[2, 3, 1]
);

verifica(
	'fara nicio cifra ramane ordine alfabetica romaneasca',
	ordineDinNume([
		{ id: 1, name: 'zgusatura' },
		{ id: 2, name: 'decupaj' },
		{ id: 3, name: 'fileu' }
	]),
	[2, 3, 1]
);

verifica('lista goala nu crapa', ordineDinNume([]), []);

// ---------------------------------------------------------------------------
// Stergerea in grup
//
// Secventa e cea din deleteProgramsMany: se citesc numele din magazie, se sterg
// randurile in transe, apoi se vede ce fisier n-a mai rămas folosit.
// ---------------------------------------------------------------------------
console.log('');
console.log('=== STERGEREA IN GRUP ===');

// Piesa, scula si masina de la inceput au fost sterse de probele dinainte, iar
// `adauga` cade pe id-ul 1 cand nu-i dai altul. Deci facem toate la loc.
run(`INSERT INTO parts (id,category_id,code,name) VALUES (50,1,'CAL-150','Calus Vioara 150')`);
run(`INSERT INTO parts (id,category_id,code,name) VALUES (51,1,'CAL-153','Calus Vioara 153')`);
run(`INSERT INTO item_types (id,category_id,code,name) VALUES (60,1,'BN-28','Bullnose 2.8')`);
run(`INSERT INTO item_types (id,category_id,code,name) VALUES (61,2,'CNC-9','Vertex')`);
run(`INSERT INTO item_units (id,item_type_id,label) VALUES (62,61,'Vertex #1')`);
const legat = { part_id: 50, item_type_id: 60, masina_unit_id: 62 };
for (let i = 100; i < 108; i++) {
	adauga(i, `pr${i}`, `fis${i}.nc`, legat);
}
verifica('opt programe pregatite', one('SELECT COUNT(*) n FROM programe WHERE id>=100').n, 8);

function stergeInGrup(ids) {
	const locuri = ids.map(() => '?').join(',');
	const fisiere = db.prepare(`SELECT DISTINCT fisier FROM programe WHERE id IN (${locuri})`)
		.all(...ids).map((r) => r.fisier);
	const res = db.prepare(`DELETE FROM programe WHERE id IN (${locuri})`).run(...ids);
	const orfane = fisiere.filter(
		(f) => one('SELECT COUNT(*) n FROM programe WHERE fisier=?', f).n === 0
	);
	return { sterse: res.changes, orfane };
}

const r = stergeInGrup([100, 101, 102, 103, 104]);
verifica('cinci randuri au dispărut', r.sterse, 5);
verifica('cinci fisiere au rămas fara stapan, deci se sterg din magazie', r.orfane.length, 5);
verifica('celelalte trei au rămas', one('SELECT COUNT(*) n FROM programe WHERE id>=100').n, 3);

// Numele din magazie trebuie citite INAINTE de stergere; dupa, randul nu mai
// exista si n-ai de unde sa afli ce fisier sa cureti.
const dupa = db.prepare('SELECT fisier FROM programe WHERE id=100').all();
verifica('dupa stergere nu se mai poate afla numele fisierului', dupa.length, 0);

// O lista cu id-uri care nu exista nu trebuie sa strice nimic.
const r2 = stergeInGrup([9001, 9002]);
verifica('id-uri inexistente nu sterg nimic', r2.sterse, 0);
verifica('si nu lasa fisiere orfane', r2.orfane.length, 0);

// Piesa nu pleaca odata cu programele ei.
verifica('piesa rămâne dupa ce i s-au sters programele', one('SELECT COUNT(*) n FROM parts WHERE id=50').n, 1);

// ---------------------------------------------------------------------------
// Acelasi fisier la doua randuri
//
// Astazi e imposibil: `fisier` are constrangere de unicitate. Testul o fixeaza,
// ca o schimbare viitoare sa nu treaca neobservata — daca unicitatea cade,
// stergerea trebuie sa pastreze fisierul cat timp il mai foloseste cineva.
// ---------------------------------------------------------------------------
let impartit = null;
try {
	adauga(200, 'copie', 'fis105.nc', { ...legat, part_id: 51 });
	impartit = 'a trecut';
} catch {
	impartit = 'respinsa';
}
verifica('acelasi fisier din magazie la doua randuri e respins', impartit, 'respinsa');

console.log(`\n===== ${treceri} trecute, ${caderi} picate =====\n`);
process.exit(caderi > 0 ? 1 : 0);
