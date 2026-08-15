/**
 * Logica de termene si recurenta — calcul pur, fara baza de date.
 *
 * Modulul asta NU importa nimic, intentionat: asa poate fi rulat direct de Node
 * in teste (`scripts/test-taskuri.mjs`), fara sa incerce sa deschida SQLite.
 * Aici sunt regulile cel mai usor de gresit din toata aplicatia — merita
 * verificate separat.
 */

/**
 * Formatul recurentei, tinut ca text in `tasks.recurrence`:
 *   null           — se face o data
 *   'zilnic' | 'saptamanal' | 'lunar'
 *   'la_n_zile:30' — la fiecare N zile
 */
export type Recurenta = string | null;

export const RECURENTE: { valoare: string; eticheta: string }[] = [
	{ valoare: '', eticheta: 'O singură dată' },
	{ valoare: 'zilnic', eticheta: 'Zilnic' },
	{ valoare: 'saptamanal', eticheta: 'Săptămânal' },
	{ valoare: 'lunar', eticheta: 'Lunar' },
	{ valoare: 'la_n_zile:7', eticheta: 'La 7 zile' },
	{ valoare: 'la_n_zile:14', eticheta: 'La 2 săptămâni' },
	{ valoare: 'la_n_zile:90', eticheta: 'La 3 luni' },
	{ valoare: 'la_n_zile:180', eticheta: 'La 6 luni' },
	{ valoare: 'la_n_zile:365', eticheta: 'Anual' }
];

export function etichetaRecurenta(r: Recurenta): string {
	if (!r) return '';
	const gasit = RECURENTE.find((x) => x.valoare === r);
	if (gasit) return gasit.eticheta;
	const m = /^la_n_zile:(\d+)$/.exec(r);
	return m ? `La ${m[1]} zile` : r;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Termenele se stocheaza MEREU ca 'YYYY-MM-DD HH:MM:SS'.
 *
 * Cand alegi doar o zi, ora devine 23:59:00 — termenul expira la finalul zilei.
 * Altfel un task pus pe azi ar aparea depasit de la miezul noptii, ceea ce e
 * fals si face avertizarile sa-si piarda credibilitatea.
 */
export function laTermen(zi: string, ora?: string | null): string {
	return `${zi} ${ora && ora.length >= 4 ? `${ora}:00` : '23:59:00'}`;
}

export function ziDin(due: string): string {
	return due.slice(0, 10);
}

export function oraDin(due: string): string {
	return due.slice(11, 16);
}

/** true daca ora e cea implicita, adica utilizatorul a ales doar ziua. */
export function eDoarZi(due: string): boolean {
	return due.slice(11, 16) === '23:59';
}

/**
 * Momentul curent, 'YYYY-MM-DD HH:MM:SS', in ora LOCALA.
 *
 * ATENTIE — regula pe tot proiectul: **aplicatia scrie explicit toate momentele
 * de timp, in ora locala**. Valorile implicite `datetime('now')` din schema sunt
 * UTC si raman doar ca plasa de siguranta; daca s-ar amesteca cu valorile scrise
 * de aplicatie, comparatiile de scadenta ar fi decalate cu diferenta de fus
 * (vara, 3 ore in Romania) si alertele ar suna la ore gresite.
 *
 * Cand adaugi un INSERT nou intr-o tabela cu coloana de timp, pune valoarea
 * explicit cu `acum()`. Nu te baza pe DEFAULT.
 */
export function acum(): string {
	const d = new Date();
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Ziua de azi, 'YYYY-MM-DD', in ora locala. */
export function ziuaCurenta(): string {
	const d = new Date();
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Urmatorul termen pentru un task recurent.
 *
 * Se calculeaza din termenul PRECEDENT, nu din ziua de azi: o mentenanta lunara
 * bifata cu trei zile intarziere trebuie sa ramana pe aceeasi zi din luna,
 * altfel data aluneca la fiecare repetare.
 *
 * Daca termenul precedent e mult in urma, sarim inainte pana trecem de momentul
 * curent — altfel un task zilnic neatins doua saptamani ar produce paisprezece
 * aparitii deja depasite.
 */
export function urmatorulTermen(
	due: string,
	recurenta: Recurenta,
	fataDe: string = acum()
): string | null {
	if (!recurenta) return null;

	const zi = ziDin(due);
	const ora = due.slice(11) || '23:59:00';
	const [a, l, z] = zi.split('-').map(Number);
	if (!a || !l || !z) return null;

	const ziDorita = z;
	const d = new Date(a, l - 1, z);
	let paznic = 0;
	let rezultat = '';

	do {
		if (recurenta === 'zilnic') {
			d.setDate(d.getDate() + 1);
		} else if (recurenta === 'saptamanal') {
			d.setDate(d.getDate() + 7);
		} else if (recurenta === 'lunar') {
			// Pastram ziua din luna. Trecem intai pe 1, ca sa nu sara Date peste
			// o luna scurta (31 ian + 1 luna ar da 3 martie), apoi fixam ziua la
			// minimul dintre ziua dorita si ultima zi a lunii noi.
			d.setDate(1);
			d.setMonth(d.getMonth() + 1);
			const ultima = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
			d.setDate(Math.min(ziDorita, ultima));
		} else {
			const m = /^la_n_zile:(\d+)$/.exec(recurenta);
			if (!m) return null;
			const n = Number(m[1]);
			if (!Number.isFinite(n) || n <= 0) return null;
			d.setDate(d.getDate() + n);
		}
		rezultat = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${ora}`;
		paznic++;
		// 2000 de pasi = peste 5 ani de recurenta zilnica. Limita exista doar ca
		// o recurenta stricata sa nu blocheze interfata, nu ca sa taie cazuri reale.
	} while (rezultat <= fataDe && paznic < 2000);

	return rezultat;
}

// ---------------------------------------------------------------------------
//  Gruparea dupa urgenta
// ---------------------------------------------------------------------------

export type Urgenta = 'depasit' | 'azi' | 'saptamana' | 'mai_tarziu' | 'fara_termen';

export const URGENTA_ETICHETA: Record<Urgenta, string> = {
	depasit: 'Termen depășit',
	azi: 'Azi',
	saptamana: 'Săptămâna asta',
	mai_tarziu: 'Mai târziu',
	fara_termen: 'Fără termen'
};

/** Grupa in care cade un termen. Ordinea grupelor e si ordinea de afisare. */
export function urgentaPentru(due_at: string | null, referinta: string = acum()): Urgenta {
	if (!due_at) return 'fara_termen';
	if (due_at < referinta) return 'depasit';

	const azi = referinta.slice(0, 10);
	const ziT = ziDin(due_at);
	if (ziT === azi) return 'azi';

	const [a, l, z] = azi.split('-').map(Number);
	const d = new Date(a, l - 1, z + 7);
	const limita = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
	return ziT <= limita ? 'saptamana' : 'mai_tarziu';
}
