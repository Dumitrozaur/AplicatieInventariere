import { invoke } from '@tauri-apps/api/core';
import { execute, select, selectOne } from './db';
import { acum } from './recurenta';

/**
 * Cate id-uri intra in aceeasi instructiune.
 *
 * SQLite are o limita de parametri pe instructiune, iar lista de programe poate
 * creste. Transele sunt singurul lucru care tine stergerea si atribuirea in grup
 * corecte si cand selectia e mare.
 */
const PE_INSTRUCTIUNE = 200;
// Logica de ordonare si grupare sta separat, intr-un modul care nu atinge baza —
// ca sa poata fi verificata direct din teste. Se re-exporta de aici, ca restul
// codului sa ia tot ce ii trebuie dintr-un singur loc.
export { arbore, ordineDinNume, type NodCategorie, type NodPiesa } from './sortare';

/**
 * Catalogul programelor de CNC verificate.
 *
 * Problema de la care a pornit: 880 de fisiere G-code in peste 120 de foldere,
 * din care doar vreo 20 sunt bune de pus pe masina. Starea „e verificat" era
 * tinuta in numele fisierului — GATA, FINAL, BUN — si in cel al folderului, pana
 * la `cordarFinalV2` si `cordarFinalV3`.
 *
 * Doua lucruri de reținut despre model:
 *
 *  * **Un program are exact o scula.** Nu e o simplificare: toate cele 873 de
 *    fisiere cu antet citibil au una singura. O piesa cere o *succesiune* de
 *    programe, si asta e rolul proiectului (faza P2).
 *  * **Fisierul se copiaza in magazie**, nu se indica prin cale. Altfel prima
 *    repostare din CAM peste original ar muta unda verde pe cod neverificat.
 */

export type StareProgram = 'ciorna' | 'verificat' | 'scos';

export const STARE_LABEL: Record<StareProgram, string> = {
	ciorna: 'Ciornă',
	verificat: 'Verificat',
	scos: 'Scos din uz'
};

export interface Program {
	id: number;
	part_id: number | null;
	ordine: number;
	name: string;
	stare: StareProgram;
	fisier: string;
	nume_original: string;
	cale_sursa: string | null;
	amprenta: string;
	octeti: number;
	masina_unit_id: number | null;
	dialect: string | null;
	citit: number;
	scula_nr: string | null;
	scula_desc: string | null;
	scula_diam: number | null;
	scula_raza: number | null;
	z_min: number | null;
	turatie: number | null;
	operatii: string | null;
	item_type_id: number | null;
	inlocuieste_id: number | null;
	verificat_la: string | null;
	note: string | null;
	created_at: string;
}

export interface ProgramRow extends Program {
	masina_label: string | null;
	/** piesa pentru care se ruleaza, si categoria ei — ierarhia de sortare */
	part_code: string | null;
	part_name: string | null;
	category_id: number | null;
	category_name: string | null;
	category_color: string | null;
	/** denumirea articolului de inventar potrivit, cand exista (faza P3) */
	item_name: string | null;
}

const PROGRAM_SELECT = `
	SELECT pr.*,
	       mu.label  AS masina_label,
	       p.code    AS part_code,
	       p.name    AS part_name,
	       pc.id     AS category_id,
	       pc.name   AS category_name,
	       pc.color  AS category_color,
	       it.name   AS item_name
	FROM programe pr
	LEFT JOIN item_units mu     ON mu.id = pr.masina_unit_id
	LEFT JOIN parts p           ON p.id  = pr.part_id
	LEFT JOIN part_categories pc ON pc.id = p.category_id
	LEFT JOIN item_types it     ON it.id = pr.item_type_id
`;

/**
 * Lista catalogului. Implicit **doar ce e verificat** — asta e toata miza
 * functiei: n-ai de cautat printre 880 de fisiere, ci printre cele bune.
 */
