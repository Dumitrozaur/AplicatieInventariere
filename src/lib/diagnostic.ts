import { invoke } from '@tauri-apps/api/core';
import { getSetting } from './db';

/**
 * Starea procesului de fundal.
 *
 * Exista din cauza bug-ului 002: motorul de alerte s-a oprit si nimeni n-a aflat,
 * fiindca nu exista niciun semn vizibil. Acum, daca „ultima verificare" ingheata,
 * se vede din Setari fara sa fie nevoie de unelte de programator.
 */

export function jurnalCiteste(limita = 150): Promise<string[]> {
	return invoke<string[]>('jurnal_citeste', { limita });
}

export function jurnalDeschide(): Promise<void> {
	return invoke('jurnal_deschide');
}

export function jurnalCale(): Promise<string> {
	return invoke<string>('jurnal_cale');
}

export function ultimaVerificare(): Promise<string> {
	return getSetting('ultima_verificare', '');
}

export type StareMotor = 'necunoscuta' | 'bine' | 'intarziat' | 'oprit';

export interface Diagnostic {
	moment: string;
	minute: number | null;
	stare: StareMotor;
	text: string;
}

/**
 * Cat de veche e ultima verificare, raportat la intervalul stabilit.
 *
 * Pragurile sunt relative, nu fixe: cine pune intervalul pe 60 de minute n-ar
 * trebui sa vada „intarziat" dupa 20. Peste trei intervale inseamna ca s-au
 * ratat cel putin doua rulari la rand — atunci ceva chiar e stricat.
 */
export function evalueaza(moment: string, intervalMinute: number): Diagnostic {
	if (!moment) {
		return {
			moment,
			minute: null,
			stare: 'necunoscuta',
			text: 'nicio verificare încă — motorul pornește la câteva secunde după aplicație'
		};
	}

	const t = new Date(moment.replace(' ', 'T')).getTime();
	if (Number.isNaN(t)) {
		return { moment, minute: null, stare: 'necunoscuta', text: moment };
	}

	const minute = Math.max(0, Math.floor((Date.now() - t) / 60000));
	const interval = Math.max(1, intervalMinute);

	const stare: StareMotor =
		minute > interval * 3 ? 'oprit' : minute > interval * 1.5 ? 'intarziat' : 'bine';

	const cand =
		minute < 1 ? 'chiar acum' : minute < 60 ? `acum ${minute} min` : `acum ${Math.floor(minute / 60)} h`;

	return {
		moment,
		minute,
		stare,
		text:
			stare === 'oprit'
				? `ultima verificare ${cand} — motorul pare oprit`
				: stare === 'intarziat'
					? `ultima verificare ${cand} — mai târziu decât ar trebui`
					: `ultima verificare ${cand}`
	};
}
