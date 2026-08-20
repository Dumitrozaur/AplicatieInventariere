import { invoke } from '@tauri-apps/api/core';
import { execute, select } from './db';
import { acum } from './recurenta';
import type { Alert, AlertSeverity, AlertStatus } from './types';

export const SEVERITATE_ETICHETA: Record<AlertSeverity, string> = {
	critic: 'Critic',
	avertisment: 'Avertisment',
	info: 'Informativ'
};

/**
 * Semn distinct pentru fiecare severitate — nu doar culoare.
 * Ecranul se citeste sub neon, uneori de la doi metri.
 */
export const SEVERITATE_SEMN: Record<AlertSeverity, string> = {
	critic: '✕',
	avertisment: '▲',
	info: '●'
};

export const SURSA_ETICHETA: Record<string, string> = {
	uzura: 'Uzură sculă',
	mentenanta: 'Mentenanță',
	stoc: 'Stoc',
	task: 'Task',
	productie_zi: 'Producție',
	productie_restante: 'Producție'
};

/**
 * Unde duce alerta cand dai click pe ea.
 * Cere doar `source_type`, nu o alerta intreaga — asa poate fi folosita si cu
 * randurile scurte de pe panoul de pornire.
 */
export function linkPentru(a: Pick<Alert, 'source_type'>): string {
	switch (a.source_type) {
		case 'uzura':
			return '/inventar';
		case 'stoc':
			return '/inventar';
		case 'task':
			return '/taskuri';
		case 'productie_zi':
		case 'productie_restante':
			return '/productie';
		default:
			return '/';
	}
}

/** Alertele active, cele critice primele. */
export function listActive(): Promise<Alert[]> {
	return select<Alert>(
		`SELECT * FROM alerts
		 WHERE status IN ('noua','vazuta','amanata')
		 ORDER BY CASE severity WHEN 'critic' THEN 0 WHEN 'avertisment' THEN 1 ELSE 2 END,
		          CASE status WHEN 'amanata' THEN 1 ELSE 0 END,
		          first_raised_at DESC`
	);
}

/** Ultimele alerte rezolvate — dovada ca lucrurile chiar s-au închis. */
export function listRezolvate(limita = 30): Promise<Alert[]> {
	return select<Alert>(
		`SELECT * FROM alerts WHERE status = 'rezolvata' ORDER BY resolved_at DESC LIMIT $1`,
		[limita]
	);
}

export async function marcheazaVazuta(id: number): Promise<void> {
	await execute("UPDATE alerts SET status = 'vazuta' WHERE id = $1 AND status = 'noua'", [id]);
}

export async function marcheazaToateVazute(): Promise<void> {
	await execute("UPDATE alerts SET status = 'vazuta' WHERE status = 'noua'");
}

/**
 * Amana alerta. Motivul care a produs-o NU dispare — de aceea amanarea e
 * singurul mod de a o face sa taca: nu poti „rezolva" din ecran o freza care
 * chiar e uzata. La expirare revine, si e anuntata din nou.
 */
export async function amana(id: number, ore: number): Promise<void> {
	const d = new Date(Date.now() + ore * 3600 * 1000);
	const p = (n: number) => String(n).padStart(2, '0');
	const pana = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:00`;
	await execute("UPDATE alerts SET status = 'amanata', snooze_until = $1 WHERE id = $2", [pana, id]);
}

export async function reactiveaza(id: number): Promise<void> {
	await execute("UPDATE alerts SET status = 'noua', snooze_until = NULL WHERE id = $1", [id]);
}

/** Rulează motorul acum, fără să aștepți următorul ciclu. */
export function verificaAcum(): Promise<number> {
	return invoke<number>('verifica_acum');
}

/**
 * Reevaluare imediată după o acțiune care poate închide o alertă — completarea
 * unui stoc, bifarea unui task, marcarea unei scule ca reascuțită.
 *
 * Fără asta, aplicația află abia la următorul ciclu, adică până la un sfert de
 * oră mai târziu; până atunci arată o alertă despre o problemă deja rezolvată,
 * ceea ce o face să pară stricată chiar și când funcționează.
 *
 * Nu aruncă niciodată: dacă motorul nu răspunde, acțiunea utilizatorului a
 * reușit oricum, iar alerta se va închide la ciclul următor.
 */
export async function reevalueaza(): Promise<void> {
	try {
		await verificaAcum();
	} catch {
		// reevaluarea e un bonus, nu o condiție a acțiunii
	}
}

/** Reîmprospătează numărul de pe iconița din bara de sistem. */
export function reimprospateazaBadge(): Promise<number> {
	return invoke<number>('reimprospateaza_badge');
}

/** Textul „acum 3 ore", pentru vechimea unei alerte. */
export function deCand(momentul: string): string {
	const t = momentul.replace(' ', 'T');
	const atunci = new Date(t).getTime();
	if (Number.isNaN(atunci)) return momentul;

	const minute = Math.floor((Date.now() - atunci) / 60000);
	if (minute < 1) return 'chiar acum';
	if (minute < 60) return `acum ${minute} min`;
	const ore = Math.floor(minute / 60);
	if (ore < 24) return `acum ${ore} ${ore === 1 ? 'oră' : 'ore'}`;
	const zile = Math.floor(ore / 24);
	return `acum ${zile} ${zile === 1 ? 'zi' : 'zile'}`;
}

export type { Alert, AlertSeverity, AlertStatus };
export { acum };
