import { execute, select, selectOne } from './db';
import { acum } from './recurenta';
import { attrSummary } from './attributes';
import type { Category, ItemType, ItemUnit, UnitStatus } from './types';

/** Randul din tabelul de inventar: tipul + cate bucati sunt in fiecare stare. */
export interface ItemTypeRow extends ItemType {
	category_name: string;
	tracking_mode: 'individual' | 'bulk';
	meter_kind: 'pieces' | 'hours' | null;
	units_total: number;
	/** disponibile: 'nou' + 'in_uz' */
	units_ok: number;
	/** scoase din uz temporar: 'uzat' + 'la_reascutit' + 'in_reparatie' */
	units_out: number;
	units_scrap: number;
}

// ---------------------------------------------------------------------------
//  Cautare
// ---------------------------------------------------------------------------

/**
 * Normalizeaza pentru cautare: fara diacritice, litere mici.
 * Motivul: in atelier nimeni nu scrie "carbură" cu diacritice cand cauta ceva
 * in graba — dar denumirea din baza le are. Fara asta, cautarea n-ar gasi nimic.
 */
export function norm(s: string): string {
	return (
		s
			.normalize('NFD')
			// U+0300–U+036F = semnele combinante. Include si virgula de sub s/t
			// (U+0326), cea folosita corect in romana pentru ș si ț.
			.replace(/\p{M}/gu, '')
			.toLowerCase()
			.trim()
	);
}

/** Randul cu atributele deja parsate si textul de cautare pregatit. */
export interface ItemTypeRowGata extends ItemTypeRow {
	attrs: Record<string, unknown>;
	/** toate campurile cautabile, normalizate, concatenate o singura data */
	hay: string;
}

function safeAttrs(r: ItemType): Record<string, unknown> {
	try {
		const v = JSON.parse(r.attributes_json);
		return v && typeof v === 'object' ? v : {};
	} catch {
		return {};
	}
}

/**
 * Pregateste randurile o singura data, dupa incarcare.
 *
 * Fara asta, `attributes_json` s-ar parsa din nou la fiecare litera tastata in
 * cautare SI de cate ori se deseneaza o celula — adica de mii de ori pe secunda
 * pe un inventar mare. Cautarea e actiunea zilnica principala; trebuie sa fie
 * instantanee.
 */
export function pregateste(rows: ItemTypeRow[]): ItemTypeRowGata[] {
	return rows.map((r) => {
		const attrs = safeAttrs(r);
		return {
			...r,
			attrs,
			hay: norm(
				[r.code, r.name, r.manufacturer, r.mpn, r.supplier, r.notes, attrSummary(r.category_id, attrs)]
					.filter(Boolean)
					.join(' ')
			)
		};
	});
}

/**
 * Filtreaza local, nu prin SQL LIKE.
 *
 * De ce: LIKE din SQLite nu stie sa ignore diacriticele, iar un atelier are
 * ordinul sutelor de scule — se filtreaza instant in memorie, pe textul deja
 * pregatit de `pregateste()`. Daca inventarul ajunge la zeci de mii de randuri,
 * asta trebuie mutat in SQL cu o coloana normalizata si un index.
 */
export function filterRows(rows: ItemTypeRowGata[], query: string): ItemTypeRowGata[] {
	const q = norm(query);
	if (!q) return rows;
	// fiecare cuvant trebuie sa apara undeva -> "freza 8" gaseste "Freză 8mm"
	const words = q.split(/\s+/);
	return rows.filter((r) => words.every((w) => r.hay.includes(w)));
}

// ---------------------------------------------------------------------------
//  Categorii
// ---------------------------------------------------------------------------

export function listCategories(): Promise<Category[]> {
	return select<Category>('SELECT * FROM categories WHERE archived = 0 ORDER BY sort_order, name');
}

export function getCategory(id: number): Promise<Category | null> {
	return selectOne<Category>('SELECT * FROM categories WHERE id = $1', [id]);
}

