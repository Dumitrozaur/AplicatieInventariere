/**
 * Culorile seriilor din grafice si ale categoriilor de produs.
 *
 * In `part_categories.color` se stocheaza NUMARUL slotului ('1'…'8'), nu un cod
 * hexazecimal. Motivul: fiecare slot are o nuanta pentru tema deschisa si alta
 * pentru cea intunecata, iar o valoare fixa ar arata prost pe una dintre ele.
 * Numarul se traduce in `var(--seria-N)`, iar tema alege nuanta.
 *
 * Ordinea sloturilor a fost verificata cu validatorul de palete, pe fundalurile
 * reale ale aplicatiei: perechile alaturate raman distincte si pentru daltonism.
 * Nu o reordona fara sa revalidezi.
 */

export const SLOTURI = ['1', '2', '3', '4', '5', '6', '7', '8'] as const;
export type Slot = (typeof SLOTURI)[number];

export const NUME_SLOT: Record<string, string> = {
	'1': 'Albastru',
	'2': 'Portocaliu',
	'3': 'Verde-apă',
	'4': 'Galben',
	'5': 'Roz',
	'6': 'Verde',
	'7': 'Violet',
	'8': 'Roșu'
};

/**
 * Culoarea CSS pentru o valoare stocata.
 * Accepta si coduri hexazecimale vechi, dinainte de trecerea la sloturi.
 */
export function culoare(stocat: string | null | undefined): string {
	if (!stocat) return 'var(--c-text-faint)';
	if (stocat.startsWith('#')) return stocat;
	return SLOTURI.includes(stocat as Slot) ? `var(--seria-${stocat})` : 'var(--c-text-faint)';
}

/** Slotul urmator liber, ca doua categorii sa nu porneasca cu aceeasi culoare. */
export function slotLiber(folosite: (string | null)[]): Slot {
	const set = new Set(folosite.filter(Boolean) as string[]);
	return (SLOTURI.find((s) => !set.has(s)) ?? '1') as Slot;
}

/**
 * Culoarea unei serii dupa pozitie, pentru grafice.
 * Peste 8 serii nu se genereaza culori noi — restul se pliaza in „Altele".
 */
export function serie(index: number): string {
	return `var(--seria-${(index % 8) + 1})`;
}
