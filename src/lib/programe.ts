import { invoke } from '@tauri-apps/api/core';
import { execute, select, selectOne } from './db';
import { acum } from './recurenta';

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
	proiect_id: number | null;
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
	proiect_name: string | null;
	/** denumirea articolului de inventar potrivit, cand exista (faza P3) */
	item_name: string | null;
}

const PROGRAM_SELECT = `
	SELECT pr.*,
	       mu.label AS masina_label,
	       pj.name   AS proiect_name,
	       it.name   AS item_name
	FROM programe pr
	LEFT JOIN item_units mu ON mu.id = pr.masina_unit_id
	LEFT JOIN proiecte   pj ON pj.id = pr.proiect_id
	LEFT JOIN item_types it ON it.id = pr.item_type_id
`;

/**
 * Lista catalogului. Implicit **doar ce e verificat** — asta e toata miza
 * functiei: n-ai de cautat printre 880 de fisiere, ci printre cele bune.
 */
export function listPrograms(stare: StareProgram | 'toate' = 'verificat'): Promise<ProgramRow[]> {
	if (stare === 'toate') {
		return select<ProgramRow>(`${PROGRAM_SELECT} ORDER BY pr.name`);
	}
	return select<ProgramRow>(`${PROGRAM_SELECT} WHERE pr.stare = $1 ORDER BY pr.name`, [stare]);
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
	proiect_id?: number | null;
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
		   (proiect_id, ordine, name, stare, fisier, nume_original, cale_sursa, amprenta, octeti,
		    masina_unit_id, dialect, citit, scula_nr, scula_desc, scula_diam, scula_raza,
		    z_min, turatie, operatii, verificat_la, note, created_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
		[
			input.proiect_id ?? null,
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
 * Scoate programul din catalog si fisierul din magazie.
 *
 * Fisierul se sterge doar daca nu-l mai foloseste nimeni: acelasi continut
 * importat de doua ori sta o singura data pe disc, sub aceeasi amprenta.
 */
export async function deleteProgram(id: number): Promise<void> {
	const p = await selectOne<{ fisier: string }>('SELECT fisier FROM programe WHERE id=$1', [id]);
	await execute('DELETE FROM programe WHERE id=$1', [id]);
	if (!p) return;
	const alt = await selectOne<{ n: number }>('SELECT COUNT(*) AS n FROM programe WHERE fisier=$1', [
		p.fisier
	]);
	if ((alt?.n ?? 0) === 0) {
		await invoke('program_fisier_sterge', { fisier: p.fisier }).catch(() => {});
	}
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
