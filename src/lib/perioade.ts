/**
 * Perioade, granularitate si CSV — calcul pur, fara baza de date.
 *
 * Ca si `recurenta.ts`, modulul asta NU importa nimic, ca sa poata fi rulat
 * direct de Node in teste (`scripts/test-rapoarte.mjs`).
 */

export interface Interval {
	de_la: string; // 'YYYY-MM-DD'
	pana_la: string;
}

const p2 = (x: number) => String(x).padStart(2, '0');

export function iso(d: Date): string {
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

export function azi(): string {
	return iso(new Date());
}

/** Numarul de zile calendaristice din interval, ambele capete incluse. */
export function zileIntre(a: string, b: string): number {
	const ms = new Date(`${b}T00:00:00`).getTime() - new Date(`${a}T00:00:00`).getTime();
	return Math.round(ms / 86400000) + 1;
}

export function adunaZile(zi: string, n: number): string {
	const d = new Date(`${zi}T00:00:00`);
	d.setDate(d.getDate() + n);
	return iso(d);
}

// ---------------------------------------------------------------------------
//  Granularitate
// ---------------------------------------------------------------------------

export type Granularitate = 'zi' | 'saptamana' | 'luna';

/**
 * Cat de fin se aduna datele pe axa timpului.
 *
 * Se alege dupa lungimea intervalului, nu de utilizator: 90 de bare zilnice
 * intr-un grafic de 600px produc bare de 4px, adica o pata. Trecerea la
 * saptamani si luni pastreaza graficul citibil.
 */
export function granularitatePentru(iv: Interval): Granularitate {
	const zile = zileIntre(iv.de_la, iv.pana_la);
	if (zile <= 45) return 'zi';
	if (zile <= 240) return 'saptamana';
	return 'luna';
}

// ---------------------------------------------------------------------------
//  Perioade gata facute
// ---------------------------------------------------------------------------

export const PERIOADE = [
	{ cheie: 'saptamana', eticheta: 'Săptămâna asta' },
	{ cheie: 'luna', eticheta: 'Luna asta' },
	{ cheie: 'luna_trecuta', eticheta: 'Luna trecută' },
	{ cheie: 'zile90', eticheta: 'Ultimele 90 de zile' },
	{ cheie: 'an', eticheta: 'Anul acesta' }
] as const;

export type CheiePerioada = (typeof PERIOADE)[number]['cheie'];

/** `referinta` exista ca testele sa nu depinda de ziua in care sunt rulate. */
export function intervalPentru(cheie: CheiePerioada, referinta: Date = new Date()): Interval {
	const acum = referinta;

	switch (cheie) {
		case 'saptamana': {
			// luni e prima zi a saptamanii (getDay() da 0 pentru duminica)
			const zi = (acum.getDay() + 6) % 7;
			const luni = new Date(acum);
			luni.setDate(acum.getDate() - zi);
			return { de_la: iso(luni), pana_la: iso(acum) };
		}
		case 'luna':
			return { de_la: iso(new Date(acum.getFullYear(), acum.getMonth(), 1)), pana_la: iso(acum) };
		case 'luna_trecuta': {
			const prima = new Date(acum.getFullYear(), acum.getMonth() - 1, 1);
			const ultima = new Date(acum.getFullYear(), acum.getMonth(), 0);
			return { de_la: iso(prima), pana_la: iso(ultima) };
		}
		case 'zile90': {
			const start = new Date(acum);
			start.setDate(acum.getDate() - 89);
			return { de_la: iso(start), pana_la: iso(acum) };
		}
		case 'an':
			return { de_la: `${acum.getFullYear()}-01-01`, pana_la: iso(acum) };
	}
}

// ---------------------------------------------------------------------------
//  Export CSV
// ---------------------------------------------------------------------------

export interface RandExport {
	prod_date: string;
	part_code: string;
	part_name: string;
	category_name: string;
	qty: number;
	unit: string;
	machine_label: string | null;
	tool_label: string | null;
	note: string | null;
}

/**
 * Construieste CSV-ul pentru Excel romanesc.
 *
 * Doua decizii care par marunte si nu sunt:
 *  - separatorul e punct-virgula, nu virgula: la noi virgula e separator
 *    zecimal, iar un CSV cu virgule ar ajunge tot pe o singura coloana;
 *  - fisierul incepe cu BOM, altfel diacriticele apar stricate la deschidere.
 */
export function construiesteCSV(randuri: RandExport[]): string {
	const cap = [
		'Data',
		'Cod piesă',
		'Denumire',
		'Categorie',
		'Cantitate',
		'Unitate',
		'Mașină',
		'Sculă',
		'Observație'
	];

	const scapa = (v: unknown): string => {
		const s = v === null || v === undefined ? '' : String(v);
		return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
	};

	const linii = randuri.map((r) =>
		[
			r.prod_date,
			r.part_code,
			r.part_name,
			r.category_name,
			String(r.qty).replace('.', ','),
			r.unit,
			r.machine_label,
			r.tool_label,
			r.note
		]
			.map(scapa)
			.join(';')
	);

	return '﻿' + [cap.join(';'), ...linii].join('\r\n');
}