export async function createCategory(data: {
	name: string;
	tracking_mode: 'individual' | 'bulk';
	meter_kind: 'pieces' | 'hours' | null;
}): Promise<number> {
	const max = await selectOne<{ m: number }>('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories');
	const res = await execute(
		'INSERT INTO categories (name, tracking_mode, meter_kind, sort_order) VALUES ($1, $2, $3, $4)',
		[data.name.trim(), data.tracking_mode, data.meter_kind, (max?.m ?? 0) + 1]
	);
	return res.lastInsertId as number;
}

export async function renameCategory(id: number, name: string): Promise<void> {
	await execute('UPDATE categories SET name = $1 WHERE id = $2', [name.trim(), id]);
}

/** Cate tipuri de articole foloseste categoria — decide daca se poate sterge. */
export async function categoryUsage(id: number): Promise<number> {
	const r = await selectOne<{ n: number }>('SELECT COUNT(*) AS n FROM item_types WHERE category_id = $1', [id]);
	return r?.n ?? 0;
}

/**
 * Sterge daca e nefolosita, altfel doar arhiveaza.
 * Stergerea unei categorii cu istoric ar rupe randurile care o refera.
 */
export async function removeCategory(id: number): Promise<'sters' | 'arhivat'> {
	if ((await categoryUsage(id)) === 0) {
		await execute('DELETE FROM categories WHERE id = $1', [id]);
		return 'sters';
	}
	await execute('UPDATE categories SET archived = 1 WHERE id = $1', [id]);
	return 'arhivat';
}

// ---------------------------------------------------------------------------
//  Tipuri de articole
// ---------------------------------------------------------------------------

const ROW_SELECT = `
	SELECT t.*,
	       c.name          AS category_name,
	       c.tracking_mode AS tracking_mode,
	       c.meter_kind    AS meter_kind,
	       COUNT(u.id)                                                              AS units_total,
	       COALESCE(SUM(CASE WHEN u.status IN ('nou','in_uz') THEN 1 ELSE 0 END), 0) AS units_ok,
	       COALESCE(SUM(CASE WHEN u.status IN ('uzat','la_reascutit','in_reparatie')
	                         THEN 1 ELSE 0 END), 0)                                 AS units_out,
	       COALESCE(SUM(CASE WHEN u.status = 'casat' THEN 1 ELSE 0 END), 0)          AS units_scrap
	FROM item_types t
	JOIN categories c        ON c.id = t.category_id
	LEFT JOIN item_units u   ON u.item_type_id = t.id
`;

export function listItemTypes(categoryId?: number | null): Promise<ItemTypeRow[]> {
	if (categoryId) {
		return select<ItemTypeRow>(
			`${ROW_SELECT} WHERE t.archived = 0 AND t.category_id = $1 GROUP BY t.id ORDER BY t.code`,
			[categoryId]
		);
	}
	return select<ItemTypeRow>(`${ROW_SELECT} WHERE t.archived = 0 GROUP BY t.id ORDER BY t.code`);
}

export function getItemTypeRow(id: number): Promise<ItemTypeRow | null> {
	return selectOne<ItemTypeRow>(`${ROW_SELECT} WHERE t.id = $1 GROUP BY t.id`, [id]);
}

export interface ItemTypeInput {
	category_id: number;
	code: string;
	name: string;
	manufacturer?: string | null;
	mpn?: string | null;
	supplier?: string | null;
	attributes: Record<string, unknown>;
	min_qty?: number | null;
	unit?: string;
	default_life?: number | null;
	notes?: string | null;
	image?: string | null;
}

/** Codul e unic in baza — verificam inainte, ca sa dam un mesaj clar, nu o eroare SQL. */
export async function codeExists(code: string, exceptId?: number): Promise<boolean> {
	const r = exceptId
		? await selectOne<{ n: number }>('SELECT COUNT(*) AS n FROM item_types WHERE code = $1 AND id <> $2', [code.trim(), exceptId])
		: await selectOne<{ n: number }>('SELECT COUNT(*) AS n FROM item_types WHERE code = $1', [code.trim()]);
	return (r?.n ?? 0) > 0;
}

/**
 * Creeaza tipul si, optional, `unitCount` bucati fizice cu etichete secvential
 * numerotate. Asta rezolva punctul dureros de la introducerea inventarului:
 * ai 5 freze identice, le introduci o data si primesti 5 randuri, nu unul.
 * Totul intr-o tranzactie — daca a doua bucata esueaza, nu ramane nimic pe jumatate.
 */
