/**
 * Proiecția traseului de CNC pe ecran.
 *
 * Modulul nu importă nimic și nu atinge pânza — ca să poată fi verificat din
 * teste. Asta nu e o preferință de stil: desenul nu se poate citi automat, deci
 * dacă matematica e greșită, greșeala s-ar vedea doar ca „arată cumva strâmb".
 * Aici se poate dovedi.
 *
 * Proiecția e **ortografică**, nu în perspectivă. În perspectivă, două trăsături
 * de aceeași mărime ies diferite pe ecran după cât sunt departe — pentru o piesă
 * pe care vrei s-o măsori cu ochiul, e o minciună mică și supărătoare.
 *
 * Vederea de sus nu e un al doilea fel de proiecție: e aceeași cameră la
 * elevație 90°.
 */

export interface Camera {
	ca: number;
	sa: number;
	ce: number;
	se: number;
}

export interface Punct3 {
	x: number;
	y: number;
	z: number;
}

export interface CutieLimite {
	x_min: number;
	x_max: number;
	y_min: number;
	y_max: number;
	z_min: number;
	z_max: number;
}

/** `azimut` = rotire în jurul axei Z; `elevatie` = 90 înseamnă exact de sus. */
export function camera(azimut: number, elevatie: number): Camera {
	const a = (azimut * Math.PI) / 180;
	const e = (elevatie * Math.PI) / 180;
	return { ca: Math.cos(a), sa: Math.sin(a), ce: Math.cos(e), se: Math.sin(e) };
}

/**
 * Un punct din spațiul piesei, dus în planul ecranului.
 *
 * Întoarce `[orizontal, vertical]`, cu verticalul crescând **în sus** — nu cum
 * crește pe ecran. Întoarcerea o face transformarea pânzei, într-un singur loc.
 */
export function proiecteaza(
	m: Camera,
	c: Punct3,
	x: number,
	y: number,
	z: number
): [number, number] {
	const px = x - c.x;
	const py = y - c.y;
	const pz = z - c.z;
	const u = px * m.ca - py * m.sa;
	const v = px * m.sa + py * m.ca;
	return [u, v * m.se + pz * m.ce];
}

/** Centrul cutiei de limite — punctul în jurul căruia se rotește camera. */
export function centru(l: CutieLimite): Punct3 {
	return {
		x: (l.x_min + l.x_max) / 2,
		y: (l.y_min + l.y_max) / 2,
		z: (l.z_min + l.z_max) / 2
	};
}

/**
 * Cât loc ocupă pe ecran cutia piesei, pentru camera dată.
 *
 * Se iau cele opt colțuri: la o proiecție ortografică, întinderea desenului nu
 * poate depăși întinderea cutiei care îl cuprinde, deci opt puncte sunt de ajuns
 * și nu trebuie parcurse cele cincizeci de mii.
 */
export function intindereEcran(
	l: CutieLimite,
	m: Camera,
	c: Punct3
): { hMin: number; hMax: number; vMin: number; vMax: number } {
	let hMin = Infinity;
	let hMax = -Infinity;
	let vMin = Infinity;
	let vMax = -Infinity;
	for (const x of [l.x_min, l.x_max]) {
		for (const y of [l.y_min, l.y_max]) {
			for (const z of [l.z_min, l.z_max]) {
				const [h, v] = proiecteaza(m, c, x, y, z);
				if (h < hMin) hMin = h;
				if (h > hMax) hMax = h;
				if (v < vMin) vMin = v;
				if (v > vMax) vMax = v;
			}
		}
	}
	return { hMin, hMax, vMin, vMax };
}
