import { select, selectOne } from './db';
import type { AlertSeverity, AlertSource, UnitStatus } from './types';

export interface Cifre {
	articole: number;
	articole_noi_7z: number;
	stoc_scazut: number;
	stoc_epuizat: number;
	alerte_critice: number;
	alerte_total: number;
	scule_scoase: number;
	scule_la_reascutit: number;
}

export async function cifre(): Promise<Cifre> {
	const r = await selectOne<Cifre>(
		`SELECT
		   (SELECT COUNT(*) FROM item_types WHERE archived = 0) AS articole,
		   (SELECT COUNT(*) FROM item_types
		     WHERE archived = 0 AND created_at >= datetime('now','-7 days')) AS articole_noi_7z,
		   (SELECT COUNT(*) FROM item_types t JOIN categories c ON c.id = t.category_id
		     WHERE t.archived = 0 AND c.tracking_mode = 'bulk'
		       AND t.min_qty IS NOT NULL AND t.qty_on_hand <= t.min_qty) AS stoc_scazut,
		   (SELECT COUNT(*) FROM item_types t JOIN categories c ON c.id = t.category_id
		     WHERE t.archived = 0 AND c.tracking_mode = 'bulk'
		       AND t.min_qty IS NOT NULL AND t.qty_on_hand <= 0) AS stoc_epuizat,
		   (SELECT COUNT(*) FROM alerts
		     WHERE status IN ('noua','vazuta') AND severity = 'critic') AS alerte_critice,
		   (SELECT COUNT(*) FROM alerts WHERE status IN ('noua','vazuta')) AS alerte_total,
		   (SELECT COUNT(*) FROM item_units
		     WHERE status IN ('uzat','la_reascutit','in_reparatie')) AS scule_scoase,
		   (SELECT COUNT(*) FROM item_units WHERE status = 'la_reascutit') AS scule_la_reascutit`
	);
	return (
		r ?? {
			articole: 0,
			articole_noi_7z: 0,
			stoc_scazut: 0,
			stoc_epuizat: 0,
			alerte_critice: 0,
			alerte_total: 0,
			scule_scoase: 0,
			scule_la_reascutit: 0
		}
	);
}

// ---------------------------------------------------------------------------

export interface RandStoc {
	id: number;
	cod: string;
	nume: string;
	stoc: number;
	minim: number;
	unitate: string;
	categorie: string;
}

/** Consumabilele sub prag, cele mai critice primele. */
export function stocScazut(limita = 6): Promise<RandStoc[]> {
	return select<RandStoc>(
		`SELECT t.id, t.code AS cod, t.name AS nume, t.qty_on_hand AS stoc,
		        t.min_qty AS minim, t.unit AS unitate, c.name AS categorie
		 FROM item_types t
		 JOIN categories c ON c.id = t.category_id
		 WHERE t.archived = 0 AND c.tracking_mode = 'bulk'
		   AND t.min_qty IS NOT NULL AND t.qty_on_hand <= t.min_qty
		 ORDER BY (t.qty_on_hand * 1.0 / NULLIF(t.min_qty, 0)) ASC
		 LIMIT $1`,
		[limita]
	);
}

// ---------------------------------------------------------------------------

export interface AlertaScurta {
	id: number;
	source_type: AlertSource;
	severity: AlertSeverity;
	title: string;
	body: string | null;
	due_at: string | null;
	first_raised_at: string;
}

export function alerteActive(limita = 5): Promise<AlertaScurta[]> {
	return select<AlertaScurta>(
		`SELECT id, source_type, severity, title, body, due_at, first_raised_at
		 FROM alerts
		 WHERE status IN ('noua','vazuta')
		 ORDER BY CASE severity WHEN 'critic' THEN 0 WHEN 'avertisment' THEN 1 ELSE 2 END,
		          COALESCE(due_at, first_raised_at)
		 LIMIT $1`,
		[limita]
	);
}

// ---------------------------------------------------------------------------

export interface UzuraScula {
	id: number;
	eticheta: string;
	denumire: string;
	meter_value: number;
	meter_limit: number;
	meter_kind: 'pieces' | 'hours' | null;
	status: UnitStatus;
}

/**
 * Bucatile cele mai aproape de capatul duratei de viata.
 * Doar cele cu limita stabilita — fara ea, „cat mai are" n-are raspuns.
 */
export function uzuraApropiata(limita = 5): Promise<UzuraScula[]> {
	return select<UzuraScula>(
		`SELECT u.id, u.label AS eticheta, t.name AS denumire, u.meter_value,
		        COALESCE(u.meter_limit, t.default_life) AS meter_limit,
		        c.meter_kind, u.status
		 FROM item_units u
		 JOIN item_types t ON t.id = u.item_type_id
		 JOIN categories c ON c.id = t.category_id
		 WHERE t.archived = 0
		   AND u.status <> 'casat'
		   AND COALESCE(u.meter_limit, t.default_life) > 0
		 ORDER BY (u.meter_value * 1.0 / COALESCE(u.meter_limit, t.default_life)) DESC
		 LIMIT $1`,
		[limita]
	);
}

// ---------------------------------------------------------------------------

export interface Miscare {
	moment: string;
	fel: 'productie' | 'utilizare' | 'stoc';
	descriere: string;
	detaliu: string | null;
}

/**
 * Ultimele lucruri intamplate, din cele trei jurnale deodata.
 *
 * `UNION ALL` peste tabele diferite e mai simplu decat trei interogari plus o
 * imbinare in JavaScript, si lasa sortarea si limita in seama bazei.
 */
export function miscariRecente(limita = 8): Promise<Miscare[]> {
	return select<Miscare>(
		`SELECT * FROM (
		   SELECT pl.created_at AS moment, 'productie' AS fel,
		          'Producție — ' || CAST(CAST(pl.qty AS INTEGER) AS TEXT) || ' × ' || p.name AS descriere,
		          pl.prod_date AS detaliu
		   FROM production_log pl JOIN parts p ON p.id = pl.part_id

		   UNION ALL

		   SELECT ul.at AS moment, 'utilizare' AS fel,
		          'Utilizare — ' || CAST(CAST(ul.amount AS INTEGER) AS TEXT) || ' pe ' || u.label AS descriere,
		          CASE ul.source WHEN 'productie' THEN 'din producție' ELSE ul.note END AS detaliu
		   FROM usage_log ul JOIN item_units u ON u.id = ul.unit_id

		   UNION ALL

		   SELECT sm.at AS moment, 'stoc' AS fel,
		          CASE WHEN sm.delta >= 0 THEN 'Intrare — ' ELSE 'Ieșire — ' END
		            || CAST(ABS(CAST(sm.delta AS INTEGER)) AS TEXT) || ' × ' || t.name AS descriere,
		          sm.reason AS detaliu
		   FROM stock_moves sm JOIN item_types t ON t.id = sm.item_type_id
		 )
		 ORDER BY moment DESC
		 LIMIT $1`,
		[limita]
	);
}
