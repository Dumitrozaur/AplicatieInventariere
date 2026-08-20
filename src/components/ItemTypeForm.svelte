<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import Button from './Button.svelte';
	import CampPoza from './CampPoza.svelte';
	import Field from './Field.svelte';
	import { fieldsFor } from '$lib/attributes';
	import {
		codeExists,
		createItemType,
		listCategories,
		updateItemType,
		type ItemTypeInput,
		type ItemTypeRow
	} from '$lib/inventar';
	import { stergePoza } from '$lib/imagini';
	import { parseAttributes, type Category } from '$lib/types';

	interface Props {
		/** lipseste la adaugare, prezent la editare */
		initial?: ItemTypeRow | null;
		onsaved: (id: number) => void;
		oncancel: () => void;
	}

	let { initial = null, onsaved, oncancel }: Props = $props();

	/**
	 * Instantaneu al valorilor de pornire, luat o singura data.
	 *
	 * Formularul e o copie de lucru, nu o oglinda a datelor din baza: daca ai
	 * modificat un camp si intre timp s-ar reincarca articolul, nu vrem sa-ti
	 * dispara ce ai scris. Paginile monteaza componenta abia dupa incarcare,
	 * deci `initial` e deja complet aici.
	 */
	const start = untrack(() => initial);
	const editare = start !== null;

	let categorii = $state<Category[]>([]);
	let categoryId = $state<number>(start?.category_id ?? 0);
	let cod = $state(start?.code ?? '');
	let denumire = $state(start?.name ?? '');
	let producator = $state(start?.manufacturer ?? '');
	let codProducator = $state(start?.mpn ?? '');
	let furnizor = $state(start?.supplier ?? '');
	let durataViata = $state<number | null>(start?.default_life ?? null);
	let minQty = $state<number | null>(start?.min_qty ?? null);
	let unitate = $state(start?.unit ?? 'buc');
	let observatii = $state(start?.notes ?? '');
	let poza = $state<string | null>(start?.image ?? null);
	const pozaInitiala = start?.image ?? null;
	let bucatiInitiale = $state<number | null>(1);
	let atribute = $state<Record<string, unknown>>(
		start ? parseAttributes(start.attributes_json) : {}
	);

	let erori = $state<Record<string, string>>({});
	let salvez = $state(false);
	let eroareGenerala = $state('');

	const categoria = $derived(categorii.find((c) => c.id === categoryId) ?? null);
	const campuri = $derived(fieldsFor(categoryId));
	const eBulk = $derived(categoria?.tracking_mode === 'bulk');
	const contor = $derived(categoria?.meter_kind ?? null);

	onMount(async () => {
		categorii = await listCategories();
		if (!categoryId && categorii.length > 0) categoryId = categorii[0].id;
	});

	function valideaza(): boolean {
		const e: Record<string, string> = {};
		if (!cod.trim()) e.cod = 'Codul e obligatoriu — după el cauți scula.';
		if (!denumire.trim()) e.denumire = 'Denumirea e obligatorie.';
		if (!categoryId) e.categorie = 'Alege o categorie.';
		if (!eBulk && !editare && (bucatiInitiale ?? 0) < 0) e.bucati = 'Nu poate fi negativ.';
		erori = e;
		return Object.keys(e).length === 0;
	}

	/** O poza incarcata si nesalvata n-are ce cauta pe disc. */
	async function renunta() {
		if (poza && poza !== pozaInitiala) {
			await stergePoza(poza).catch(() => {});
		}
		oncancel();
	}

	async function salveaza(ev: Event) {
		ev.preventDefault();
		eroareGenerala = '';
		if (!valideaza()) return;

		salvez = true;
		try {
			// Verificam unicitatea inainte de INSERT ca sa dam un mesaj pe camp,
			// nu o eroare SQL brutala din constrangerea UNIQUE.
			if (await codeExists(cod, start?.id)) {
				erori = { ...erori, cod: 'Mai există un articol cu acest cod.' };
				salvez = false;
				return;
			}

			const input: ItemTypeInput = {
				category_id: categoryId,
				code: cod,
				name: denumire,
				manufacturer: producator || null,
				mpn: codProducator || null,
				supplier: furnizor || null,
				attributes: atribute,
				image: poza,
				min_qty: minQty,
				unit: unitate || 'buc',
				default_life: durataViata,
				notes: observatii || null
			};

			// Poza veche se sterge abia ACUM, dupa ce salvarea a reusit. Stearsa
			// mai devreme, ai fi pierdut-o daca renuntai la formular.
			if (pozaInitiala && pozaInitiala !== poza) {
				await stergePoza(pozaInitiala).catch(() => {});
			}

			if (start) {
				await updateItemType(start.id, input);
				onsaved(start.id);
			} else {
				const id = await createItemType(input, eBulk ? 0 : (bucatiInitiale ?? 0));
				onsaved(id);
			}
		} catch (e) {
			eroareGenerala = e instanceof Error ? e.message : String(e);
		} finally {
			salvez = false;
		}
	}
</script>