export function listPrograms(stare: StareProgram | 'toate' = 'verificat'): Promise<ProgramRow[]> {
	// Ordinea: categorie, piesa, apoi ordinea de rulare dinauntrul piesei.
	// Programele neatribuite ies la final, ca sa se vada ce a mai rămas de sortat.
	const ordonare = `ORDER BY pr.part_id IS NULL, pc.sort_order, p.code, pr.ordine, pr.name`;
	if (stare === 'toate') {
		return select<ProgramRow>(`${PROGRAM_SELECT} ${ordonare}`);
	}
	return select<ProgramRow>(`${PROGRAM_SELECT} WHERE pr.stare = $1 ${ordonare}`, [stare]);
}

export function getProgram(id: number): Promise<ProgramRow | null> {
	return selectOne<ProgramRow>(`${PROGRAM_SELECT} WHERE pr.id = $1`, [id]);
}

/** Cate programe exista pe fiecare stare — pentru contoarele din filtre. */
export async function numaraPeStare(): Promise<Record<StareProgram, number>> {
	const r = await select<{ stare: StareProgram; n: number }>(
		'SELECT stare, COUNT(*) AS n FROM programe GROUP BY stare'
	);
	const out: Record<StareProgram, number> = { ciorna: 0, verificat: 0, scos: 0 };
	for (const x of r) out[x.stare] = x.n;
	return out;
}

// ---------------------------------------------------------------------------
//  Citirea unui folder de pe disc
// ---------------------------------------------------------------------------

/** Ce a citit parserul din antetul fisierului. */
export interface Antet {
	citit: boolean;
	nume: string | null;
	scula_nr: string | null;
	scula_desc: string | null;
	scula_diam: number | null;
	scula_raza: number | null;
	z_min: number | null;
	turatie: number | null;
	operatii: string | null;
	binar: boolean;
	motiv: string | null;
}

export interface Candidat {
	cale: string;
	nume_fisier: string;
	folder: string;
	folder_cale: string;
	extensie: string;
	octeti: number;
	modificat: string;
	amprenta: string;
	dialect: string | null;
	antet: Antet;
	semnatura: string | null;
}

export interface Scanare {
	candidati: Candidat[];
	gasite: number;
	plafon_atins: boolean;
}

/** Citeste un folder recursiv. Nu scrie nimic — poti privi liniștit. */
export function scaneazaFolder(cale: string): Promise<Scanare> {
	return invoke<Scanare>('programe_scaneaza', { cale });
}

/**
 * Amprentele deja aflate in catalog.
 *
 * Importul le foloseste ca sa marcheze ce ai deja, in loc sa te lase sa aduci a
 * doua oara acelasi fisier. Din 880 de fisiere masurate, 125 erau copii identice
 * bit cu bit, deci lucrul asta chiar se intampla.
 */
export async function amprenteCunoscute(): Promise<Map<string, string>> {
	const r = await select<{ amprenta: string; name: string }>(
		'SELECT amprenta, name FROM programe'
	);
	return new Map(r.map((x) => [x.amprenta, x.name]));
}

// ---------------------------------------------------------------------------
//  Import
// ---------------------------------------------------------------------------

interface Importat {
	fisier: string;
	amprenta: string;
	octeti: number;
}

export interface ImportInput {
	name: string;
	stare: StareProgram;
	masina_unit_id?: number | null;
	part_id?: number | null;
	note?: string | null;
}

/**
 * Aduce un program in catalog: copiaza fisierul in magazie, apoi scrie randul.
 *
 * Ordinea conteaza. Copia intai: daca scrierea in baza cade, rămâne un fisier
 * orfan in magazie, ceea ce nu strica nimic si se curata. Invers, randul ar
 * arata spre un fisier inexistent — adica un program „verificat" pe care nu l-ai
 * putea deschide.
 */
