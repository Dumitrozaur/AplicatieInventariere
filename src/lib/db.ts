import Database from '@tauri-apps/plugin-sql';
import { DB_URL } from './types';

/**
 * Conexiunea la SQLite, deschisa o singura data si refolosita.
 *
 * De ce contine un singur `Database.load`: fereastra e distrusa si recreata
 * de fiecare data cand o inchizi (ca sa nu tinem WebView2 in memorie), deci
 * modulul se reincarca de la zero la fiecare deschidere. Un singleton pe modul
 * e suficient — nu are cum sa ramana o conexiune orfana.
 */
let dbPromise: Promise<Database> | null = null;

export function getDb(): Promise<Database> {
	if (!dbPromise) {
		dbPromise = Database.load(DB_URL);
	}
	return dbPromise;
}

/** SELECT care intoarce randuri tipizate. Foloseste MEREU parametri ($1, $2), nu concatenare. */
export async function select<T>(sql: string, params: unknown[] = []): Promise<T[]> {
	const db = await getDb();
	return db.select<T[]>(sql, params);
}

/** Prima linie sau null — pentru query-uri care intorc cel mult un rand. */
export async function selectOne<T>(sql: string, params: unknown[] = []): Promise<T | null> {
	const rows = await select<T>(sql, params);
	return rows.length > 0 ? rows[0] : null;
}

/** INSERT / UPDATE / DELETE. Intoarce { rowsAffected, lastInsertId }. */
export async function execute(sql: string, params: unknown[] = []) {
	const db = await getDb();
	return db.execute(sql, params);
}

/**
 * Ruleaza mai multe comenzi ca un tot: daca una esueaza, nimic nu ramane pe jumatate.
 * Necesar de ex. la salvarea productiei, unde scriem in production_log,
 * production_days si usage_log deodata.
 */
export async function transaction(fn: () => Promise<void>): Promise<void> {
	await execute('BEGIN');
	try {
		await fn();
		await execute('COMMIT');
	} catch (err) {
		await execute('ROLLBACK');
		throw err;
	}
}

// ---------------------------------------------------------------------------
//  Setari (tabela cheie/valoare)
// ---------------------------------------------------------------------------

export async function getSetting(key: string, fallback = ''): Promise<string> {
	const row = await selectOne<{ value: string }>('SELECT value FROM settings WHERE key = $1', [key]);
	return row?.value ?? fallback;
}

export async function setSetting(key: string, value: string): Promise<void> {
	await execute(
		'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
		[key, value]
	);
}
