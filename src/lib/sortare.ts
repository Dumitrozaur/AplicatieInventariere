/**
 * Ordonarea si gruparea programelor de CNC.
 *
 * Modulul asta nu atinge baza de date si nu importa nimic — ca sa poata fi
 * verificat direct din testele care ruleaza in Node, fara Tauri in jur. Logica
 * de aici e tocmai cea care merita verificata: ordinea in care se ruleaza
 * programele conteaza pe bune, iar o greseala nu se vede pe ecran, se vede in
 * piesa stricata.
 */

/** Cat ii trebuie lui `ordineDinNume` — nimic mai mult. */
interface CuNume {
	id: number;
	name: string;
}

/**
 * Ordinea citita din numele programelor.
 *
 * Numele din atelier incep cu cifra pasului — `1diModelareNEW`,
 * `2diZgusaturaNEW` si asa mai departe — deci ordinea corecta e deja scrisa
 * acolo si nu trebuie aranjata de mana.
 *
 * Numarul se compara ca numar, nu ca text: altfel `10` ar cadea intre `1` si
 * `2`. Iar un program care nu incepe cu cifra se duce la **urma**, nu la
 * inceput: daca ordinea lui nu e scrisa nicaieri, locul cel mai putin
 * primejdios e la coada, unde se vede si se poate mutat.
 */
export function ordineDinNume<T extends CuNume>(lista: T[]): number[] {
	const cheie = (n: string): [number, string] => {
		const m = n.match(/^\s*(\d+)/);
		return [m ? Number(m[1]) : Number.MAX_SAFE_INTEGER, n.toLowerCase()];
	};
	return [...lista]
		.sort((a, b) => {
			const [na, sa] = cheie(a.name);
			const [nb, sb] = cheie(b.name);
			return na !== nb ? na - nb : sa.localeCompare(sb, 'ro');
		})
		.map((x) => x.id);
}

/** Cat ii trebuie lui `arbore`. */
interface CuPiesa {
	part_id: number | null;
	part_code: string | null;
	part_name: string | null;
	category_id: number | null;
	category_name: string | null;
	category_color: string | null;
}

export interface NodPiesa {
	part_id: number;
	code: string;
	name: string;
	nr: number;
}

export interface NodCategorie {
	category_id: number | null;
	name: string;
	color: string | null;
	nr: number;
	piese: NodPiesa[];
}

/**
 * Arborele pe care se sprijina filtrul din ecranul Programe.
 *
 * Ierarhia cerută — „Gaturi" cu „Vioara, Violoncel, Contrabas" — nu trebuie
 * inventata: exista deja ca `part_categories` si `parts`. Aici doar se strange
 * din programele incarcate, cu numere pe fiecare ramura.
 *
 * Categoria fara id strange programele neatribuite — adica exact ce a mai rămas
 * de sortat. De aia sta la final si nu ascunsa: e o treaba de facut, nu o
 * categorie de scule.
 */
export function arbore(programe: CuPiesa[]): NodCategorie[] {
	const cat = new Map<number | null, NodCategorie>();
	const piese = new Map<string, NodPiesa>();

	for (const p of programe) {
		const ck = p.category_id ?? null;
		let c = cat.get(ck);
		if (!c) {
			c = {
				category_id: ck,
				name: p.category_name ?? 'Neatribuite',
				color: p.category_color,
				nr: 0,
				piese: []
			};
			cat.set(ck, c);
		}
		c.nr++;

		if (p.part_id === null) continue;
		const pk = `${ck}/${p.part_id}`;
		let pz = piese.get(pk);
		if (!pz) {
			pz = { part_id: p.part_id, code: p.part_code ?? '', name: p.part_name ?? '', nr: 0 };
			piese.set(pk, pz);
			c.piese.push(pz);
		}
		pz.nr++;
	}

	for (const c of cat.values()) c.piese.sort((a, b) => a.code.localeCompare(b.code, 'ro'));
	return [...cat.values()].sort((a, b) => {
		if (a.category_id === null) return 1;
		if (b.category_id === null) return -1;
		return a.name.localeCompare(b.name, 'ro');
	});
}