export async function importaProgram(c: Candidat, input: ImportInput): Promise<number> {
	const f = await invoke<Importat>('program_importa', { cale: c.cale });
	const a = c.antet;
	const n = acum();

	const res = await execute(
		`INSERT INTO programe
		   (part_id, ordine, name, stare, fisier, nume_original, cale_sursa, amprenta, octeti,
		    masina_unit_id, dialect, citit, scula_nr, scula_desc, scula_diam, scula_raza,
		    z_min, turatie, operatii, verificat_la, note, created_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
		[
			input.part_id ?? null,
			0,
			input.name.trim(),
			input.stare,
			f.fisier,
			c.nume_fisier,
			c.cale,
			f.amprenta,
			f.octeti,
			input.masina_unit_id ?? null,
			c.dialect,
			a.citit ? 1 : 0,
			a.scula_nr,
			a.scula_desc,
			a.scula_diam,
			a.scula_raza,
			a.z_min,
			a.turatie,
			a.operatii,
			input.stare === 'verificat' ? n : null,
			input.note || null,
			n
		]
	);
	return res.lastInsertId as number;
}

// ---------------------------------------------------------------------------
//  Modificari
// ---------------------------------------------------------------------------

export async function updateProgram(
	id: number,
	data: { name: string; masina_unit_id: number | null; note: string | null }
): Promise<void> {
	await execute('UPDATE programe SET name=$1, masina_unit_id=$2, note=$3 WHERE id=$4', [
		data.name.trim(),
		data.masina_unit_id,
		data.note || null,
		id
	]);
}

/** Schimba starea. `verificat_la` se pune doar la trecerea pe verde. */
export async function setStareProgram(id: number, stare: StareProgram): Promise<void> {
	if (stare === 'verificat') {
		await execute('UPDATE programe SET stare=$1, verificat_la=$2 WHERE id=$3', [
			stare,
			acum(),
			id
		]);
		return;
	}
	await execute('UPDATE programe SET stare=$1 WHERE id=$2', [stare, id]);
}

/**
 * Scoate din catalog mai multe programe odată, împreună cu fișierele lor din
 * magazie. Întoarce câte rânduri au dispărut.
 *
 * Fișierele de pe disc, de unde ai importat, **nu se ating niciodată.** Se șterge
 * doar copia din magazia aplicației.
 *
 * Numele din magazie se citesc **înainte** de ștergerea rândurilor, pentru că
 * după aceea n-ar mai fi de unde. Verificarea „mai e folosit de cineva?" se face
 * după, și e o pază care astăzi nu se declanșează niciodată: coloana `fisier` are
 * constrângere de unicitate, deci un fișier din magazie aparține unui singur
 * rând. O las fiindcă nu costă nimic și fiindcă regula de unicitate s-ar putea
 * schimba — vezi nota din plan despre același program folosit la două piese.
 */
export async function deleteProgramsMany(ids: number[]): Promise<number> {
	if (ids.length === 0) return 0;

	const fisiere = new Set<string>();
	for (let i = 0; i < ids.length; i += PE_INSTRUCTIUNE) {
		const b = ids.slice(i, i + PE_INSTRUCTIUNE);
		const locuri = b.map((_, j) => `$${j + 1}`).join(',');
		const r = await select<{ fisier: string }>(
			`SELECT DISTINCT fisier FROM programe WHERE id IN (${locuri})`,
			b
		);
		for (const x of r) fisiere.add(x.fisier);
	}

	let sterse = 0;
	for (let i = 0; i < ids.length; i += PE_INSTRUCTIUNE) {
		const b = ids.slice(i, i + PE_INSTRUCTIUNE);
		const locuri = b.map((_, j) => `$${j + 1}`).join(',');
		const res = await execute(`DELETE FROM programe WHERE id IN (${locuri})`, b);
		sterse += res.rowsAffected ?? 0;
	}

	for (const f of fisiere) {
		const alt = await selectOne<{ n: number }>(
			'SELECT COUNT(*) AS n FROM programe WHERE fisier = $1',
			[f]
		);
		if ((alt?.n ?? 0) === 0) {
			// Un fișier care nu se poate șterge nu are voie să oprească restul:
			// rândul a dispărut deja, iar un fișier orfan în magazie nu stric nimic
			// și se poate curăța mai târziu.
			await invoke('program_fisier_sterge', { fisier: f }).catch(() => {});
		}
	}
	return sterse;
}

/** Scoate un singur program. Trece prin aceeași cale ca ștergerea în grup. */
export async function deleteProgram(id: number): Promise<void> {
	await deleteProgramsMany([id]);
}

// ---------------------------------------------------------------------------
//  Atribuirea la piesa si ordinea de rulare
// ---------------------------------------------------------------------------

/**
 * Leaga mai multe programe de o piesa, intr-o singura instructiune.
 *
 * In grup si nu rand cu rand: cele cinci programe ale unui gat de vioara se
 * atribuie odata, nu in cinci drumuri. Tranșele exista pentru ca SQLite are o
 * limita de parametri pe instructiune, iar lista poate creste.
 */
export async function atribuiePiesa(ids: number[], partId: number | null): Promise<void> {
	for (let i = 0; i < ids.length; i += PE_INSTRUCTIUNE) {
		const bucata = ids.slice(i, i + PE_INSTRUCTIUNE);
		const locuri = bucata.map((_, j) => `$${j + 2}`).join(',');
		await execute(`UPDATE programe SET part_id = $1 WHERE id IN (${locuri})`, [partId, ...bucata]);
	}
}

/**
 * Scrie ordinea de rulare: poziția din lista devine `ordine`.
 *
 * Ordinea conteaza pe bune — la gatul de vioara se degroseaza cu freza de 22,
 * apoi 10, apoi 1.2, apoi 0.9, si abia la final se decupeaza. Inversata, strici
 * piesa.
 */
export async function reordoneaza(ids: number[]): Promise<void> {
	for (let i = 0; i < ids.length; i++) {
		await execute('UPDATE programe SET ordine = $1 WHERE id = $2', [i, ids[i]]);
	}
}

/**
 * Muta un program cu o poziție in sus sau in jos, in cadrul piesei lui.
 *
 * Primeste lista deja afisata, nu o citeste din baza: ordinea de pe ecran e cea
 * pe care o vede omul, si dupa ea se face mutarea. Altfel ar putea sari peste un
 * rand ascuns de un filtru.
 */
export async function mutaProgram(
	lista: { id: number }[],
	id: number,
	delta: -1 | 1
): Promise<void> {
	const ids = lista.map((p) => p.id);
	const i = ids.indexOf(id);
	const j = i + delta;
	if (i < 0 || j < 0 || j >= ids.length) return;
	[ids[i], ids[j]] = [ids[j], ids[i]];
	await reordoneaza(ids);
}

// ---------------------------------------------------------------------------
//  Fisier
// ---------------------------------------------------------------------------

/** Primele linii din codul pastrat, pentru fisa programului. */
export function capProgram(fisier: string, linii = 60): Promise<string> {
	return invoke<string>('program_cap', { fisier, linii });
}

/** Copiaza programul pe stick, cu numele lui original. */
export function exportaProgram(
	p: Pick<Program, 'fisier' | 'nume_original'>,
	destinatie: string,
	subfolder?: string | null
): Promise<string> {
	return invoke<string>('program_exporta', {
		fisier: p.fisier,
		numeOriginal: p.nume_original,
		destinatie,
		subfolder: subfolder || null
	});
}

/** Deschide in explorator folderul de unde a venit programul. */
export function deschideSursa(cale: string): Promise<void> {
	return invoke('program_deschide_sursa', { cale });
}

export function directorMagazie(): Promise<string> {
	return invoke<string>('programe_director');
}

// ---------------------------------------------------------------------------
//  Traseul sculei
// ---------------------------------------------------------------------------

/** Un drum neîntrerupt al sculei, de același fel. */
export interface Drum {
	/** `true` = deplasare rapidă (G0), fără tăiere */
	rapid: boolean;
	/** coordonatele înlănțuite: x, y, z, x, y, z… */
	pts: number[];
}

export interface Limite {
	x_min: number;
	x_max: number;
	y_min: number;
	y_max: number;
	z_min: number;
	z_max: number;
}

export interface Traseu {
	drumuri: Drum[];
	/**
	 * Limitele se iau DOAR din mișcările de tăiere.
	 *
	 * Deplasările rapide urcă la cota de retragere — s-a măsurat un program real
	 * care urcă la Z=80 fără ca piesa să aibă 80 mm. Dacă s-ar măsura și ele,
	 * răspunsul la „ce semifabricat îmi trebuie?" ar fi mereu mai mare decât
	 * realitatea.
	 */
	limite: Limite;
	puncte: number;
	linii: number;
	taieri: number;
	/** `true` când s-a atins plafonul de puncte și desenul e incomplet */
	trunchiat: boolean;
	/** programul e în toli; cotele au fost prefăcute în milimetri */
	toli: boolean;
	/** coduri întâlnite și trecute cu vederea — G54, M3, M30 și rudele lor */
	ignorate: string[];
}

/**
 * Citește traseul sculei din programul păstrat în magazie.
 *
 * Fișierul se citește **întreg**, nu doar capul lui ca la antet, și se
 * interpretează în Rust: cel mai mare program din atelier are 3,2 MB și 135.000
 * de linii, iar trimiterea lui ca text prin punte doar ca să fie despicat în
 * JavaScript ar fi risipă. Ce se întoarce e deja strâns — mișcările coliniare
 * se strâng, arcele se desfac în segmente.
 */
export function traseuProgram(fisier: string): Promise<Traseu> {
	return invoke<Traseu>('program_traseu', { fisier });
}

// ---------------------------------------------------------------------------
//  Ajutoare de afisare
// ---------------------------------------------------------------------------

export function kb(octeti: number): string {
	return octeti >= 1024 * 1024
		? `${(octeti / 1024 / 1024).toFixed(1)} MB`
		: `${Math.max(1, Math.round(octeti / 1024))} KB`;
}

/**
 * Scula, scrisa pe scurt: „⌀2.8 bullnose end mill".
 * Semnul de diametru ajuta ochiul sa prindă rândul potrivit într-o listă lungă.
 */
export function sculaText(p: Pick<Program, 'scula_diam' | 'scula_desc'>): string {
	if (p.scula_diam === null) return '—';
	const d = Number.isInteger(p.scula_diam) ? String(p.scula_diam) : p.scula_diam.toFixed(2);
	return p.scula_desc ? `⌀${d} ${p.scula_desc}` : `⌀${d}`;
}

/** Aceeasi scurtare, pentru un candidat la import. */
export function sculaTextAntet(a: Antet): string {
	return sculaText({ scula_diam: a.scula_diam, scula_desc: a.scula_desc });
}

/**
 * Semnele de stare pe care le-ai pus de mana in nume si in foldere.
 *
 * NU se bifeaza automat la import. Euristicile evidente — folderul „Coduri Bune"
 * plus „GATA" in nume — ar prinde vreo 150 de fisiere, iar bune sunt cel mult 20.
 * Un tabel cu 150 de bife deja puse te-ar impinge sa dai „Salvează" si sa umpli
 * catalogul exact cu ce vrei sa scapi. Asa ca sunt doar **filtre si evidentieri**:
 * te ajuta sa gasesti cele 20, dar alegerea ramane a ta.
 */
export type Semn = 'bun' | 'test' | 'versiune' | 'vechi';

export function semneCandidat(c: Candidat): Semn[] {
	const text = `${c.folder_cale}/${c.nume_fisier}`.toLowerCase();
	const out: Semn[] = [];
	if (/coduri bune|gata|final|\bbun\b/.test(text)) out.push('bun');
	if (/test/.test(text)) out.push('test');
	if (/v[2-9]\b|v[2-9][^a-z0-9]/.test(text)) out.push('versiune');
	if (/vechi|reciclat|backup|old/.test(text)) out.push('vechi');
	return out;
}

export const SEMN_LABEL: Record<Semn, string> = {
	bun: 'bun',
	test: 'test',
	versiune: 'versiune',
	vechi: 'vechi'
};
