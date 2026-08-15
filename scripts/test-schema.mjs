// Verifica mecanica din baza de date pe o copie curata a schemei.
// Foloseste node:sqlite (inclus in Node 22.5+), fara dependinte externe.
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
		console.log(`  [PICAT] ${nume}\n           asteptat: ${JSON.stringify(asteptat)}\n           primit:   ${JSON.stringify(real)}`);
	}
}

const one = (q, ...p) => db.prepare(q).get(...p);
const run = (q, ...p) => db.prepare(q).run(...p);

console.log('\n=== DATE INITIALE ===');
verifica('5 categorii semanate', one('SELECT COUNT(*) n FROM categories').n, 5);
verifica('categoria 1 numara piese', one('SELECT meter_kind m FROM categories WHERE id=1').m, 'pieces');
verifica('categoria 5 e pe cantitate', one('SELECT tracking_mode t FROM categories WHERE id=5').t, 'bulk');
verifica('ora promptului implicita', one("SELECT value v FROM settings WHERE key='productie_ora_prompt'").v, '15:00');

console.log('\n=== CONTOR DE UZURA (trigger-e pe usage_log) ===');
run(`INSERT INTO item_types (id,category_id,code,name,default_life) VALUES (1,1,'FR-06','Freza 6mm',3000)`);
run(`INSERT INTO item_units (id,item_type_id,label,meter_limit) VALUES (1,1,'FR-06 #1',3000)`);

const meter = () => one('SELECT meter_value m FROM item_units WHERE id=1').m;
verifica('contor initial 0', meter(), 0);

run(`INSERT INTO usage_log (id,unit_id,amount) VALUES (1,1,120)`);
verifica('dupa +120 piese', meter(), 120);

run(`INSERT INTO usage_log (id,unit_id,amount) VALUES (2,1,80)`);
verifica('dupa inca +80', meter(), 200);

run(`UPDATE usage_log SET amount=50 WHERE id=2`);
verifica('dupa corectia 80 -> 50', meter(), 170);

run(`DELETE FROM usage_log WHERE id=1`);
verifica('dupa stergerea randului de 120', meter(), 50);

console.log('\n=== RESETARE LA REASCUTIRE ===');
run(`UPDATE item_units SET meter_value=0, regrind_count=regrind_count+1, status='nou' WHERE id=1`);
const u = one('SELECT meter_value m, regrind_count r, status s FROM item_units WHERE id=1');
verifica('contor repornit', u.m, 0);
verifica('reascutiri incrementate', u.r, 1);
verifica('redevine disponibila', u.s, 'nou');
verifica('istoricul din usage_log ramane', one('SELECT COUNT(*) n FROM usage_log WHERE unit_id=1').n, 1);

console.log('\n=== STOC (trigger-e pe stock_moves) ===');
run(`INSERT INTO item_types (id,category_id,code,name,unit,min_qty) VALUES (2,5,'EMU','Emulsie','litri',20)`);
const stoc = () => one('SELECT qty_on_hand q FROM item_types WHERE id=2').q;
run(`INSERT INTO stock_moves (id,item_type_id,delta,reason) VALUES (1,2,60,'intrare')`);
verifica('dupa intrare 60 L', stoc(), 60);
run(`INSERT INTO stock_moves (id,item_type_id,delta,reason) VALUES (2,2,-45,'consum')`);
verifica('dupa consum 45 L', stoc(), 15);
verifica('sub pragul minim (20)', stoc() <= 20, true);
run(`DELETE FROM stock_moves WHERE id=2`);
verifica('anularea consumului reface stocul', stoc(), 60);

console.log('\n=== ANTI-SPAM ALERTE (index unic partial) ===');
run(`INSERT INTO alerts (source_type,source_id,title) VALUES ('uzura','1','Freza 6mm #1 la 80%')`);
let aDoua = null;
try {
	run(`INSERT INTO alerts (source_type,source_id,title) VALUES ('uzura','1','Duplicat')`);
	aDoua = 'a trecut';
} catch {
	aDoua = 'respinsa';
}
verifica('a doua alerta activa pe aceeasi sursa e respinsa', aDoua, 'respinsa');

run(`UPDATE alerts SET status='rezolvata', resolved_at=datetime('now') WHERE source_type='uzura'`);
let dupaRezolvare = null;
try {
	run(`INSERT INTO alerts (source_type,source_id,title) VALUES ('uzura','1','Din nou uzata')`);
	dupaRezolvare = 'a trecut';
} catch {
	dupaRezolvare = 'respinsa';
}
verifica('dupa rezolvare se poate ridica din nou', dupaRezolvare, 'a trecut');

console.log('\n=== PRODUCTIE ===');
run(`INSERT INTO part_categories (id,name) VALUES (1,'Flanse')`);
run(`INSERT INTO parts (id,category_id,code,name) VALUES (1,1,'FL-100','Flansa 100')`);
run(`INSERT INTO production_log (id,prod_date,part_id,qty,tool_unit_id) VALUES (1,'2026-08-13',1,40,1)`);
verifica('inregistrare de productie salvata', one('SELECT qty q FROM production_log WHERE id=1').q, 40);

// legatura productie -> uzura, asa cum o va face aplicatia in F3
run(`INSERT INTO usage_log (id,unit_id,amount,source,source_id) VALUES (10,1,40,'productie',1)`);
verifica('contorul sculei a crescut cu piesele produse', meter(), 40);
run(`DELETE FROM usage_log WHERE source='productie' AND source_id=1`);
run(`DELETE FROM production_log WHERE id=1`);
verifica('stergerea productiei readuce contorul', meter(), 0);

console.log('\n=== ZIUA DE PRODUCTIE (butonul "nimic produs azi") ===');
run(`INSERT INTO production_days (prod_date,status) VALUES ('2026-08-12','nimic_produs')`);
verifica(
	'o zi fara productie poate fi marcata ca inchisa',
	one("SELECT status s FROM production_days WHERE prod_date='2026-08-12'").s,
	'nimic_produs'
);
verifica(
	'ziua inchisa se deosebeste de ziua nenotata',
	one("SELECT COUNT(*) n FROM production_days WHERE prod_date='2026-08-11'").n,
	0
);

console.log('\n=== CONSTRANGERI ===');
let starVal = null;
try {
	run(`INSERT INTO item_units (item_type_id,label,status) VALUES (1,'X','inexistent')`);
	starVal = 'a trecut';
} catch {
	starVal = 'respinsa';
}
verifica('o stare invalida e respinsa de CHECK', starVal, 'respinsa');

let codDublu = null;
try {
	run(`INSERT INTO item_types (category_id,code,name) VALUES (1,'FR-06','Duplicat')`);
	codDublu = 'a trecut';
} catch {
	codDublu = 'respinsa';
}
verifica('un cod duplicat e respins', codDublu, 'respinsa');

console.log(`\n===== ${treceri} trecute, ${caderi} picate =====\n`);
process.exit(caderi > 0 ? 1 : 0);
