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
 * AICI A FOST `transaction()`. A FOST SCOASA INTENTIONAT — vezi bug 001.
 *
 * Arata asa, si parea rezonabila:
 *
 *     await execute('BEGIN');
 *     await fn();
 *     await execute('COMMIT');
 *
 * Nu functioneaza. `tauri-plugin-sql` lucreaza printr-un POOL DE CONEXIUNI:
 * fiecare `execute()` imprumuta o conexiune si o da inapoi dupa. Nimic nu
 * garanteaza ca `BEGIN`, scrierile si `COMMIT` ajung pe aceeasi conexiune.
 * Cand nu ajung, conexiunea se intoarce in pool ramasa in tranzactie, iar prima
 * operatie care o primeste mai tarziu esueaza cu
 * „cannot start a transaction within a transaction".
 *
 * **O tranzactie nu se poate construi din apeluri separate peste un pool.**
 *
 * Ce se face in loc, dupa cat de mult conteaza atomicitatea:
 *
 *  1. **O singura instructiune.** Un `INSERT` cu mai multe randuri e atomic prin
 *     definitie. Vezi `insertBucati()` din `inventar.ts`.
 *  2. **Doua instructiuni cu esec benign.** Cand jumatatea ramasa nu strica
 *     nimic si se vede in interfata — vezi `createItemType()`.
 *  3. **O comanda in Rust.** Cand datele chiar trebuie sa se schimbe impreuna:
 *     acolo exista `Transaction` legat de o conexiune anume, cu ROLLBACK
 *     automat. Vezi `src-tauri/src/productie.rs`.
 */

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
