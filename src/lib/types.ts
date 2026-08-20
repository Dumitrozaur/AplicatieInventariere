/**
 * Tipurile TypeScript oglindesc exact schema din src-tauri/migrations/001_init.sql.
 * Daca modifici schema, modifica si aici — altfel primesti `undefined` fara nicio eroare.
 */

export const DB_URL = 'sqlite:inventar.db';

// ---------------------------------------------------------------------------
//  Enum-uri (corespund constrangerilor CHECK din baza)
// ---------------------------------------------------------------------------

export type TrackingMode = 'individual' | 'bulk';
export type MeterKind = 'pieces' | 'hours' | null;

export type UnitStatus =
	| 'nou'
	| 'in_uz'
	| 'uzat'
	| 'la_reascutit'
	| 'in_reparatie'
	| 'casat';

export type TaskPriority = 'scazuta' | 'normala' | 'ridicata' | 'urgenta';
export type TaskStatus = 'deschis' | 'in_lucru' | 'facut' | 'anulat';

export type TriggerKind = 'pieces' | 'hours' | 'calendar' | 'stock_min';

export type AlertSource =
	| 'uzura'
	| 'mentenanta'
	| 'stoc'
	| 'task'
	| 'productie_zi'
	| 'productie_restante';

export type AlertSeverity = 'info' | 'avertisment' | 'critic';
export type AlertStatus = 'noua' | 'vazuta' | 'amanata' | 'rezolvata';

export type ProductionDayStatus = 'notat' | 'nimic_produs';

// Etichete pentru afisare — tinute langa tipuri ca sa nu se imprastie prin componente.
export const UNIT_STATUS_LABEL: Record<UnitStatus, string> = {
	nou: 'Nou',
	in_uz: 'În uz',
	uzat: 'Uzat',
	la_reascutit: 'La reascuțit',
	in_reparatie: 'În reparație',
	casat: 'Casat'
};

export const TASK_PRIORITY_LABEL: Record<TaskPriority, string> = {
	scazuta: 'Scăzută',
	normala: 'Normală',
	ridicata: 'Ridicată',
	urgenta: 'Urgentă'
};

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
	deschis: 'Deschis',
	in_lucru: 'În lucru',
	facut: 'Făcut',
	anulat: 'Anulat'
};

// ---------------------------------------------------------------------------
//  Inventar
// ---------------------------------------------------------------------------

export interface Category {
	id: number;
	name: string;
	tracking_mode: TrackingMode;
	meter_kind: MeterKind;
	icon: string | null;
	sort_order: number;
	archived: number;
}

export interface ItemType {
	id: number;
	category_id: number;
	code: string;
	name: string;
	manufacturer: string | null;
	mpn: string | null;
	supplier: string | null;
	/** JSON serializat — foloseste parseAttributes() ca sa-l citesti */
	attributes_json: string;
	qty_on_hand: number;
	min_qty: number | null;
	unit: string;
	default_life: number | null;
	notes: string | null;
	/** numele fisierului poza; null daca articolul n-are poza */
	image: string | null;
	archived: number;
	created_at: string;
}

export interface ItemUnit {
	id: number;
	item_type_id: number;
	label: string;
	status: UnitStatus;
	location: string | null;
	meter_value: number;
	meter_limit: number | null;
	regrind_count: number;
	acquired_at: string | null;
	cost: number | null;
	last_service_at: string | null;
	notes: string | null;
	created_at: string;
}

export interface UsageLog {
	id: number;
	unit_id: number;
	at: string;
	amount: number;
	source: 'manual' | 'productie';
	source_id: number | null;
	job_ref: string | null;
	note: string | null;
}

export interface StockMove {
	id: number;
	item_type_id: number;
	delta: number;
	reason: 'intrare' | 'consum' | 'corectie' | 'inventar';
	at: string;
	note: string | null;
}

export interface MaintenancePlan {
	id: number;
	scope_type: 'item_type' | 'unit';
	scope_id: number;
	title: string;
	trigger_kind: TriggerKind;
	threshold: number;
	warn_before: number;
	last_done_at: string | null;
	last_done_meter: number | null;
	recurring: number;
	active: number;
	notes: string | null;
	created_at: string;
}

// ---------------------------------------------------------------------------
//  Task-uri
// ---------------------------------------------------------------------------

export interface Task {
	id: number;
	title: string;
	description: string | null;
	due_at: string | null;
	priority: TaskPriority;
	status: TaskStatus;
	link_type: 'item_type' | 'unit' | 'part' | null;
	link_id: number | null;
	recurrence: string | null;
	completed_at: string | null;
	created_at: string;
}

// ---------------------------------------------------------------------------
//  Productie
// ---------------------------------------------------------------------------

export interface PartCategory {
	id: number;
	name: string;
	color: string | null;
	sort_order: number;
	archived: number;
	created_at: string;
}

export interface Part {
	id: number;
	category_id: number;
	code: string;
	name: string;
	description: string | null;
	unit: string;
	cycle_time_min: number | null;
	material: string | null;
	client: string | null;
	notes: string | null;
	archived: number;
	created_at: string;
}

export interface ProductionLog {
	id: number;
	prod_date: string;
	part_id: number;
	qty: number;
	machine_unit_id: number | null;
	tool_unit_id: number | null;
	operator: string | null;
	note: string | null;
	created_at: string;
}

export interface ProductionDay {
	prod_date: string;
	status: ProductionDayStatus;
	closed_at: string;
	note: string | null;
}

// ---------------------------------------------------------------------------
//  Alerte
// ---------------------------------------------------------------------------

export interface Alert {
	id: number;
	source_type: AlertSource;
	source_id: string;
	severity: AlertSeverity;
	title: string;
	body: string | null;
	due_at: string | null;
	status: AlertStatus;
	snooze_until: string | null;
	first_raised_at: string;
	last_notified_at: string | null;
	resolved_at: string | null;
}

// ---------------------------------------------------------------------------
//  Ajutoare
// ---------------------------------------------------------------------------

/** Citeste attributes_json in siguranta — un JSON stricat nu trebuie sa strice ecranul. */
export function parseAttributes(json: string): Record<string, unknown> {
	try {
		const v = JSON.parse(json);
		return v && typeof v === 'object' ? v : {};
	} catch {
		return {};
	}
}

/** Data de azi in formatul folosit de baza ('YYYY-MM-DD'), in ora LOCALA. */
export function today(): string {
	const d = new Date();
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
