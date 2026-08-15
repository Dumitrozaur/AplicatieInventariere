// Verifica logica de termene si recurenta din src/lib/recurenta.ts.
//
// Modulul e importat DIRECT (Node 24 stie sa ruleze .ts prin eliminarea tipurilor).
// De aceea `recurenta.ts` nu importa nimic — daca ar atinge baza de date, testul
// n-ar putea rula fara sa porneasca aplicatia.
import {
	eDoarZi,
	etichetaRecurenta,
	laTermen,
	oraDin,
	urgentaPentru,
	urmatorulTermen,
	ziDin
} from '../src/lib/recurenta.ts';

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

console.log('\n=== FORMATUL TERMENULUI ===');
verifica('doar ziua -> expira la finalul zilei', laTermen('2026-08-14'), '2026-08-14 23:59:00');
verifica('cu ora data', laTermen('2026-08-14', '09:30'), '2026-08-14 09:30:00');
verifica('ziua se extrage corect', ziDin('2026-08-14 09:30:00'), '2026-08-14');
verifica('ora se extrage corect', oraDin('2026-08-14 09:30:00'), '09:30');
verifica('recunoaste termenul "doar zi"', eDoarZi('2026-08-14 23:59:00'), true);
verifica('recunoaste termenul cu ora', eDoarZi('2026-08-14 09:30:00'), false);

console.log('\n=== RECURENTA: PASUL DE BAZA ===');
const REF = '2026-08-01 08:00:00'; // referinta fixa, ca testele sa nu depinda de ziua rularii
verifica('zilnic', urmatorulTermen('2026-08-14 23:59:00', 'zilnic', REF), '2026-08-15 23:59:00');
verifica('saptamanal', urmatorulTermen('2026-08-14 23:59:00', 'saptamanal', REF), '2026-08-21 23:59:00');
verifica('lunar', urmatorulTermen('2026-08-14 23:59:00', 'lunar', REF), '2026-09-14 23:59:00');
verifica('la 7 zile', urmatorulTermen('2026-08-14 23:59:00', 'la_n_zile:7', REF), '2026-08-21 23:59:00');
verifica('la 90 de zile', urmatorulTermen('2026-08-14 23:59:00', 'la_n_zile:90', REF), '2026-11-12 23:59:00');
verifica('fara recurenta -> null', urmatorulTermen('2026-08-14 23:59:00', null, REF), null);
verifica('ora se pastreaza', urmatorulTermen('2026-08-14 09:30:00', 'zilnic', REF), '2026-08-15 09:30:00');

console.log('\n=== RECURENTA LUNARA: LUNI SCURTE ===');
// Cazul clasic in care o implementare naiva aluneca: 31 ianuarie + o luna.
verifica('31 ian -> 28 feb (an obisnuit)', urmatorulTermen('2026-01-31 23:59:00', 'lunar', '2026-01-01 00:00:00'), '2026-02-28 23:59:00');
verifica('31 ian -> 29 feb (an bisect)', urmatorulTermen('2028-01-31 23:59:00', 'lunar', '2028-01-01 00:00:00'), '2028-02-29 23:59:00');
verifica('28 feb -> 31 mar (ziua NU aluneca)', urmatorulTermen('2026-02-28 23:59:00', 'lunar', '2026-02-01 00:00:00'), '2026-03-28 23:59:00');
// pornind din 31 ian, al doilea pas trebuie sa revina la 31, nu sa ramana la 28
const feb = urmatorulTermen('2026-01-31 23:59:00', 'lunar', '2026-01-01 00:00:00');
verifica('31 ian, doi pasi -> 31 mar', urmatorulTermen('2026-01-31 23:59:00', 'lunar', feb), '2026-03-31 23:59:00');
verifica('31 mai -> 30 iun', urmatorulTermen('2026-05-31 23:59:00', 'lunar', '2026-05-01 00:00:00'), '2026-06-30 23:59:00');

