// Verifica rapoartele: agregarile SQL si logica pura de perioade/CSV.
//
// Partea pura vine direct din src/lib/perioade.ts (Node 24 ruleaza .ts prin
// eliminarea tipurilor). Partea SQL foloseste aceleasi interogari ca
// src/lib/rapoarte.ts, pe o baza in memorie.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import {
	adunaZile,
	construiesteCSV,
	granularitatePentru,
	intervalPentru,
	zileIntre
} from '../src/lib/perioade.ts';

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

// ---------------------------------------------------------------------------
console.log('\n=== PERIOADE ===');
verifica('interval de o zi = o zi', zileIntre('2026-08-14', '2026-08-14'), 1);
verifica('o saptamana = 7 zile', zileIntre('2026-08-10', '2026-08-16'), 7);
verifica('peste hotar de luna', zileIntre('2026-01-28', '2026-02-03'), 7);

// referinta fixa: sambata, 15 august 2026
const REF = new Date(2026, 7, 15, 12, 0, 0);
verifica('saptamana asta incepe luni', intervalPentru('saptamana', REF), {
	de_la: '2026-08-10',
	pana_la: '2026-08-15'
});
verifica('luna asta', intervalPentru('luna', REF), { de_la: '2026-08-01', pana_la: '2026-08-15' });
verifica('luna trecuta e completa', intervalPentru('luna_trecuta', REF), {
	de_la: '2026-07-01',
	pana_la: '2026-07-31'
});
verifica('anul acesta', intervalPentru('an', REF), { de_la: '2026-01-01', pana_la: '2026-08-15' });
verifica('90 de zile inseamna 90, nu 91', zileIntre(intervalPentru('zile90', REF).de_la, '2026-08-15'), 90);

// luni cu 28/31 de zile, ca sa prindem o eventuala alunecare
const REF_MAR = new Date(2026, 2, 10, 12, 0, 0);
verifica('luna trecuta din martie = februarie intreg', intervalPentru('luna_trecuta', REF_MAR), {
	de_la: '2026-02-01',
	pana_la: '2026-02-28'
});

console.log('\n=== GRANULARITATE ===');
verifica('o luna -> zile', granularitatePentru({ de_la: '2026-08-01', pana_la: '2026-08-31' }), 'zi');
verifica('45 de zile -> inca zile', granularitatePentru({ de_la: '2026-01-01', pana_la: '2026-02-14' }), 'zi');
verifica('46 de zile -> saptamani', granularitatePentru({ de_la: '2026-01-01', pana_la: '2026-02-15' }), 'saptamana');
verifica('un an -> luni', granularitatePentru({ de_la: '2026-01-01', pana_la: '2026-12-31' }), 'luna');

// ---------------------------------------------------------------------------
console.log('\n=== DATE DE PORNIRE ===');
run(`INSERT INTO part_categories (id,name,color) VALUES (1,'Flanse','1'),(2,'Axe','2')`);
run(`INSERT INTO parts (id,category_id,code,name) VALUES (1,1,'FL-100','Flansa 100'),(2,1,'FL-200','Flansa 200'),(3,2,'AX-50','Axa 50')`);
run(`INSERT INTO item_types (id,category_id,code,name,default_life) VALUES (1,1,'FR-08','Freza 8mm',1000)`);
run(`INSERT INTO item_units (id,item_type_id,label,meter_limit) VALUES (1,1,'FR-08 #1',1000)`);

run(`INSERT INTO production_log (prod_date,part_id,qty,tool_unit_id) VALUES
     ('2026-08-10',1,40,1),
     ('2026-08-10',3,10,NULL),
     ('2026-08-12',2,25,1),
     ('2026-08-14',1,15,NULL)`);
run(`INSERT INTO production_days (prod_date,status) VALUES
     ('2026-08-10','notat'),('2026-08-11','nimic_produs'),
     ('2026-08-12','notat'),('2026-08-14','notat')`);

const IV = { de_la: '2026-08-10', pana_la: '2026-08-16' };

console.log('\n=== SUMAR ===');
const sm = one(
	`SELECT COALESCE(SUM(qty),0) total, COUNT(*) linii, COUNT(DISTINCT prod_date) zile
	 FROM production_log WHERE prod_date BETWEEN ? AND ?`,
	IV.de_la, IV.pana_la
);
verifica('total produs', sm.total, 90);
verifica('numar de linii', sm.linii, 4);
verifica('zile cu productie', sm.zile, 3);
verifica('media pe zi lucrata', Math.round((sm.total / sm.zile) * 10) / 10, 30);

const inchise = one(
	`SELECT COUNT(*) n FROM production_days WHERE prod_date BETWEEN ? AND ? AND status='nimic_produs'`,
	IV.de_la, IV.pana_la
);
verifica('zile inchise fara productie', inchise.n, 1);

const varf = one(
	`SELECT prod_date, SUM(qty) total FROM production_log
	 WHERE prod_date BETWEEN ? AND ? GROUP BY prod_date ORDER BY total DESC LIMIT 1`,
	IV.de_la, IV.pana_la
);
verifica('cea mai buna zi', [varf.prod_date, varf.total], ['2026-08-10', 50]);

