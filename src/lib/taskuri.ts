import { execute, select, selectOne } from './db';
import { acum, urgentaPentru, urmatorulTermen, type Recurenta } from './recurenta';
import type { Task, TaskPriority, TaskStatus } from './types';

// Calculul de termene si recurenta sta in `recurenta.ts`, care nu atinge baza de
// date — ca sa poata fi testat direct. Reexportam de aici, ca ecranele sa aiba
// un singur loc din care importa tot ce tine de task-uri.
export {
	acum,
	eDoarZi,
	etichetaRecurenta,
	laTermen,
	oraDin,
	RECURENTE,
	URGENTA_ETICHETA,
	urgentaPentru,
	urmatorulTermen,
	ziDin,
	ziuaCurenta,
	type Recurenta,
	type Urgenta
} from './recurenta';

// ---------------------------------------------------------------------------
//  Citire
// ---------------------------------------------------------------------------

export interface TaskRow extends Task {
	/** eticheta lucrului legat, indiferent de tipul legaturii */
	link_label: string | null;
	link_nume: string | null;
}

const TASK_SELECT = `
	SELECT t.*,
	       COALESCE(lu.label, lt.code, lp.code)   AS link_label,
	       COALESCE(ltu.name, lt.name, lp.name)   AS link_nume
	FROM tasks t
	LEFT JOIN item_units lu  ON t.link_type = 'unit'      AND lu.id = t.link_id
	LEFT JOIN item_types ltu ON t.link_type = 'unit'      AND ltu.id = lu.item_type_id
	LEFT JOIN item_types lt  ON t.link_type = 'item_type' AND lt.id = t.link_id
	LEFT JOIN parts lp       ON t.link_type = 'part'      AND lp.id = t.link_id
`;

export function listTasks(status: 'active' | 'facute' | 'toate' = 'active'): Promise<TaskRow[]> {
	const unde =
		status === 'active'
			? "WHERE t.status IN ('deschis','in_lucru')"
			: status === 'facute'
				? "WHERE t.status IN ('facut','anulat')"
				: '';
	// Task-urile fara termen merg la sfarsit: absenta unui termen nu inseamna
	// urgenta maxima, cum ar sugera NULL-urile sortate primele.
	const ordine =
		status === 'facute'
			? 'ORDER BY COALESCE(t.completed_at, t.created_at) DESC'
			: 'ORDER BY CASE WHEN t.due_at IS NULL THEN 1 ELSE 0 END, t.due_at, t.priority';
	return select<TaskRow>(`${TASK_SELECT} ${unde} ${ordine}`);
}

export function getTask(id: number): Promise<TaskRow | null> {
	return selectOne<TaskRow>(`${TASK_SELECT} WHERE t.id = $1`, [id]);
}

/** Grupa de urgenta a unui task. */
export function urgenta(t: Pick<Task, 'due_at'>, referinta?: string) {
	return urgentaPentru(t.due_at, referinta);
}

/** Cate task-uri sunt depasite si cate expira azi — pentru panoul de pornire. */
export async function numaraScadente(): Promise<{ depasite: number; azi: number }> {
	const n = acum();
	const azi = n.slice(0, 10);
	const r = await selectOne<{ depasite: number; azi: number }>(
		`SELECT
		   COALESCE(SUM(CASE WHEN due_at < $1 THEN 1 ELSE 0 END), 0) AS depasite,
		   COALESCE(SUM(CASE WHEN due_at >= $1 AND substr(due_at,1,10) = $2 THEN 1 ELSE 0 END), 0) AS azi
		 FROM tasks
		 WHERE status IN ('deschis','in_lucru') AND due_at IS NOT NULL`,
		[n, azi]
	);
	return { depasite: r?.depasite ?? 0, azi: r?.azi ?? 0 };
}

// ---------------------------------------------------------------------------
//  Scriere
// ---------------------------------------------------------------------------

export interface TaskInput {
	title: string;
	description?: string | null;
	due_at?: string | null;
	priority: TaskPriority;
	link_type?: 'item_type' | 'unit' | 'part' | null;
	link_id?: number | null;
	recurrence?: Recurenta;
}