console.log('\n=== RECURENTA: TERMEN VECHI, SE SARE INAINTE ===');
// Un task zilnic neatins doua saptamani nu trebuie sa produca 14 aparitii depasite:
// primul termen generat trebuie sa fie deja in viitor.
const dupaPauza = urmatorulTermen('2026-08-01 23:59:00', 'zilnic', '2026-08-14 10:00:00');
verifica('zilnic, dupa 13 zile de pauza -> prima zi din viitor', dupaPauza, '2026-08-14 23:59:00');
verifica('rezultatul e in viitor fata de referinta', dupaPauza > '2026-08-14 10:00:00', true);

// Referinta e 14 august, iar ziua recurentei e 15 — deci prima aparitie din
// viitor e chiar 15 august, nu septembrie: se sare exact cat trebuie, nu o luna in plus.
const lunarVechi = urmatorulTermen('2026-01-15 23:59:00', 'lunar', '2026-08-14 10:00:00');
verifica('lunar, termen vechi de 7 luni -> prima aparitie din viitor', lunarVechi, '2026-08-15 23:59:00');
verifica('ziua din luna s-a pastrat', ziDin(lunarVechi).slice(8), '15');
// daca referinta trece de ziua 15, abia atunci se merge in septembrie
verifica(
	'dupa ce trece ziua din luna, sare in luna urmatoare',
	urmatorulTermen('2026-01-15 23:59:00', 'lunar', '2026-08-16 10:00:00'),
	'2026-09-15 23:59:00'
);

console.log('\n=== RECURENTA: INTRARI INVALIDE ===');
verifica('format necunoscut -> null', urmatorulTermen('2026-08-14 23:59:00', 'la_fiecare_luna_plina', REF), null);
verifica('la_n_zile cu zero -> null', urmatorulTermen('2026-08-14 23:59:00', 'la_n_zile:0', REF), null);
verifica('data stricata -> null', urmatorulTermen('nu-e-o-data', 'zilnic', REF), null);

console.log('\n=== ETICHETE ===');
verifica('eticheta cunoscuta', etichetaRecurenta('saptamanal'), 'Săptămânal');
verifica('eticheta pentru la_n_zile predefinit', etichetaRecurenta('la_n_zile:90'), 'La 3 luni');
verifica('eticheta pentru la_n_zile arbitrar', etichetaRecurenta('la_n_zile:45'), 'La 45 zile');
verifica('fara recurenta -> text gol', etichetaRecurenta(null), '');

console.log('\n=== GRUPAREA DUPA URGENTA ===');
const ACUM = '2026-08-14 10:00:00';
verifica('fara termen', urgentaPentru(null, ACUM), 'fara_termen');
verifica('ieri = depasit', urgentaPentru('2026-08-13 23:59:00', ACUM), 'depasit');
verifica('azi, mai tarziu = azi', urgentaPentru('2026-08-14 23:59:00', ACUM), 'azi');
verifica('azi, ora trecuta = depasit', urgentaPentru('2026-08-14 09:00:00', ACUM), 'depasit');
verifica('maine = saptamana', urgentaPentru('2026-08-15 23:59:00', ACUM), 'saptamana');
verifica('peste 7 zile = saptamana', urgentaPentru('2026-08-21 23:59:00', ACUM), 'saptamana');
verifica('peste 8 zile = mai tarziu', urgentaPentru('2026-08-22 23:59:00', ACUM), 'mai_tarziu');

// Regula pentru care termenul implicit e 23:59: un task pus pe AZI nu are voie
// sa apara depasit dimineata.
verifica('task pus pe azi NU e depasit dimineata', urgentaPentru(laTermen('2026-08-14'), '2026-08-14 07:00:00'), 'azi');
verifica('acelasi task e depasit maine', urgentaPentru(laTermen('2026-08-14'), '2026-08-15 07:00:00'), 'depasit');

console.log(`\n===== ${treceri} trecute, ${caderi} picate =====\n`);
process.exit(caderi > 0 ? 1 : 0);
