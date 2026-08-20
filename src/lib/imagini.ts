import { convertFileSrc, invoke } from '@tauri-apps/api/core';

/**
 * Pozele articolelor.
 *
 * Fisierele stau pe disc, iar in baza se retine doar numele. Interfata le
 * afiseaza prin protocolul de fisiere al lui Tauri (`convertFileSrc`), nu ca
 * date incorporate in pagina: asa nu se incarca zeci de megaocteti de text
 * codificat pentru o lista de articole.
 */

/** Folderul se cere o singura data si se tine minte. */
let director: string | null = null;

async function folder(): Promise<string> {
	if (director === null) {
		director = await invoke<string>('imagini_director');
	}
	return director;
}

/** Numele variantei mici, dedus la fel ca in Rust. */
export function numeMic(nume: string): string {
	const i = nume.lastIndexOf('.');
	return i === -1 ? `${nume}_mic` : `${nume.slice(0, i)}_mic${nume.slice(i)}`;
}

/**
 * Adresa pe care o poate afisa interfata.
 * `mica = true` pentru liste, unde varianta mare ar fi risipa.
 */
export async function urlPoza(nume: string, mica = false): Promise<string> {
	// bara oblica inversa, exprimata prin codul ei: scrisa literal aici, se
	// pierde la trecerea prin unelte care o trateaza ca scapare
	const dir = (await folder()).split(String.fromCharCode(92)).join('/');
	return convertFileSrc(`${dir}/${mica ? numeMic(nume) : nume}`);
}

/**
 * Trimite fisierul ales in Rust, unde e rotit dupa EXIF, redimensionat si
 * salvat in doua marimi. Intoarce numele sub care a fost pastrat.
 */
export async function salveazaPoza(fisier: File): Promise<string> {
	const octeti = new Uint8Array(await fisier.arrayBuffer());
	return invoke<string>('imagine_salveaza', { continut: octeti });
}

export function stergePoza(nume: string): Promise<void> {
	return invoke('imagine_sterge', { nume });
}

/** Marimea maxima acceptata la import, inainte de redimensionare. */
export const MAX_OCTETI = 25 * 1024 * 1024;

export function eImagine(fisier: File): boolean {
	return /^image\//.test(fisier.type) || /\.(jpe?g|png|webp|bmp|gif)$/i.test(fisier.name);
}
