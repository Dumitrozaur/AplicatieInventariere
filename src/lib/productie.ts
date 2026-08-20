import { invoke } from '@tauri-apps/api/core';
import { execute, select, selectOne } from './db';
import { acum } from './recurenta';
import type { Part, PartCategory, ProductionDay, ProductionDayStatus } from './types';

/**
 * NOTA — de ce cele trei operatii de mai jos trec prin Rust si nu prin SQL direct.
 *
 * Productia notata si contorul de uzura al sculei trebuie sa se schimbe IMPREUNA.
 * O tranzactie ceruta din TypeScript nu poate garanta asta: `tauri-plugin-sql`
 * lucreaza printr-un pool de conexiuni, iar un `BEGIN` trimis ca apel separat
 * poate ajunge pe alta conexiune decat scrierile de dupa el (bug 001).
 *
 * In Rust exista obiectul `Transaction`, legat de o conexiune anume, cu ROLLBACK
 * automat daca ceva esueaza. Vezi `src-tauri/src/productie.rs`.
 */

// ---------------------------------------------------------------------------
//  Categorii de produs — administrate DIN APLICATIE
// ---------------------------------------------------------------------------

export function listPartCategories(includeArhivate = false): Promise<PartCategory[]> {
	return select<PartCategory>(
		includeArhivate
			? 'SELECT * FROM part_categories ORDER BY sort_order, name'
			: 'SELECT * FROM part_categories WHERE archived = 0 ORDER BY sort_order, name'
	);
}

export async function createPartCategory(name: string, color: string | null): Promise<number> {
	const max = await selectOne<{ m: number }>(
		'SELECT COALESCE(MAX(sort_order), 0) AS m FROM part_categories'
	);
	const res = await execute(
		'INSERT INTO part_categories (name, color, sort_order) VALUES ($1, $2, $3)',
		[name.trim(), color, (max?.m ?? 0) + 1]
	);
	return res.lastInsertId as number;
}

export async function updatePartCategory(
	id: number,
	data: { name: string; color: string | null }
): Promise<void> {
	await execute('UPDATE part_categories SET name = $1, color = $2 WHERE id = $3', [
		data.name.trim(),
		data.color,
		id
	]);
}

/** Cate piese sunt in categorie — decide daca se poate sterge de tot. */
export async function partCategoryUsage(id: number): Promise<number> {
	const r = await selectOne<{ n: number }>('SELECT COUNT(*) AS n FROM parts WHERE category_id = $1', [
		id
	]);
	return r?.n ?? 0;
}

/**
 * Sterge daca e goala, altfel arhiveaza.
 * O categorie cu piese produse nu poate disparea fara sa strice rapoartele
 * pe lunile trecute.
 */
export async function removePartCategory(id: number): Promise<'sters' | 'arhivat'> {
	if ((await partCategoryUsage(id)) === 0) {
		await execute('DELETE FROM part_categories WHERE id = $1', [id]);
		return 'sters';
	}
	await execute('UPDATE part_categories SET archived = 1 WHERE id = $1', [id]);
	return 'arhivat';
}

// ---------------------------------------------------------------------------
//  Piese
// ---------------------------------------------------------------------------

export interface PartRow extends Part {
	category_name: string;
	category_color: string | null;
	/** cate bucati s-au produs vreodata — arata daca piesa mai e in uz */
	total_produs: number;
	/** cate scule cere reteta piesei */
	scule_necesare: number;
}

const PART_SELECT = `
	SELECT p.*,
	       pc.name  AS category_name,
	       pc.color AS category_color,
	       COALESCE((SELECT SUM(pl.qty) FROM production_log pl WHERE pl.part_id = p.id), 0) AS total_produs,
	       (SELECT COUNT(*) FROM part_tools pt WHERE pt.part_id = p.id) AS scule_necesare
	FROM parts p
	JOIN part_categories pc ON pc.id = p.category_id
`;

export function listParts(categoryId?: number | null): Promise<PartRow[]> {
	if (categoryId) {
		return select<PartRow>(`${PART_SELECT} WHERE p.archived = 0 AND p.category_id = $1 ORDER BY p.code`, [
			categoryId
		]);
	}
	return select<PartRow>(`${PART_SELECT} WHERE p.archived = 0 ORDER BY pc.sort_order, p.code`);
}

export interface PartInput {
	category_id: number;
	code: string;
	name: string;
	description?: string | null;
	unit?: string;
	cycle_time_min?: number | null;
	material?: string | null;
	client?: string | null;
	notes?: string | null;
}

export async function partCodeExists(code: string, exceptId?: number): Promise<boolean> {
	const r = exceptId
		? await selectOne<{ n: number }>('SELECT COUNT(*) AS n FROM parts WHERE code = $1 AND id <> $2', [
				code.trim(),
				exceptId
			])
		: await selectOne<{ n: number }>('SELECT COUNT(*) AS n FROM parts WHERE code = $1', [code.trim()]);
	return (r?.n ?? 0) > 0;
}

