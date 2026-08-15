import { execute, select, selectOne, transaction } from './db';
import { acum } from './recurenta';
import type { Part, PartCategory, ProductionDay, ProductionDayStatus } from './types';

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
}

const PART_SELECT = `
	SELECT p.*,
	       pc.name  AS category_name,
	       pc.color AS category_color,
	       COALESCE((SELECT SUM(pl.qty) FROM production_log pl WHERE pl.part_id = p.id), 0) AS total_produs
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
	tool_unit_id: number | null;
	tool_label: string | null;
	note: string | null;
}

const PROD_SELECT = `
	SELECT pl.id, pl.prod_date, pl.part_id, pl.qty, pl.note,
	       pl.machine_unit_id, pl.tool_unit_id,
	       p.code  AS part_code,
	       p.name  AS part_name,
	       p.unit  AS part_unit,
	       pc.name  AS category_name,
	       pc.color AS category_color,
	       mu.label AS machine_label,
	       tu.label AS tool_label
	FROM production_log pl
	JOIN parts p            ON p.id  = pl.part_id
	JOIN part_categories pc ON pc.id = p.category_id
	LEFT JOIN item_units mu ON mu.id = pl.machine_unit_id
	LEFT JOIN item_units tu ON tu.id = pl.tool_unit_id
`;

export function listProductionForDate(date: string): Promise<ProductionRow[]> {
	return select<ProductionRow>(`${PROD_SELECT} WHERE pl.prod_date = $1 ORDER BY pl.id`, [date]);
}

export interface ProductionInput {
	prod_date: string;
	part_id: number;
	qty: number;
	machine_unit_id?: number | null;
	tool_unit_id?: number | null;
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
	let newId = 0;
	await transaction(async () => {
		const res = await execute(
			`INSERT INTO production_log (prod_date, part_id, qty, machine_unit_id, tool_unit_id, note)
			 VALUES ($1,$2,$3,$4,$5,$6)`,
			[
				input.prod_date,
				input.part_id,
				input.qty,
				input.machine_unit_id ?? null,
				input.tool_unit_id ?? null,
				input.note || null
			]
		);
		newId = res.lastInsertId as number;

		if (input.tool_unit_id) {
			// momentul se scrie explicit, in ora locala — vezi nota din recurenta.ts
			await execute(
				`INSERT INTO usage_log (unit_id, at, amount, source, source_id, job_ref)
				 VALUES ($1, $2, $3, 'productie', $4, $5)`,
				[input.tool_unit_id, acum(), input.qty, newId, input.prod_date]
			);
		}

		await marcheazaZiua(input.prod_date, 'notat');
	});
	return newId;
}

/**
 * Sterge o inregistrare de productie impreuna cu urma ei din `usage_log`.
 *
 * Stergem EXPLICIT randul din usage_log, in aceeasi tranzactie — nu ne bazam pe
 * stergerea in cascada: SQLite declanseaza trigger-ele pe cascade doar cu
 * `recursive_triggers` activat, iar fara trigger contorul sculei ar ramane umflat.
 */
export async function deleteProduction(id: number): Promise<void> {
	const rand = await selectOne<{ prod_date: string }>(
		'SELECT prod_date FROM production_log WHERE id = $1',
		[id]
	);
	if (!rand) return;

	await transaction(async () => {
		await execute("DELETE FROM usage_log WHERE source = 'productie' AND source_id = $1", [id]);
		await execute('DELETE FROM production_log WHERE id = $1', [id]);

		// Daca ziua a ramas fara inregistrari, o redeschidem: altfel promptul de
		// la ora fixa ar considera-o notata si n-ar mai intreba niciodata de ea.
		const rest = await selectOne<{ n: number }>(
			'SELECT COUNT(*) AS n FROM production_log WHERE prod_date = $1',
			[rand.prod_date]
		);
		if ((rest?.n ?? 0) === 0) {
			await execute("DELETE FROM production_days WHERE prod_date = $1 AND status = 'notat'", [
				rand.prod_date
			]);
		}
	});
}

export async function updateProductionQty(id: number, qty: number): Promise<void> {
	await transaction(async () => {
		await execute('UPDATE production_log SET qty = $1 WHERE id = $2', [qty, id]);
		// randul de utilizare generat trebuie sa urmeze cantitatea, ca sa nu se
		// desincronizeze contorul de uzura
		await execute("UPDATE usage_log SET amount = $1 WHERE source = 'productie' AND source_id = $2", [
			qty,
			id
		]);
	});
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
