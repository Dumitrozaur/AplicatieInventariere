// Verifica matematica proiectiei traseului de CNC.
//
// Desenul nu se poate citi automat, deci o greseala de calcul s-ar vedea doar ca
// „arata cumva stramb". Aici se poate dovedi.
import { camera, centru, intindereEcran, proiecteaza } from '../src/lib/proiectie.ts';

let treceri = 0;
let caderi = 0;

function aproape(nume, real, asteptat, toleranta = 1e-9) {
	const ok =
		Array.isArray(asteptat)
			? real.length === asteptat.length &&
				real.every((v, i) => Math.abs(v - asteptat[i]) < toleranta)
			: Math.abs(real - asteptat) < toleranta;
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

function adevarat(nume, cond, detaliu = '') {
	if (cond) {
		treceri++;
		console.log(`  [OK]    ${nume}`);
	} else {
		caderi++;
		console.log(`  [PICAT] ${nume}  ${detaliu}`);
	}
}

const O = { x: 0, y: 0, z: 0 };

console.log('\n=== VEDEREA DE SUS E ACEEASI CAMERA LA 90 DE GRADE ===');
{
	const m = camera(0, 90);
	// la 90 de grade, X si Y trec neatinse, iar Z nu misca desenul
	aproape('X si Y trec neatinse', proiecteaza(m, O, 10, 20, 0), [10, 20]);
	aproape('adancimea nu misca punctul pe ecran', proiecteaza(m, O, 10, 20, -50), [10, 20], 1e-6);
	aproape('originea rămâne in centru', proiecteaza(m, O, 0, 0, 0), [0, 0]);
}

console.log('\n=== VEDEREA DIN LATERAL, LA 0 GRADE ===');
{
	const m = camera(0, 0);
	// la 0 grade privim din plan: pe verticala ecranului ajunge Z
	aproape('Z urca pe ecran', proiecteaza(m, O, 0, 0, 7), [0, 7], 1e-9);
	aproape('Y nu mai urca pe ecran', proiecteaza(m, O, 0, 50, 0), [0, 0], 1e-6);
	aproape('X rămâne orizontal', proiecteaza(m, O, 3, 0, 0), [3, 0]);
}

console.log('\n=== ROTIREA ===');
{
	const m = camera(90, 90);
	// rotit cu 90 de grade in jurul lui Z, axa X ajunge pe verticala ecranului
	aproape('X ajunge in sus', proiecteaza(m, O, 10, 0, 0), [0, 10], 1e-6);
	aproape('Y ajunge in stanga', proiecteaza(m, O, 0, 10, 0), [-10, 0], 1e-6);
}

console.log('\n=== CENTRUL CAMEREI ===');
{
	const l = { x_min: 10, x_max: 30, y_min: 100, y_max: 200, z_min: -5, z_max: 5 };
	const c = centru(l);
	aproape('centrul e la mijlocul cutiei', [c.x, c.y, c.z], [20, 150, 0]);
	const m = camera(0, 90);
	aproape('centrul cutiei cade in originea ecranului', proiecteaza(m, c, 20, 150, 0), [0, 0]);
}

console.log('\n=== ORTOGRAFIC: ACEEASI COTA, ACEEASI MARIME ===');
{
	// Proba care deosebeste ortograficul de perspectiva: aceeasi lungime de 10 mm,
	// la doua adancimi foarte diferite, trebuie sa iasa identica pe ecran.
	const m = camera(-35, 55);
	const lung = (z) => {
		const a = proiecteaza(m, O, 0, 0, z);
		const b = proiecteaza(m, O, 10, 0, z);
		return Math.hypot(b[0] - a[0], b[1] - a[1]);
	};
	aproape('o cota de 10 mm arata la fel aproape si departe', lung(0), lung(-500), 1e-9);
}

console.log('\n=== INCADRAREA ===');
{
	const l = { x_min: -50, x_max: 50, y_min: 0, y_max: 200, z_min: -10, z_max: 10 };
	const c = centru(l);
	const m = camera(0, 90);
	const i = intindereEcran(l, m, c);
	aproape('de sus, intinderea e exact cutia', [i.hMin, i.hMax, i.vMin, i.vMax], [-50, 50, -100, 100]);

	// La o camera inclinata, intinderea pe verticala nu poate depasi suma
	// proiectiilor celor doua laturi implicate.
	const m2 = camera(0, 45);
	const i2 = intindereEcran(l, m2, c);
	const maxim = 200 * Math.sin(Math.PI / 4) + 20 * Math.cos(Math.PI / 4);
	adevarat(
		'inclinat, intinderea verticala e plauzibila',
		Math.abs(i2.vMax - i2.vMin - maxim) < 1e-6,
		`primit ${i2.vMax - i2.vMin}, asteptat ${maxim}`
	);
	adevarat('inclinat, intinderea orizontala rămâne latimea', Math.abs(i2.hMax - i2.hMin - 100) < 1e-6);
}

console.log('\n=== CUTIA TURTITA NU DA IMPARTIRE LA ZERO ===');
{
	// o gravura: 1,5 mm de adancime pe 193 x 343 mm
	const l = { x_min: 0, x_max: 193, y_min: 0, y_max: 343, z_min: 3.5, z_max: 5 };
	const i = intindereEcran(l, camera(-35, 55), centru(l));
	adevarat('intinderea e finita', Number.isFinite(i.hMin) && Number.isFinite(i.vMax));
	adevarat('intinderea nu e nula', i.hMax - i.hMin > 1 && i.vMax - i.vMin > 1);
}

console.log(`\n===== ${treceri} trecute, ${caderi} picate =====\n`);
process.exit(caderi > 0 ? 1 : 0);