export async function createTask(input: TaskInput): Promise<number> {
	const res = await execute(
		`INSERT INTO tasks (title, description, due_at, priority, link_type, link_id, recurrence)
		 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
		[
			input.title.trim(),
			input.description || null,
			input.due_at || null,
			input.priority,
			input.link_type || null,
			input.link_id ?? null,
			input.recurrence || null
		]
	);
	return res.lastInsertId as number;
}

export async function updateTask(id: number, input: TaskInput): Promise<void> {
	await execute(
		`UPDATE tasks SET title=$1, description=$2, due_at=$3, priority=$4,
		        link_type=$5, link_id=$6, recurrence=$7
		 WHERE id=$8`,
		[
			input.title.trim(),
			input.description || null,
			input.due_at || null,
			input.priority,
			input.link_type || null,
			input.link_id ?? null,
			input.recurrence || null,
			id
		]
	);
}

export async function setStatus(id: number, status: TaskStatus): Promise<void> {
	await execute(
		`UPDATE tasks
		 SET status = $1,
		     completed_at = CASE WHEN $1 IN ('facut','anulat') THEN $2 ELSE NULL END
		 WHERE id = $3`,
		[status, acum(), id]
	);
}

/**
 * Bifeaza un task. Daca e recurent, creeaza IMEDIAT urmatoarea aparitie.
 *
 * Se creeaza un rand nou in loc sa se mute termenul celui vechi, ca sa ramana
 * istoricul: intr-un atelier conteaza sa poti raspunde la „cand am gresat ultima
 * data masina", nu doar la „cand urmeaza".
 *
 * Intoarce termenul urmatoarei aparitii, ca sa poata fi aratat utilizatorului.
 */
export async function finalizeaza(t: Task): Promise<string | null> {
	await setStatus(t.id, 'facut');

	if (!t.recurrence || !t.due_at) return null;

	const urmatorul = urmatorulTermen(t.due_at, t.recurrence);
	if (!urmatorul) return null;

	await createTask({
		title: t.title,
		description: t.description,
		due_at: urmatorul,
		priority: t.priority,
		link_type: t.link_type,
		link_id: t.link_id,
		recurrence: t.recurrence
	});
	return urmatorul;
}

export async function deleteTask(id: number): Promise<void> {
	await execute('DELETE FROM tasks WHERE id = $1', [id]);
}

// ---------------------------------------------------------------------------
//  Lucruri de care se poate lega un task
// ---------------------------------------------------------------------------

export interface LegaturaOptiune {
	tip: 'unit' | 'item_type' | 'part';
	id: number;
	eticheta: string;
	nume: string;
	grup: string;
}

export async function listLegaturi(): Promise<LegaturaOptiune[]> {
	const [bucati, tipuri, piese] = await Promise.all([
		select<{ id: number; label: string; name: string; cat: string }>(
			`SELECT u.id, u.label, t.name, c.name AS cat
			 FROM item_units u
			 JOIN item_types t ON t.id = u.item_type_id
			 JOIN categories c ON c.id = t.category_id
			 WHERE u.status <> 'casat' AND t.archived = 0
			 ORDER BY c.sort_order, t.code, u.label`
		),
		select<{ id: number; code: string; name: string; cat: string }>(
			`SELECT t.id, t.code, t.name, c.name AS cat
			 FROM item_types t JOIN categories c ON c.id = t.category_id
			 WHERE t.archived = 0 ORDER BY c.sort_order, t.code`
		),
		select<{ id: number; code: string; name: string }>(
			`SELECT id, code, name FROM parts WHERE archived = 0 ORDER BY code`
		)
	]);

	return [
		...bucati.map((b) => ({
			tip: 'unit' as const,
			id: b.id,
			eticheta: b.label,
			nume: b.name,
			grup: `Bucăți — ${b.cat}`
		})),
		...tipuri.map((t) => ({
			tip: 'item_type' as const,
			id: t.id,
			eticheta: t.code,
			nume: t.name,
			grup: `Articole — ${t.cat}`
		})),
		...piese.map((p) => ({
			tip: 'part' as const,
			id: p.id,
			eticheta: p.code,
			nume: p.name,
			grup: 'Piese produse'
		}))
	];
}