console.log('\n=== SERIE PE ZI (cu zerouri) ===');
const peZi = all(
	`SELECT prod_date cheie, SUM(qty) total FROM production_log
	 WHERE prod_date BETWEEN ? AND ? GROUP BY prod_date`,
	IV.de_la, IV.pana_la
);
const gasit = new Map(peZi.map((r) => [r.cheie, r.total]));
// Se foloseste `adunaZile` din perioade.ts, nu un calcul propriu: o versiune
// scrisa in graba cu `toISOString()` intra in bucla infinita, fiindca aceea
// converteste la UTC, iar la un fus estic ziua nu mai avanseaza.
const serie = [];
for (let z = IV.de_la; z <= IV.pana_la; z = adunaZile(z, 1)) {
	serie.push({ cheie: z, total: gasit.get(z) ?? 0 });
}
verifica('sapte puncte pentru sapte zile', serie.length, 7);
verifica('valorile, cu zerouri unde nu s-a produs', serie.map((p) => p.total), [50, 0, 25, 0, 15, 0, 0]);
verifica('golurile raman goluri, nu dispar', serie[1].cheie, '2026-08-11');

console.log('\n=== DEFALCARE PE CATEGORIE ===');
const peCat = all(
	`SELECT pc.name nume, pc.color culoare, SUM(pl.qty) total
	 FROM production_log pl JOIN parts p ON p.id=pl.part_id
	 JOIN part_categories pc ON pc.id=p.category_id
	 WHERE pl.prod_date BETWEEN ? AND ? GROUP BY pc.id ORDER BY total DESC`,
	IV.de_la, IV.pana_la
);
verifica('doua categorii', peCat.length, 2);
verifica('flansele conduc', [peCat[0].nume, peCat[0].total], ['Flanse', 80]);
verifica('axele urmeaza', [peCat[1].nume, peCat[1].total], ['Axe', 10]);
verifica('culoarea e slotul, nu un cod hexa', peCat[0].culoare, '1');

console.log('\n=== DEFALCARE PE PIESA ===');
const pePiesa = all(
	`SELECT p.code cod, SUM(pl.qty) total FROM production_log pl
	 JOIN parts p ON p.id=pl.part_id
	 WHERE pl.prod_date BETWEEN ? AND ? GROUP BY p.id ORDER BY total DESC`,
	IV.de_la, IV.pana_la
);
verifica('trei piese produse', pePiesa.length, 3);
verifica('clasamentul', pePiesa.map((p) => [p.cod, p.total]), [['FL-100', 55], ['FL-200', 25], ['AX-50', 10]]);

console.log('\n=== CONSUM DE SCULE ===');
const consum = all(
	`SELECT u.label eticheta, SUM(pl.qty) piese FROM production_log pl
	 JOIN item_units u ON u.id = pl.tool_unit_id
	 WHERE pl.prod_date BETWEEN ? AND ? AND pl.tool_unit_id IS NOT NULL
	 GROUP BY u.id ORDER BY piese DESC`,
	IV.de_la, IV.pana_la
);
verifica('o singura scula folosita', consum.length, 1);
verifica('doar productia cu scula completata se numara', [consum[0].eticheta, consum[0].piese], ['FR-08 #1', 65]);

console.log('\n=== INTERVALUL CHIAR FILTREAZA ===');
const ingust = one(
	`SELECT COALESCE(SUM(qty),0) total FROM production_log WHERE prod_date BETWEEN ? AND ?`,
	'2026-08-12', '2026-08-13'
);
verifica('interval mai ingust -> mai putin', ingust.total, 25);
const inafara = one(
	`SELECT COALESCE(SUM(qty),0) total FROM production_log WHERE prod_date BETWEEN ? AND ?`,
	'2026-09-01', '2026-09-30'
);
verifica('luna fara productie -> zero', inafara.total, 0);

console.log('\n=== CSV ===');
const csv = construiesteCSV([
	{
		prod_date: '2026-08-14',
		part_code: 'FL-100',
		part_name: 'Flanșă 100',
		category_name: 'Flanșe',
		qty: 12.5,
		unit: 'buc',
		machine_label: 'CNC-1 #1',
		tool_label: null,
		note: 'lot; urgent'
	}
]);
const linii = csv.split('\r\n');
verifica('incepe cu BOM, pentru diacritice in Excel', csv.charCodeAt(0), 0xfeff);
verifica('separatorul e punct-virgula', linii[0].includes(';'), true);
verifica('cap de tabel cu noua coloane', linii[0].split(';').length, 9);
verifica('zecimala cu virgula, ca Excel s-o vada ca numar', linii[1].includes('12,5'), true);
verifica('campul cu punct-virgula e pus in ghilimele', linii[1].includes('"lot; urgent"'), true);
verifica('campul gol ramane gol', linii[1].split(';')[7], '');

const csvGhilimele = construiesteCSV([
	{
		prod_date: '2026-08-14', part_code: 'X', part_name: 'Piesa "speciala"',
		category_name: 'C', qty: 1, unit: 'buc',
		machine_label: null, tool_label: null, note: null
	}
]);
verifica('ghilimelele din text se dubleaza', csvGhilimele.includes('"Piesa ""speciala"""'), true);

console.log(`\n===== ${treceri} trecute, ${caderi} picate =====\n`);
process.exit(caderi > 0 ? 1 : 0);