<form onsubmit={salveaza}>
	<section>
		<h2>Ce este</h2>
		<div class="grila">
			<div class="field">
				<label for="categorie">Categorie <span class="req">*</span></label>
				<select id="categorie" bind:value={categoryId} disabled={salvez}>
					{#each categorii as c (c.id)}
						<option value={c.id}>{c.name}</option>
					{/each}
				</select>
				{#if erori.categorie}<p class="err">{erori.categorie}</p>{/if}
			</div>

			<Field
				label="Cod intern"
				bind:value={cod}
				required
				autofocus={!editare}
				placeholder="ex. FR-06-3Z"
				hint="Cum îl cauți zilnic. Scurt și consecvent."
				error={erori.cod}
				disabled={salvez}
			/>

			<Field
				label="Denumire"
				bind:value={denumire}
				required
				wide
				placeholder="ex. Freză frontală 6 mm, 3 tăișuri"
				error={erori.denumire}
				disabled={salvez}
			/>

			<CampPoza bind:value={poza} disabled={salvez} />
		</div>
	</section>

	{#if campuri.length > 0}
		<section>
			<h2>Caracteristici</h2>
			<div class="grila">
				{#each campuri as f (f.key)}
					<Field
						label={f.label}
						type={f.type}
						options={f.options ?? []}
						suffix={f.suffix}
						placeholder={f.placeholder}
						step={f.step}
						min={f.min}
						disabled={salvez}
						bind:value={
							() => (atribute[f.key] ?? '') as string | number,
							(v) => (atribute = { ...atribute, [f.key]: v })
						}
					/>
				{/each}
			</div>
		</section>
	{/if}

	<section>
		<h2>{eBulk ? 'Stoc' : 'Bucăți și uzură'}</h2>
		<div class="grila">
			{#if eBulk}
				<Field
					label="Unitate de măsură"
					bind:value={unitate}
					placeholder="buc, litri, m"
					disabled={salvez}
				/>
				<Field
					label="Prag minim de stoc"
					type="number"
					bind:value={minQty}
					suffix={unitate}
					min={0}
					step={0.1}
					hint="Sub această cantitate primești alertă. Lasă gol dacă nu vrei."
					disabled={salvez}
				/>
			{:else}
				{#if contor}
					<Field
						label={contor === 'hours' ? 'Durată până la revizie' : 'Durată de viață'}
						type="number"
						bind:value={durataViata}
						suffix={contor === 'hours' ? 'ore' : 'piese'}
						min={0}
						step={contor === 'hours' ? 10 : 50}
						hint="Se aplică fiecărei bucăți. Alerta apare la 80% din valoare."
						disabled={salvez}
					/>
				{/if}

				{#if !editare}
					<Field
						label="Câte bucăți ai acum"
						type="number"
						bind:value={bucatiInitiale}
						suffix="buc"
						min={0}
						step={1}
						hint="Se creează automat, numerotate: {cod || 'COD'} #1, #2, #3…"
						error={erori.bucati}
						disabled={salvez}
					/>
				{/if}
			{/if}
		</div>
		{#if editare && !eBulk}
			<p class="nota">Bucățile fizice se administrează din fișa articolului.</p>
		{/if}
	</section>

	<section>
		<h2>De unde vine</h2>
		<div class="grila">
			<Field label="Producător" bind:value={producator} placeholder="ex. Sandvik" disabled={salvez} />
			<Field label="Cod producător" bind:value={codProducator} disabled={salvez} />
			<Field label="Furnizor" bind:value={furnizor} disabled={salvez} />
			<Field label="Observații" type="textarea" bind:value={observatii} wide disabled={salvez} />
		</div>
	</section>

	{#if eroareGenerala}
		<div class="eroare-gen" role="alert">
			<strong>Salvarea a eșuat.</strong>
			<pre>{eroareGenerala}</pre>
		</div>
	{/if}

	<div class="actiuni">
		<Button type="submit" variant="primary" loading={salvez}>
			{editare ? 'Salvează modificările' : 'Adaugă în inventar'}
		</Button>
		<Button onclick={renunta} disabled={salvez}>Renunță</Button>
	</div>
</form>

<style>
	form {
		max-width: 860px;
		display: flex;
		flex-direction: column;
		gap: var(--sp-5);
	}

	section {
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		padding: var(--sp-4);
	}

	h2 {
		font-size: var(--fs-xs);
		font-weight: var(--fw-semibold);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--c-text-muted);
		margin-bottom: var(--sp-4);
	}

	.grila {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: var(--sp-4);
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--sp-1);
		min-width: 0;
	}

	label {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		font-weight: var(--fw-medium);
	}

	.req {
		color: var(--c-danger);
	}

	select {
		height: 32px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
		cursor: pointer;
	}

	select:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.err {
		font-size: var(--fs-xs);
		color: var(--c-danger);
		font-weight: var(--fw-medium);
		margin: 0;
	}

	.nota {
		margin-top: var(--sp-3);
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
	}

	.eroare-gen {
		background: var(--c-danger-soft);
		border: 1px solid var(--c-danger);
		border-radius: var(--r-lg);
		padding: var(--sp-3) var(--sp-4);
	}

	.eroare-gen pre {
		white-space: pre-wrap;
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		margin: var(--sp-2) 0 0;
		user-select: text;
	}

	.actiuni {
		display: flex;
		gap: var(--sp-3);
		position: sticky;
		bottom: 0;
		background: var(--c-bg);
		padding: var(--sp-3) 0;
	}
</style>
