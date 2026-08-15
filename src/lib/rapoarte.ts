import { select, selectOne } from './db';
import { adunaZile, type Granularitate, type Interval, type RandExport } from './perioade';

// Calculul de perioade, granularitate si CSV sta in `perioade.ts`, care nu atinge
// baza de date — ca sa poata fi testat direct. Reexportam de aici, ca ecranul de
// rapoarte sa aiba un singur loc din care importa.
export {
	adunaZile,
	azi,
	construiesteCSV,
	granularitatePentru,
	intervalPentru,
	iso,
	PERIOADE,
	zileIntre,
	type CheiePerioada,
	type Granularitate,
	type Interval,
	type RandExport
} from './perioade';

// ---------------------------------------------------------------------------
//  Sumar
// ---------------------------------------------------------------------------

export interface Sumar {
	total: number;
	linii: number;
	zile_cu_productie: number;
	zile_inchise: number;
	medie_pe_zi_lucrata: number;
	varf_zi: string | null;
	varf_cantitate: number;
}

export async function sumar(iv: Interval): Promise<Sumar> {
	const r = await selectOne<{ total: number | null; linii: number; zile: number }>(
		`SELECT COALESCE(SUM(qty),0) AS total, COUNT(*) AS linii,
		        COUNT(DISTINCT prod_date) AS zile
		 FROM production_log WHERE prod_date BETWEEN $1 AND $2`,
		[iv.de_la, iv.pana_la]
	);

	const inchise = await selectOne<{ n: number }>(
		`SELECT COUNT(*) AS n FROM production_days
		 WHERE prod_date BETWEEN $1 AND $2 AND status = 'nimic_produs'`,
		[iv.de_la, iv.pana_la]
	);

	const varf = await selectOne<{ prod_date: string; total: number }>(
		`SELECT prod_date, SUM(qty) AS total FROM production_log
		 WHERE prod_date BETWEEN $1 AND $2
		 GROUP BY prod_date ORDER BY total DESC LIMIT 1`,
		[iv.de_la, iv.pana_la]
	);

	const zile = r?.zile ?? 0;
	const total = r?.total ?? 0;

	return {
		total,
		linii: r?.linii ?? 0,
		zile_cu_productie: zile,
		zile_inchise: inchise?.n ?? 0,
		// Media se raporteaza la zilele in care chiar s-a produs, nu la toate
		// zilele din interval — altfel o vacanta ar face media sa para proasta.
		medie_pe_zi_lucrata: zile > 0 ? total / zile : 0,
		varf_zi: varf?.prod_date ?? null,
		varf_cantitate: varf?.total ?? 0
	};
}

// ---------------------------------------------------------------------------
//  Serie in timp
// ---------------------------------------------------------------------------

export interface Punct {
	cheie: string; // '2026-08-14' | '2026-W33' | '2026-08'
	eticheta: string;
	total: number;
}

/**
 * Productia pe unitatea de timp aleasa.
 *
 * Zilele fara productie apar cu zero, nu lipsesc: un gol pe axa e informatie
 * („atunci nu s-a produs"), iar omiterea lor ar face distantele mincinoase.
 */
export async function serieTimp(iv: Interval, gran: Granularitate): Promise<Punct[]> {
	const sql =
		gran === 'zi'
			? `SELECT prod_date AS cheie, SUM(qty) AS total FROM production_log
			   WHERE prod_date BETWEEN $1 AND $2 GROUP BY prod_date`
			: gran === 'saptamana'
				? `SELECT strftime('%Y-W%W', prod_date) AS cheie, SUM(qty) AS total FROM production_log
			   WHERE prod_date BETWEEN $1 AND $2 GROUP BY cheie`
				: `SELECT strftime('%Y-%m', prod_date) AS cheie, SUM(qty) AS total FROM production_log
			   WHERE prod_date BETWEEN $1 AND $2 GROUP BY cheie`;

	const randuri = await select<{ cheie: string; total: number }>(sql, [iv.de_la, iv.pana_la]);
	const gasit = new Map(randuri.map((r) => [r.cheie, r.total]));
	const out: Punct[] = [];

	if (gran === 'zi') {
		for (let z = iv.de_la; z <= iv.pana_la; z = adunaZile(z, 1)) {
			const d = new Date(`${z}T00:00:00`);
			out.push({
				cheie: z,
				eticheta: d.toLocaleDateString('ro-RO', { day: 'numeric', month: 'short' }),
				total: gasit.get(z) ?? 0
			});
		}
		return out;
	}

	if (gran === 'saptamana') {
		const vazute = new Set<string>();
		for (let z = iv.de_la; z <= iv.pana_la; z = adunaZile(z, 1)) {
			const d = new Date(`${z}T00:00:00`);
			// aceeasi definitie ca %W din SQLite: saptamana incepe duminica,
			// prima saptamana a anului e 00
			const start = new Date(d.getFullYear(), 0, 1);
			const zileScurse = Math.round((d.getTime() - start.getTime()) / 86400000);
			const nr = Math.floor((zileScurse + start.getDay()) / 7);
			const cheie = `${d.getFullYear()}-W${String(nr).padStart(2, '0')}`;
			if (vazute.has(cheie)) continue;
			vazute.add(cheie);
			out.push({
				cheie,
				eticheta: d.toLocaleDateString('ro-RO', { day: 'numeric', month: 'short' }),
				total: gasit.get(cheie) ?? 0
			});
		}
		return out;
	}

	const vazute = new Set<string>();
	for (let z = iv.de_la; z <= iv.pana_la; z = adunaZile(z, 1)) {
		const cheie = z.slice(0, 7);
		if (vazute.has(cheie)) continue;
		vazute.add(cheie);
		const d = new Date(`${cheie}-01T00:00:00`);
		out.push({
			cheie,
			eticheta: d.toLocaleDateString('ro-RO', { month: 'short', year: '2-digit' }),
			total: gasit.get(cheie) ?? 0
		});
	}
	return out;
}