export async function createPart(input: PartInput): Promise<number> {
	const res = await execute(
		`INSERT INTO parts (category_id, code, name, description, unit, cycle_time_min, material, client, notes)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
		[
			input.category_id,
			input.code.trim(),
			input.name.trim(),
			input.description || null,
			input.unit || 'buc',
			input.cycle_time_min ?? null,
			input.material || null,
			input.client || null,
			input.notes || null
		]
	);
	return res.lastInsertId as number;
}

export async function updatePart(id: number, input: PartInput): Promise<void> {
	await execute(
		`UPDATE parts SET category_id=$1, code=$2, name=$3, description=$4, unit=$5,
		        cycle_time_min=$6, material=$7, client=$8, notes=$9
		 WHERE id=$10`,
		[
			input.category_id,
			input.code.trim(),
			input.name.trim(),
			input.description || null,
			input.unit || 'buc',
			input.cycle_time_min ?? null,
			input.material || null,
			input.client || null,
			input.notes || null,
			id
		]
	);
}

export async function partUsage(id: number): Promise<number> {
	const r = await selectOne<{ n: number }>(
		'SELECT COUNT(*) AS n FROM production_log WHERE part_id = $1',
		[id]
	);
	return r?.n ?? 0;
}

export async function removePart(id: number): Promise<'sters' | 'arhivat'> {
	if ((await partUsage(id)) === 0) {
		await execute('DELETE FROM parts WHERE id = $1', [id]);
		return 'sters';
	}
	await execute('UPDATE parts SET archived = 1 WHERE id = $1', [id]);
	return 'arhivat';
}

// ---------------------------------------------------------------------------
//  Sculele unei piese — "reteta"
// ---------------------------------------------------------------------------

/**
 * De ce reteta pastreaza TIPURI de scula si nu bucati fizice.
 *
 * O bucata se uzeaza, se reascute, se casa si e inlocuita cu alta. Daca reteta ar
 * arata spre bucata #3, la casarea ei reteta ar ramane sa arate spre o scula
 * moarta — si ar trebui rescrisa la fiecare inlocuire. Tipul de scula, in schimb,
 * nu se schimba: piesa se prelucreaza in continuare cu "freza 6 mm, 3 taisuri",
 * indiferent care exemplar e montat azi.
 *
 * Bucata concreta se alege la notarea productiei, iar formularul propune de la
 * sine exemplarul aflat in uz.
 */

export interface SculaPiesa {
	id: number;
	part_id: number;
	item_type_id: number;
	ordine: number;
	/** codul si denumirea tipului de scula, pentru afisare */
	code: string;
	name: string;
}

export function listPartTools(partId: number): Promise<SculaPiesa[]> {
	return select<SculaPiesa>(
		`SELECT pt.id, pt.part_id, pt.item_type_id, pt.ordine, t.code, t.name
		 FROM part_tools pt
		 JOIN item_types t ON t.id = pt.item_type_id
		 WHERE pt.part_id = $1
		 ORDER BY pt.ordine, t.code`,
		[partId]
	);
}

/**
 * Inlocuieste reteta unei piese.
 *
 * Stergem tot si rescriem, in loc sa calculam diferentele: reteta are trei-patru
 * randuri, iar `part_tools` nu e referita de nimeni — nu se pierde istoric.
 * Productia deja notata isi tine sculele in `usage_log`, complet separat.
 */
export async function setPartTools(partId: number, typeIds: number[]): Promise<void> {
	await execute('DELETE FROM part_tools WHERE part_id = $1', [partId]);
	// pastram doar prima aparitie: constrangerea UNIQUE ar respinge duplicatele,
	// iar o eroare SQL pentru ceva atat de banal ar fi nepoliticoasa
	const unice = [...new Set(typeIds)];
	for (let i = 0; i < unice.length; i++) {
		await execute('INSERT INTO part_tools (part_id, item_type_id, ordine) VALUES ($1,$2,$3)', [
			partId,
			unice[i],
			i
		]);
	}
}

export interface TipSculaOptiune {
	id: number;
	code: string;
	name: string;
	/** cate bucati folosibile exista — 0 inseamna ca reteta n-are ce propune */
	bucati: number;
}

/** Tipurile de scula care pot intra intr-o reteta: cele cu contor de piese. */
export function listToolTypeOptions(): Promise<TipSculaOptiune[]> {
	return select<TipSculaOptiune>(
		`SELECT t.id, t.code, t.name,
		        (SELECT COUNT(*) FROM item_units u
		          WHERE u.item_type_id = t.id AND u.status NOT IN ('casat', 'in_reparatie')) AS bucati
		 FROM item_types t
		 JOIN categories c ON c.id = t.category_id
		 WHERE c.meter_kind = 'pieces' AND t.archived = 0
		 ORDER BY t.code`
	);
}

/**
 * Pentru fiecare tip de scula, bucata pe care formularul o propune singur.
 *
 * Ordinea preferintei: intai ce e IN UZ (aia e montata acum), apoi ce e nou, apoi
 * restul. Bucatile casate sau in reparatie nu intra deloc in discutie — n-are sens
 * sa raportezi productie facuta cu o scula scoasa din atelier.
 */
export async function bucatiSugerate(typeIds: number[]): Promise<Map<number, UnitOptiune>> {
	const harta = new Map<number, UnitOptiune>();
	if (typeIds.length === 0) return harta;

	const locuri = typeIds.map((_, i) => `$${i + 1}`).join(',');
	const randuri = await select<UnitOptiune & { item_type_id: number }>(
		`SELECT u.id, u.label, u.item_type_id, t.name AS item_name, c.id AS category_id
		 FROM item_units u
		 JOIN item_types t ON t.id = u.item_type_id
		 JOIN categories c ON c.id = t.category_id
		 WHERE u.item_type_id IN (${locuri})
		   AND u.status NOT IN ('casat', 'in_reparatie')
		 ORDER BY u.item_type_id,
		          CASE u.status WHEN 'in_uz' THEN 0 WHEN 'nou' THEN 1 WHEN 'uzat' THEN 2 ELSE 3 END,
		          u.id`,
		typeIds
	);

	// primul rand pentru fiecare tip castiga — ORDER BY de mai sus l-a pus in fata
	for (const r of randuri) {
		if (!harta.has(r.item_type_id)) harta.set(r.item_type_id, r);
	}
	return harta;
}

// ---------------------------------------------------------------------------
//  Jurnalul de productie
// ---------------------------------------------------------------------------

export interface ProductionRow {
	id: number;
	prod_date: string;
	part_id: number;
	part_code: string;
	part_name: string;
	part_unit: string;
	category_name: string;
	category_color: string | null;
	qty: number;
	machine_unit_id: number | null;
	machine_label: string | null;
	/** etichetele tuturor sculelor folosite, separate prin virgula; null daca n-a fost niciuna */
	tool_labels: string | null;
	note: string | null;
}

const PROD_SELECT = `
	SELECT pl.id, pl.prod_date, pl.part_id, pl.qty, pl.note,
	       pl.machine_unit_id,
	       p.code  AS part_code,
	       p.name  AS part_name,
	       p.unit  AS part_unit,
	       pc.name  AS category_name,
	       pc.color AS category_color,
	       mu.label AS machine_label,
	       (SELECT GROUP_CONCAT(su.label, ', ')
	          FROM usage_log ul
	          JOIN item_units su ON su.id = ul.unit_id
	         WHERE ul.source = 'productie' AND ul.source_id = pl.id) AS tool_labels
	FROM production_log pl
	JOIN parts p            ON p.id  = pl.part_id
	JOIN part_categories pc ON pc.id = p.category_id
	LEFT JOIN item_units mu ON mu.id = pl.machine_unit_id
`;

export function listProductionForDate(date: string): Promise<ProductionRow[]> {
	return select<ProductionRow>(`${PROD_SELECT} WHERE pl.prod_date = $1 ORDER BY pl.id`, [date]);
}

export interface ProductionInput {
	prod_date: string;
	part_id: number;
	qty: number;
	machine_unit_id?: number | null;
	/** bucatile fizice de scula folosite; fiecare isi primeste randul de utilizare */
	tool_unit_ids?: number[];
	note?: string | null;
}

/**
 * Salveaza o inregistrare de productie si, daca ai spus cu ce scula ai lucrat,
 * genereaza automat randul de utilizare care misca contorul de uzura.
 *
 * Asa nu introduci aceleasi cifre de doua ori: piesele produse SUNT piesele
 * prelucrate de scula. `usage_log` ramane sursa unica de adevar pentru contoare
 * (le intretin trigger-ele din baza), iar `production_log` spune ce ai fabricat.
 */
export async function addProduction(input: ProductionInput): Promise<number> {
	return invoke<number>('productie_adauga', {
		prodDate: input.prod_date,
		partId: input.part_id,
		qty: input.qty,
		machineUnitId: input.machine_unit_id ?? null,
		toolUnitIds: input.tool_unit_ids ?? [],
		note: input.note || null
	});
}

/**
 * Sterge o inregistrare de productie impreuna cu urma ei din `usage_log`.
 *
 * Stergem EXPLICIT randul din usage_log, in aceeasi tranzactie — nu ne bazam pe
 * stergerea in cascada: SQLite declanseaza trigger-ele pe cascade doar cu
 * `recursive_triggers` activat, iar fara trigger contorul sculei ar ramane umflat.
 */
export async function deleteProduction(id: number): Promise<void> {
	await invoke('productie_sterge', { id });
}

export async function updateProductionQty(id: number, qty: number): Promise<void> {
	await invoke('productie_cantitate', { id, qty });
}

// ---------------------------------------------------------------------------
//  Zile de productie
// ---------------------------------------------------------------------------

export async function marcheazaZiua(date: string, status: ProductionDayStatus): Promise<void> {
	await execute(
		`INSERT INTO production_days (prod_date, status, closed_at) VALUES ($1, $2, $3)
		 ON CONFLICT(prod_date) DO UPDATE SET status = excluded.status, closed_at = excluded.closed_at`,
		[date, status, acum()]
	);
}

export function getZiua(date: string): Promise<ProductionDay | null> {
	return selectOne<ProductionDay>('SELECT * FROM production_days WHERE prod_date = $1', [date]);
}

/** Redeschide o zi marcata gresit ca "nimic produs". */
export async function redeschideZiua(date: string): Promise<void> {
	await execute("DELETE FROM production_days WHERE prod_date = $1 AND status = 'nimic_produs'", [
		date
	]);
}

export interface ZiSumar {
	prod_date: string;
	status: ProductionDayStatus | null;
	linii: number;
	total: number;
}

/**
 * Ultimele `zile` zile calendaristice, cu ce s-a notat in fiecare.
 * Zilele care lipsesc din rezultat n-au fost nici notate, nici inchise.
 */
export function listZileRecente(zile = 14): Promise<ZiSumar[]> {
	return select<ZiSumar>(
		`SELECT z.prod_date,
		        z.status,
		        COALESCE(p.linii, 0) AS linii,
		        COALESCE(p.total, 0) AS total
		 FROM (
		     SELECT prod_date, status FROM production_days
		     UNION
		     SELECT DISTINCT prod_date, NULL FROM production_log
		         WHERE prod_date NOT IN (SELECT prod_date FROM production_days)
		 ) z
		 LEFT JOIN (
		     SELECT prod_date, COUNT(*) AS linii, SUM(qty) AS total
		     FROM production_log GROUP BY prod_date
		 ) p ON p.prod_date = z.prod_date
		 ORDER BY z.prod_date DESC
		 LIMIT $1`,
		[zile]
	);
}

// ---------------------------------------------------------------------------
//  Jurnal de utilizare (piese manual + ore de masina)
// ---------------------------------------------------------------------------

export interface UsageRow {
	id: number;
	unit_id: number;
	at: string;
	amount: number;
	source: 'manual' | 'productie';
	source_id: number | null;
	job_ref: string | null;
	note: string | null;
}

export function listUsage(unitId: number, limita = 20): Promise<UsageRow[]> {
	return select<UsageRow>('SELECT * FROM usage_log WHERE unit_id = $1 ORDER BY id DESC LIMIT $2', [
		unitId,
		limita
	]);
}

/**
 * Inregistrare manuala: piese pentru scule, ore pentru masini.
 * Contorul se actualizeaza singur, prin trigger.
 */
export async function addUsage(
	unitId: number,
	amount: number,
	note?: string | null
): Promise<void> {
	await execute(
		"INSERT INTO usage_log (unit_id, at, amount, source, note) VALUES ($1,$2,$3,'manual',$4)",
		[unitId, acum(), amount, note || null]
	);
}

/** Randurile venite din productie se sterg din ecranul de productie, nu de aici. */
export async function deleteUsage(id: number): Promise<void> {
	await execute("DELETE FROM usage_log WHERE id = $1 AND source = 'manual'", [id]);
}

// ---------------------------------------------------------------------------
//  Bucăți selectabile in formularul de productie
// ---------------------------------------------------------------------------

export interface UnitOptiune {
	id: number;
	label: string;
	item_name: string;
	category_id: number;
}

/**
 * Bucatile care pot fi alese ca masina sau ca scula.
 * Excludem ce e casat sau in reparatie — n-are sens sa raportezi productie
 * facuta cu o scula scoasa din uz.
 */
export function listUnitOptiuni(meterKind: 'pieces' | 'hours'): Promise<UnitOptiune[]> {
	return select<UnitOptiune>(
		`SELECT u.id, u.label, t.name AS item_name, c.id AS category_id
		 FROM item_units u
		 JOIN item_types t ON t.id = u.item_type_id
		 JOIN categories c ON c.id = t.category_id
		 WHERE c.meter_kind = $1
		   AND u.status NOT IN ('casat', 'in_reparatie')
		   AND t.archived = 0
		 ORDER BY t.code, u.label`,
		[meterKind]
	);
}
