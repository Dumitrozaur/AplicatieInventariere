// Verifica schema catalogului de programe: ce se intampla cu un program verificat
// cand dispare proiectul, piesa sau scula de langa el.
//
// Miza e ca un program caruia i-ai dat unda verde sa nu poata fi pierdut din
// greseala, prin stergerea altui lucru. Fisierul lui sta in magazie, iar randul
// din baza e singura cale spre el.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const baza = 'd:/AplicatieInventariere/src-tauri/migrations/';
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
for (const m of ['001_init.sql', '002_imagini.sql', '003_scule_piesa.sql', '004_programe.sql']) {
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
run(`INSERT INTO proiecte (id,part_id,name,created_at) VALUES (1,1,'Calus Vioara 150','2026-10-04 20:00:00')`);

function adauga(id, nume, fisier, extra = {}) {
	run(
		`INSERT INTO programe (id,proiect_id,name,stare,fisier,nume_original,cale_sursa,amprenta,octeti,
		   masina_unit_id,dialect,citit,scula_diam,scula_desc,item_type_id,created_at)
		 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		id,
		extra.proiect_id ?? 1,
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

run('DELETE FROM proiecte WHERE id=1');
verifica('programul supravietuieste stergerii proiectului', prog(1) !== undefined, true);
verifica('dar isi pierde legatura cu el', prog(1).proiect_id, null);

run('DELETE FROM item_types WHERE id=1');
verifica('programul supravietuieste stergerii sculei din inventar', prog(1) !== undefined, true);
verifica('legatura cu scula se goleste', prog(1).item_type_id, null);
verifica('ce-a-citit-din-cod ramane, ca nu depinde de inventar', prog(1).scula_desc, 'bullnose end mill');

run('DELETE FROM item_units WHERE id=1');
verifica('programul supravietuieste stergerii masinii', prog(1) !== undefined, true);
verifica('legatura cu masina se goleste', prog(1).masina_unit_id, null);

// Piesa, in schimb, nu e stearsa niciodata de aplicatie cand are istoric — dar
// chiar daca ar fi, proiectul nu trebuie sa dispara cu ea.
run(`INSERT INTO proiecte (id,part_id,name,created_at) VALUES (2,1,'Alt proiect','2026-10-04 20:00:00')`);
run('DELETE FROM parts WHERE id=1');
verifica('proiectul supravietuieste stergerii piesei', one('SELECT COUNT(*) n FROM proiecte WHERE id=2').n, 1);
verifica('legatura cu piesa se goleste', one('SELECT part_id FROM proiecte WHERE id=2').part_id, null);

// ---------------------------------------------------------------------------
console.log('\n=== PROTECTII ===');
// ---------------------------------------------------------------------------

verifica(
	'acelasi fisier din magazie nu poate fi inregistrat de doua ori',
	respinsa(() => adauga(9, 'copie', 'aaaa111122223333.cnc', { proiect_id: null, item_type_id: null, masina_unit_id: null })),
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

console.log(`\n===== ${treceri} trecute, ${caderi} picate =====\n`);
process.exit(caderi > 0 ? 1 : 0);
