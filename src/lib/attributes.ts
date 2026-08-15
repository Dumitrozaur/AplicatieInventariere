/**
 * Campurile care difera de la o categorie la alta.
 *
 * Se salveaza in `item_types.attributes_json`, nu in coloane proprii — altfel
 * tabela ar avea 40 de coloane goale pe fiecare rand (o freza n-are domeniu de
 * masurare, un subler n-are numar de dinti).
 *
 * Cheia e ID-ul categoriei, nu numele: daca redenumesti "Scule aschietoare" in
 * "Scule", definitiile raman legate corect.
 *
 * O categorie adaugata de utilizator si necunoscuta aici nu se strica — primeste
 * doar campurile comune (cod, denumire, producator...), fara cele specifice.
 */

export const CAT = {
	SCULE: 1,
	MASINI: 2,
	PORTSCULE: 3,
	MASURA: 4,
	CONSUMABILE: 5
} as const;

export type FieldType = 'text' | 'number' | 'select';

export interface FieldDef {
	key: string;
	label: string;
	type: FieldType;
	/** unitatea de masura, afisata in dreapta campului (mm, kW, µm) */
	suffix?: string;
	options?: string[];
	placeholder?: string;
	step?: number;
	min?: number;
	/** camp important — apare si ca o coloana in tabelul de inventar */
	summary?: boolean;
}