// ---------------------------------------------------------------------------
//  Defalcari
// ---------------------------------------------------------------------------

export interface RandCategorie {
	id: number;
	nume: string;
	culoare: string | null;
	total: number;
}

export function peCategorie(iv: Interval): Promise<RandCategorie[]> {
	return select<RandCategorie>(
		`SELECT pc.id, pc.name AS nume, pc.color AS culoare, SUM(pl.qty) AS total
		 FROM production_log pl
		 JOIN parts p ON p.id = pl.part_id
		 JOIN part_categories pc ON pc.id = p.category_id
		 WHERE pl.prod_date BETWEEN $1 AND $2
		 GROUP BY pc.id ORDER BY total DESC`,
		[iv.de_la, iv.pana_la]
	);
}

export interface RandPiesa {
	id: number;
	cod: string;
	nume: string;
	categorie: string;
	culoare: string | null;
	total: number;
	unitate: string;
}

export function pePiesa(iv: Interval, limita = 12): Promise<RandPiesa[]> {
	return select<RandPiesa>(
		`SELECT p.id, p.code AS cod, p.name AS nume, p.unit AS unitate,
		        pc.name AS categorie, pc.color AS culoare,
		        SUM(pl.qty) AS total
		 FROM production_log pl
		 JOIN parts p ON p.id = pl.part_id
		 JOIN part_categories pc ON pc.id = p.category_id
		 WHERE pl.prod_date BETWEEN $1 AND $2
		 GROUP BY p.id ORDER BY total DESC LIMIT $3`,
		[iv.de_la, iv.pana_la, limita]
	);
}

// ---------------------------------------------------------------------------
//  Consumul de scule raportat la productie
// ---------------------------------------------------------------------------

export interface ConsumScula {
	unit_id: number;
	eticheta: string;
	denumire: string;
	piese: number;
	meter_value: number;
	meter_limit: number | null;
	status: string;
}

/**
 * Cate piese s-au produs cu fiecare scula in intervalul ales, alaturi de uzura ei
 * curenta. Arata care scule duc greul — si daca durata de viata stabilita se
 * potriveste cu realitatea.
 */
export function consumScule(iv: Interval): Promise<ConsumScula[]> {
	return select<ConsumScula>(
		`SELECT u.id AS unit_id, u.label AS eticheta, t.name AS denumire,
		        u.meter_value, COALESCE(u.meter_limit, t.default_life) AS meter_limit,
		        u.status,
		        SUM(pl.qty) AS piese
		 FROM production_log pl
		 JOIN item_units u ON u.id = pl.tool_unit_id
		 JOIN item_types t ON t.id = u.item_type_id
		 WHERE pl.prod_date BETWEEN $1 AND $2 AND pl.tool_unit_id IS NOT NULL
		 GROUP BY u.id ORDER BY piese DESC`,
		[iv.de_la, iv.pana_la]
	);
}

// ---------------------------------------------------------------------------
//  Randurile brute, pentru export
// ---------------------------------------------------------------------------

export function randuriExport(iv: Interval): Promise<RandExport[]> {
	return select<RandExport>(
		`SELECT pl.prod_date, p.code AS part_code, p.name AS part_name, p.unit,
		        pc.name AS category_name, pl.qty,
		        mu.label AS machine_label, tu.label AS tool_label, pl.note
		 FROM production_log pl
		 JOIN parts p ON p.id = pl.part_id
		 JOIN part_categories pc ON pc.id = p.category_id
		 LEFT JOIN item_units mu ON mu.id = pl.machine_unit_id
		 LEFT JOIN item_units tu ON tu.id = pl.tool_unit_id
		 WHERE pl.prod_date BETWEEN $1 AND $2
		 ORDER BY pl.prod_date, pl.id`,
		[iv.de_la, iv.pana_la]
	);
}