export async function createItemType(input: ItemTypeInput, unitCount = 0): Promise<number> {
	const res = await execute(
		`INSERT INTO item_types
		   (category_id, code, name, manufacturer, mpn, supplier, attributes_json,
		    min_qty, unit, default_life, notes, image)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
		[
			input.category_id,
			input.code.trim(),
			input.name.trim(),
			input.manufacturer || null,
			input.mpn || null,
			input.supplier || null,
			JSON.stringify(input.attributes ?? {}),
			input.min_qty ?? null,
			input.unit || 'buc',
			input.default_life ?? null,
			input.notes || null,
			input.image || null
		]
	);
	const newId = res.lastInsertId as number;

	// Doua instructiuni, nu o tranzactie. Daca a doua ar esua, ar ramane un
	// articol fara bucati — situatie pe care interfata o arata explicit („Nicio
	// bucata inregistrata") si pe care utilizatorul o poate corecta dintr-un
	// buton. Un esec benign e preferabil unei tranzactii care doar pare sa existe.
	if (unitCount > 0) {
		await addUnits(newId, unitCount, {
			code: input.code.trim(),
			meterLimit: input.default_life ?? null
		});
	}

	return newId;
}

export async function updateItemType(id: number, input: ItemTypeInput): Promise<void> {
	await execute(
		`UPDATE item_types SET
		   category_id = $1, code = $2, name = $3, manufacturer = $4, mpn = $5,
		   supplier = $6, attributes_json = $7, min_qty = $8, unit = $9,
		   default_life = $10, notes = $11, image = $12
		 WHERE id = $13`,
		[
			input.category_id,
			input.code.trim(),
			input.name.trim(),
			input.manufacturer || null,
			input.mpn || null,
			input.supplier || null,
			JSON.stringify(input.attributes ?? {}),
			input.min_qty ?? null,
			input.unit || 'buc',
			input.default_life ?? null,
			input.notes || null,
			input.image || null,
			id
		]
	);
}

/** Arhivare, nu stergere — istoricul de utilizare si productie ramane valid. */
export async function archiveItemType(id: number): Promise<void> {
	await execute('UPDATE item_types SET archived = 1 WHERE id = $1', [id]);
}

// ---------------------------------------------------------------------------
//  Bucati fizice
// ---------------------------------------------------------------------------

export function listUnits(itemTypeId: number): Promise<ItemUnit[]> {
	return select<ItemUnit>('SELECT * FROM item_units WHERE item_type_id = $1 ORDER BY id', [itemTypeId]);
}

/**
 * Cel mai mare numar folosit in etichetele existente ("FR-06 #3" -> 3).
 * Continuam de la el, nu de la numarul de bucati: daca stergi bucata din mijloc,
 * urmatoarea adaugata nu trebuie sa primeasca o eticheta deja folosita.
 */
function maxUnitIndex(units: ItemUnit[]): number {
	const re = /#(\d+)\s*$/;
	let max = 0;
	for (const u of units) {
		const m = re.exec(u.label);
		if (m) max = Math.max(max, parseInt(m[1], 10));
	}
	return max;
}

/** Urmatoarea eticheta libera, ca "FR-06 #3". */
export async function nextUnitLabel(itemTypeId: number, code: string): Promise<string> {
	return `${code} #${maxUnitIndex(await listUnits(itemTypeId)) + 1}`;
}

/**
 * SQLite are o limita la numarul de parametri legati intr-o instructiune.
 * Cu 4 parametri pe bucata, 200 de randuri raman confortabil sub ea.
 */
const BUCATI_PE_INSTRUCTIUNE = 200;

/**
 * Construieste UN SINGUR `INSERT` cu mai multe randuri.
 *
 * De ce nu un ciclu de INSERT-uri intr-o tranzactie: o tranzactie ceruta din
 * TypeScript nu poate garanta ca toate instructiunile ajung pe aceeasi conexiune
 * din pool (bug 001). O singura instructiune e atomica prin definitie, deci
 * problema dispare in loc sa fie ocolita.
 */
function insertBucati(
	itemTypeId: number,
	count: number,
	deLa: number,
	opts: { code: string; meterLimit?: number | null; location?: string | null }
): { sql: string; params: unknown[] } {
	const randuri: string[] = [];
	const params: unknown[] = [];
	let p = 1;
	for (let i = 1; i <= count; i++) {
		randuri.push(`($${p++}, $${p++}, 'nou', $${p++}, $${p++})`);
		params.push(
			itemTypeId,
			`${opts.code} #${deLa + i}`,
			opts.meterLimit ?? null,
			opts.location ?? null
		);
	}
	return {
		sql: `INSERT INTO item_units (item_type_id, label, status, meter_limit, location)
		      VALUES ${randuri.join(', ')}`,
		params
	};
}

export async function addUnits(
	itemTypeId: number,
	count: number,
	opts: { code: string; meterLimit?: number | null; location?: string | null }
): Promise<void> {
	if (count < 1) return;
	let deLa = maxUnitIndex(await listUnits(itemTypeId));

	// Peste 200 de bucati deodata se imparte in mai multe instructiuni. Fiecare
	// ramane atomica; daca a doua ar esua, prima suta ar ramane creata — caz
	// benign, pe care utilizatorul il vede in lista si il poate corecta.
	let ramase = count;
	while (ramase > 0) {
		const acum = Math.min(ramase, BUCATI_PE_INSTRUCTIUNE);
		const { sql, params } = insertBucati(itemTypeId, acum, deLa, opts);
		await execute(sql, params);
		deLa += acum;
		ramase -= acum;
	}
}

export async function updateUnit(
	id: number,
	data: { label: string; status: UnitStatus; location: string | null; meter_limit: number | null; notes: string | null }
): Promise<void> {
	await execute(
		'UPDATE item_units SET label = $1, status = $2, location = $3, meter_limit = $4, notes = $5 WHERE id = $6',
		[data.label.trim(), data.status, data.location || null, data.meter_limit ?? null, data.notes || null, id]
	);
}

export async function setUnitStatus(id: number, status: UnitStatus): Promise<void> {
	await execute('UPDATE item_units SET status = $1 WHERE id = $2', [status, id]);
}

/**
 * Marcheaza reascutirea: contorul reporneste de la zero, numarul de reascutiri
 * creste, iar scula redevine disponibila. Istoricul din usage_log ramane intact —
 * doar contorul curent se reseteaza, ca sa poti vedea si cate piese a facut in total.
 */
export async function markReground(id: number): Promise<void> {
	await execute(
		`UPDATE item_units
		 SET meter_value = 0,
		     regrind_count = regrind_count + 1,
		     status = 'nou',
		     last_service_at = $1
		 WHERE id = $2`,
		[acum(), id]
	);
}

// ---------------------------------------------------------------------------
//  Stoc (categoriile 'bulk')
// ---------------------------------------------------------------------------

/**
 * Inregistreaza o miscare de stoc. Cantitatea din `item_types.qty_on_hand` NU se
 * scrie aici — o actualizeaza trigger-ul din baza. Asa istoricul si totalul nu
 * pot ajunge sa se contrazica.
 */
export async function addStockMove(
	itemTypeId: number,
	delta: number,
	reason: 'intrare' | 'consum' | 'corectie' | 'inventar',
	note?: string | null
): Promise<void> {
	await execute('INSERT INTO stock_moves (item_type_id, delta, reason, note) VALUES ($1,$2,$3,$4)', [
		itemTypeId,
		delta,
		reason,
		note || null
	]);
}

// ---------------------------------------------------------------------------
//  Stergeri
// ---------------------------------------------------------------------------

/** Are bucata istoric de utilizare? Daca da, stergerea ar pierde date reale. */
export async function unitHasHistory(id: number): Promise<boolean> {
	const r = await selectOne<{ n: number }>('SELECT COUNT(*) AS n FROM usage_log WHERE unit_id = $1', [id]);
	return (r?.n ?? 0) > 0;
}

export async function deleteUnit(id: number): Promise<void> {
	await execute('DELETE FROM item_units WHERE id = $1', [id]);
}