export const ATTRIBUTE_SCHEMA: Record<number, FieldDef[]> = {
	[CAT.SCULE]: [
		{ key: 'diametru', label: 'Diametru', type: 'number', suffix: 'mm', step: 0.1, min: 0, summary: true },
		{ key: 'dinti', label: 'Număr de dinți', type: 'number', step: 1, min: 1, summary: true },
		{
			key: 'material',
			label: 'Material',
			type: 'select',
			options: ['Carbură', 'HSS', 'HSS-Co', 'Cermet', 'CBN', 'Diamant (PCD)'],
			summary: true
		},
		{
			key: 'acoperire',
			label: 'Acoperire',
			type: 'select',
			options: ['Fără', 'TiN', 'TiCN', 'TiAlN', 'AlTiN', 'AlCrN', 'DLC', 'nACo']
		},
		{ key: 'raza_colt', label: 'Rază la colț', type: 'number', suffix: 'mm', step: 0.05, min: 0 },
		{ key: 'lungime_taietoare', label: 'Lungime tăietoare', type: 'number', suffix: 'mm', step: 0.5, min: 0 },
		{ key: 'lungime_totala', label: 'Lungime totală', type: 'number', suffix: 'mm', step: 0.5, min: 0 },
		{ key: 'diametru_coada', label: 'Diametru coadă', type: 'number', suffix: 'mm', step: 0.1, min: 0 },
		{ key: 'unghi_elice', label: 'Unghi elice', type: 'number', suffix: '°', step: 1, min: 0 }
	],

	[CAT.MASINI]: [
		{ key: 'model', label: 'Model', type: 'text', placeholder: 'ex. VMC-850', summary: true },
		{ key: 'serie', label: 'Serie', type: 'text' },
		{ key: 'an_fabricatie', label: 'An fabricație', type: 'number', step: 1, min: 1950 },
		{
			key: 'comanda',
			label: 'Comandă numerică',
			type: 'select',
			options: ['Fanuc', 'Siemens', 'Heidenhain', 'Mitsubishi', 'Haas', 'Mach3/4', 'LinuxCNC', 'Alta'],
			summary: true
		},
		{ key: 'axe', label: 'Număr de axe', type: 'number', step: 1, min: 2 },
		{ key: 'cursa_x', label: 'Cursă X', type: 'number', suffix: 'mm', step: 1, min: 0 },
		{ key: 'cursa_y', label: 'Cursă Y', type: 'number', suffix: 'mm', step: 1, min: 0 },
		{ key: 'cursa_z', label: 'Cursă Z', type: 'number', suffix: 'mm', step: 1, min: 0 },
		{ key: 'turatie_max', label: 'Turație maximă', type: 'number', suffix: 'rot/min', step: 100, min: 0 },
		{ key: 'putere', label: 'Putere ax', type: 'number', suffix: 'kW', step: 0.1, min: 0 },
		{ key: 'con_ax', label: 'Con ax', type: 'select', options: ['BT30', 'BT40', 'BT50', 'SK40', 'SK50', 'HSK-A63', 'ISO20', 'ISO30'] }
	],

	[CAT.PORTSCULE]: [
		{
			key: 'tip',
			label: 'Tip',
			type: 'select',
			options: ['Portsculă ER', 'Portsculă Weldon', 'Mandrină hidraulică', 'Mandrină termică', 'Colet ER', 'Bucșă reducție', 'Menghină', 'Altul'],
			summary: true
		},
		{ key: 'con', label: 'Con de prindere', type: 'select', options: ['BT30', 'BT40', 'BT50', 'SK40', 'SK50', 'HSK-A63', 'ISO20', 'ISO30'], summary: true },
		{ key: 'tip_colet', label: 'Tip colet', type: 'select', options: ['ER8', 'ER11', 'ER16', 'ER20', 'ER25', 'ER32', 'ER40'] },
		{ key: 'prindere_min', label: 'Strângere de la', type: 'number', suffix: 'mm', step: 0.1, min: 0 },
		{ key: 'prindere_max', label: 'Strângere până la', type: 'number', suffix: 'mm', step: 0.1, min: 0, summary: true },
		{ key: 'lungime', label: 'Lungime', type: 'number', suffix: 'mm', step: 0.5, min: 0 }
	],

	[CAT.MASURA]: [
		{
			key: 'tip',
			label: 'Tip',
			type: 'select',
			options: ['Șubler', 'Micrometru', 'Comparator', 'Ceas comparator', 'Calibru tampon', 'Calibru filet', 'Cale plan-paralele', 'Raportor', 'Rugozimetru', 'Altul'],
			summary: true
		},
		{ key: 'domeniu_min', label: 'Domeniu de la', type: 'number', suffix: 'mm', step: 0.1 },
		{ key: 'domeniu_max', label: 'Domeniu până la', type: 'number', suffix: 'mm', step: 0.1, summary: true },
		{ key: 'rezolutie', label: 'Rezoluție', type: 'number', suffix: 'mm', step: 0.001, min: 0, summary: true },
		{ key: 'clasa', label: 'Clasă de precizie', type: 'text', placeholder: 'ex. DIN 862' },
		{ key: 'interval_calibrare', label: 'Interval de calibrare', type: 'number', suffix: 'luni', step: 1, min: 1 }
	],

	[CAT.CONSUMABILE]: [
		{
			key: 'tip',
			label: 'Tip',
			type: 'select',
			options: ['Emulsie / răcire', 'Ulei', 'Pânză abrazivă', 'Perii', 'Șuruburi plăcuțe', 'Chei / scule mână', 'Echipament protecție', 'Altul'],
			summary: true
		},
		{ key: 'ambalaj', label: 'Ambalaj', type: 'text', placeholder: 'ex. bidon 20 L', summary: true },
		{ key: 'concentratie', label: 'Concentrație recomandată', type: 'text', placeholder: 'ex. 6-8%' },
		{ key: 'granulatie', label: 'Granulație', type: 'text', placeholder: 'ex. P240' }
	]
};

/** Campurile pentru o categorie; array gol pentru categoriile fara definitii. */
export function fieldsFor(categoryId: number): FieldDef[] {
	return ATTRIBUTE_SCHEMA[categoryId] ?? [];
}

/** Doar campurile marcate `summary` — cele care merita o coloana in tabel. */
export function summaryFieldsFor(categoryId: number): FieldDef[] {
	return fieldsFor(categoryId).filter((f) => f.summary);
}

/**
 * Formateaza o valoare pentru afisare, cu unitatea de masura.
 * Intoarce '' pentru valorile lipsa, ca sa nu apara "undefined mm" in tabel.
 */
export function formatAttr(field: FieldDef, value: unknown): string {
	if (value === null || value === undefined || value === '') return '';
	const text = String(value);
	return field.suffix ? `${text} ${field.suffix}` : text;
}

/**
 * Construieste un rezumat scurt dintr-un rand de inventar, pentru cautare
 * si pentru coloana secundara din tabel. Ex: "8 mm · 3 dinți · Carbură"
 */
export function attrSummary(categoryId: number, attrs: Record<string, unknown>): string {
	return summaryFieldsFor(categoryId)
		.map((f) => formatAttr(f, attrs[f.key]))
		.filter(Boolean)
		.join(' · ');
}
