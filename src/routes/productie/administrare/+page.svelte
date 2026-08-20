<script lang="ts">
	import { onMount } from 'svelte';
	import Button from '../../../components/Button.svelte';
	import EmptyState from '../../../components/EmptyState.svelte';
	import Field from '../../../components/Field.svelte';
	import AlegeScule from '../../../components/AlegeScule.svelte';
	import {
		createPart,
		createPartCategory,
		listPartCategories,
		listPartTools,
		listParts,
		listToolTypeOptions,
		setPartTools,
		partCategoryUsage,
		partCodeExists,
		removePart,
		removePartCategory,
		updatePart,
		updatePartCategory,
		type PartInput,
		type PartRow,
		type TipSculaOptiune
	} from '$lib/productie';
	import type { PartCategory } from '$lib/types';

	// Culorile vin din paleta validata (vezi src/lib/paleta.ts). Se stocheaza
	// numarul slotului, nu un cod hexazecimal: fiecare slot are alta nuanta in
	// tema deschisa fata de cea intunecata.
	import { culoare, NUME_SLOT, slotLiber, SLOTURI } from '$lib/paleta';

	let categorii = $state<PartCategory[]>([]);
	let utilizariCat = $state<Record<number, number>>({});
	let piese = $state<PartRow[]>([]);
	let incarc = $state(true);
	let eroare = $state('');
	let mesaj = $state('');

	// categorii
	let catNume = $state('');
	let catCuloare = $state<string>('1');
	let catAdaug = $state(false);
	let catEditId = $state<number | null>(null);
	let catEditNume = $state('');
	let catConfirm = $state<number | null>(null);

	// piese — formular unic pentru adaugare si editare
	let formDeschis = $state(false);
	let editId = $state<number | null>(null);
	let pCategorie = $state<number>(0);
	let pCod = $state('');
	let pNume = $state('');
	let pMaterial = $state('');
	let pClient = $state('');
	let pCiclu = $state<number | null>(null);
	let pUnitate = $state('buc');
	let pObs = $state('');
	/** id-urile tipurilor de scula cerute de piesa */
	let pScule = $state<number[]>([]);
	let tipuriScule = $state<TipSculaOptiune[]>([]);
	let pErori = $state<Record<string, string>>({});
	let pSalvez = $state(false);
	let pConfirm = $state<number | null>(null);

	const filtruCat = $state<{ id: number | null }>({ id: null });
	const pieseAfisate = $derived(
		filtruCat.id === null ? piese : piese.filter((p) => p.category_id === filtruCat.id)
	);

	async function incarca() {
		try {
			const [cats, prts, tipuri] = await Promise.all([
				listPartCategories(),
				listParts(),
				listToolTypeOptions()
			]);
			categorii = cats;
			piese = prts;
			tipuriScule = tipuri;
			const perechi = await Promise.all(
				cats.map(async (c) => [c.id, await partCategoryUsage(c.id)] as const)
			);
			utilizariCat = Object.fromEntries(perechi);
			if (!pCategorie && cats.length > 0) pCategorie = cats[0].id;
			// urmatoarea categorie porneste cu o culoare inca nefolosita
			catCuloare = slotLiber(cats.map((c) => c.color));
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			incarc = false;
		}
	}

	onMount(incarca);

	function anunta(t: string) {
		mesaj = t;
		setTimeout(() => (mesaj = ''), 3000);
	}

	// --- categorii ---

	async function adaugaCategorie(e: Event) {
		e.preventDefault();
		if (!catNume.trim()) return;
		catAdaug = true;
		try {
			await createPartCategory(catNume, catCuloare);
			anunta(`Categoria „${catNume.trim()}" a fost adăugată.`);
			catNume = '';
			await incarca();
		} catch (err) {
			eroare =
				err instanceof Error && /UNIQUE/i.test(err.message)
					? 'Există deja o categorie cu acest nume.'
					: err instanceof Error
						? err.message
						: String(err);
		} finally {
			catAdaug = false;
		}
	}

	async function salveazaCategorie(c: PartCategory) {
		if (!catEditNume.trim() || catEditNume.trim() === c.name) {
			catEditId = null;
			return;
		}
		try {
			await updatePartCategory(c.id, { name: catEditNume, color: c.color });
			catEditId = null;
			await incarca();
		} catch (err) {
			eroare = err instanceof Error ? err.message : String(err);
		}
	}

	async function schimbaCuloare(c: PartCategory, culoare: string) {
		await updatePartCategory(c.id, { name: c.name, color: culoare });
		await incarca();
	}

	async function stergeCategorie(c: PartCategory) {
		try {
			const r = await removePartCategory(c.id);
			anunta(
				r === 'sters'
					? `„${c.name}" a fost ștearsă.`
					: `„${c.name}" a fost arhivată — are piese în ea, iar ștergerea ar strica rapoartele.`
			);
			catConfirm = null;
			await incarca();
		} catch (err) {
			eroare = err instanceof Error ? err.message : String(err);
		}
	}

	// --- piese ---

	function deschideNou() {
		editId = null;
		pCod = '';
		pNume = '';
		pMaterial = '';
		pClient = '';
		pCiclu = null;
		pUnitate = 'buc';
		pObs = '';
		pScule = [];
		pErori = {};
		if (categorii.length > 0) pCategorie = filtruCat.id ?? categorii[0].id;
		formDeschis = true;
	}

	async function deschideEditare(p: PartRow) {
		editId = p.id;
		pCategorie = p.category_id;
		pCod = p.code;
		pNume = p.name;
		pMaterial = p.material ?? '';
		pClient = p.client ?? '';
		pCiclu = p.cycle_time_min;
		pUnitate = p.unit;
		pObs = p.notes ?? '';
		pScule = [];
		pErori = {};
		formDeschis = true;
		// reteta se citeste dupa deschiderea formularului: apare cu o clipa
		// intarziere, dar formularul nu sta blocat asteptand baza
		pScule = (await listPartTools(p.id)).map((t) => t.item_type_id);
	}

	async function salveazaPiesa(e: Event) {
		e.preventDefault();
		const err: Record<string, string> = {};
		if (!pCod.trim()) err.cod = 'Codul e obligatoriu.';
		if (!pNume.trim()) err.nume = 'Denumirea e obligatorie.';
		if (!pCategorie) err.categorie = 'Alege o categorie.';
		pErori = err;
		if (Object.keys(err).length > 0) return;

		pSalvez = true;
		try {
			if (await partCodeExists(pCod, editId ?? undefined)) {
				pErori = { ...pErori, cod: 'Mai există o piesă cu acest cod.' };
				return;
			}
			const input: PartInput = {
				category_id: pCategorie,
				code: pCod,
				name: pNume,
				material: pMaterial || null,
				client: pClient || null,
				cycle_time_min: pCiclu,
				unit: pUnitate || 'buc',
				notes: pObs || null
			};
			if (editId) {
				await updatePart(editId, input);
				await setPartTools(editId, pScule);
				anunta('Piesă modificată.');
			} else {
				const idNou = await createPart(input);
				await setPartTools(idNou, pScule);
				anunta(`Piesa „${pCod.trim()}" a fost adăugată.`);
			}
			formDeschis = false;
			await incarca();
		} catch (err2) {
			eroare = err2 instanceof Error ? err2.message : String(err2);
		} finally {
			pSalvez = false;
		}
	}

	async function stergePiesa(p: PartRow) {
		try {
			const r = await removePart(p.id);
			anunta(
				r === 'sters'
					? `„${p.code}" a fost ștearsă.`
					: `„${p.code}" a fost arhivată — are producție înregistrată, deci rămâne în istoric.`
			);
			pConfirm = null;
			await incarca();
		} catch (err) {
			eroare = err instanceof Error ? err.message : String(err);
		}
	}
</script>

<nav class="drum" aria-label="Navigare">
	<a href="/productie">Producție</a>
	<span aria-hidden="true">/</span>
	<span>Administrare</span>
</nav>

<h1>Categorii și piese</h1>
<p class="sub">
	Ce produci în atelier. Tot ce definești aici apare în lista de la notarea producției.
</p>

{#if mesaj}<p class="alerta buna" role="status">{mesaj}</p>{/if}
{#if eroare}
	<p class="alerta rea" role="alert">
		{eroare}
		<button class="inchide" onclick={() => (eroare = '')} aria-label="Închide">✕</button>
	</p>
{/if}

{#if incarc}
	<p class="stare">Se încarcă…</p>
{:else}
	<section class="panou">
		<h2>Categorii de produs</h2>

		{#if categorii.length === 0}
			<p class="gol">
				Nicio categorie încă. Grupează piesele cum îți e ție ușor să le cauți — după client
				(„Beta SRL"), după familie („Flanșe", „Axe") sau după mașina pe care se fac.
			</p>
		{:else}
			<div class="tabel-wrap">
				<table>
					<thead>
						<tr>
							<th class="c-cul"><span class="sr">Culoare</span></th>
							<th>Nume</th>
							<th class="c-nr">Piese</th>
							<th class="c-act"><span class="sr">Acțiuni</span></th>
						</tr>
					</thead>
					<tbody>
						{#each categorii as c (c.id)}
							<tr>
								<td class="c-cul">
									<div class="culori" role="group" aria-label="Culoare pentru {c.name}">
										{#each SLOTURI as s (s)}
											<button
												class="bulina"
												class:aleasa={c.color === s}
												style:background={culoare(s)}
												onclick={() => schimbaCuloare(c, s)}
												aria-label={NUME_SLOT[s]}
												aria-pressed={c.color === s}
											></button>
										{/each}
									</div>
								</td>
								<td>
									{#if catEditId === c.id}
										<!-- svelte-ignore a11y_autofocus -->
										<input
											class="edit"
											bind:value={catEditNume}
											autofocus
											onblur={() => salveazaCategorie(c)}
											onkeydown={(e) => {
												if (e.key === 'Enter') salveazaCategorie(c);
												if (e.key === 'Escape') catEditId = null;
											}}
											aria-label="Nume categorie"
										/>
									{:else}
										<button
											class="nume-btn"
											onclick={() => {
												catEditId = c.id;
												catEditNume = c.name;
											}}
											title="Click pentru redenumire"
										>
											{c.name}
										</button>
									{/if}
								</td>
								<td class="c-nr num">{utilizariCat[c.id] ?? 0}</td>
								<td class="c-act">
									{#if catConfirm === c.id}
										<span class="confirma">
											{utilizariCat[c.id] > 0 ? 'Se arhivează. Sigur?' : 'Sigur?'}
											<Button size="sm" variant="danger" onclick={() => stergeCategorie(c)}>Da</Button>
											<Button size="sm" variant="ghost" onclick={() => (catConfirm = null)}>Nu</Button>
										</span>
									{:else}
										<Button size="sm" variant="ghost" onclick={() => (catConfirm = c.id)}>✕</Button>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}

		<form class="adauga" onsubmit={adaugaCategorie}>
			<input
				bind:value={catNume}
				placeholder="Nume categorie nouă"
				aria-label="Nume categorie nouă"
				disabled={catAdaug}
			/>
			<div class="culori alege" role="group" aria-label="Culoare">
				{#each SLOTURI as s (s)}
					<button
						type="button"
						class="bulina"
						class:aleasa={catCuloare === s}
						style:background={culoare(s)}
						onclick={() => (catCuloare = s)}
						aria-label={NUME_SLOT[s]}
						aria-pressed={catCuloare === s}
					></button>
				{/each}
			</div>
			<Button type="submit" variant="primary" loading={catAdaug} disabled={!catNume.trim()}>
				Adaugă categorie
			</Button>
		</form>
	</section>

	<section class="panou">
		<div class="cap-panou">
			<h2>Piese</h2>
			<div class="dreapta">
				{#if categorii.length > 0}
					<div class="filtre" role="tablist" aria-label="Filtrează după categorie">
						<button
							role="tab"
							aria-selected={filtruCat.id === null}
							class:activ={filtruCat.id === null}
							onclick={() => (filtruCat.id = null)}>Toate</button
						>
						{#each categorii as c (c.id)}
							<button
								role="tab"
								aria-selected={filtruCat.id === c.id}
								class:activ={filtruCat.id === c.id}
								onclick={() => (filtruCat.id = c.id)}>{c.name}</button
							>
						{/each}
					</div>
				{/if}
				<Button variant="primary" onclick={deschideNou} disabled={categorii.length === 0}>
					Adaugă piesă
				</Button>
			</div>
		</div>

		{#if categorii.length === 0}
			<p class="gol">Întâi adaugă o categorie — orice piesă trebuie să stea într-una.</p>
		{:else if formDeschis}
			<!-- Formular deschis in pagina, nu in fereastra modala: se completeaza
			     de la tastatura si nu acopera lista de deasupra. -->
			<form class="form-piesa" onsubmit={salveazaPiesa}>
				<div class="grila">
					<div class="camp">
						<label for="p-cat">Categorie <span class="req">*</span></label>
						<select id="p-cat" bind:value={pCategorie} disabled={pSalvez}>
							{#each categorii as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
						</select>
						{#if pErori.categorie}<p class="err">{pErori.categorie}</p>{/if}
					</div>
					<Field
						label="Cod piesă"
						bind:value={pCod}
						required
						autofocus
						placeholder="ex. FL-100"
						error={pErori.cod}
						disabled={pSalvez}
					/>
					<Field
						label="Denumire"
						bind:value={pNume}
						required
						wide
						placeholder="ex. Flanșă 100 mm, 4 găuri"
						error={pErori.nume}
						disabled={pSalvez}
					/>
					<Field label="Material" bind:value={pMaterial} placeholder="ex. S235, AlMg3" disabled={pSalvez} />
					<Field label="Client" bind:value={pClient} disabled={pSalvez} />
					<Field
						label="Timp de ciclu"
						type="number"
						bind:value={pCiclu}
						suffix="min"
						min={0}
						step={0.5}
						hint="Opțional. Folosit mai târziu la rapoarte."
						disabled={pSalvez}
					/>
					<Field label="Unitate" bind:value={pUnitate} placeholder="buc" disabled={pSalvez} />
					<AlegeScule bind:value={pScule} optiuni={tipuriScule} disabled={pSalvez} />
					<Field label="Observații" type="textarea" bind:value={pObs} wide disabled={pSalvez} />
				</div>
				<div class="actiuni">
					<Button type="submit" variant="primary" loading={pSalvez}>
						{editId ? 'Salvează' : 'Adaugă piesa'}
					</Button>
					<Button onclick={() => (formDeschis = false)} disabled={pSalvez}>Renunță</Button>
				</div>
			</form>
		{/if}

		{#if categorii.length > 0}
			{#if pieseAfisate.length === 0}
				<EmptyState
					title={filtruCat.id === null ? 'Nicio piesă definită' : 'Nicio piesă în această categorie'}
					description="Piesele definite aici sunt cele pe care le alegi când notezi producția zilei."
				>
					{#snippet action()}
						<Button variant="primary" onclick={deschideNou}>Adaugă prima piesă</Button>
					{/snippet}
				</EmptyState>
			{:else}
				<div class="tabel-wrap">
					<table>
						<thead>
							<tr>
								<th class="c-cod">Cod</th>
								<th>Denumire</th>
								<th>Categorie</th>
								<th>Material</th>
								<th>Client</th>
								<th class="c-nr">Scule</th>
								<th class="c-nr">Produse</th>
								<th class="c-act"><span class="sr">Acțiuni</span></th>
							</tr>
						</thead>
						<tbody>
							{#each pieseAfisate as p (p.id)}
								<tr>
									<td class="mono">{p.code}</td>
									<td>{p.name}</td>
									<td>
										<span class="pastila" style:--pc={culoare(p.category_color)}>
											{p.category_name}
										</span>
									</td>
									<td class="moale">{p.material || '—'}</td>
									<td class="moale">{p.client || '—'}</td>
									<td class="c-nr num">
										{#if p.scule_necesare > 0}
											<span class="nr-scule" title="Se completează singure la notarea producției">
												{p.scule_necesare}
											</span>
										{:else}—{/if}
									</td>
									<td class="c-nr num">{p.total_produs || '—'}</td>
									<td class="c-act">
										{#if pConfirm === p.id}
											<span class="confirma">
												{p.total_produs > 0 ? 'Se arhivează. Sigur?' : 'Sigur?'}
												<Button size="sm" variant="danger" onclick={() => stergePiesa(p)}>Da</Button>
												<Button size="sm" variant="ghost" onclick={() => (pConfirm = null)}>Nu</Button>
											</span>
										{:else}
											<span class="act">
												<Button size="sm" onclick={() => deschideEditare(p)}>Editează</Button>
												<Button size="sm" variant="ghost" onclick={() => (pConfirm = p.id)}>✕</Button>
											</span>
										{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		{/if}
	</section>
{/if}

<style>
	.drum {
		display: flex;
		gap: var(--sp-2);
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		margin-bottom: var(--sp-3);
	}

	h1 {
		margin-bottom: var(--sp-1);
	}

	.sub {
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		margin-bottom: var(--sp-5);
		max-width: 70ch;
	}

	.panou {
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		padding: var(--sp-4);
		margin-bottom: var(--sp-4);
	}

	h2 {
		font-size: var(--fs-xs);
		font-weight: var(--fw-semibold);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--c-text-muted);
		margin-bottom: var(--sp-3);
	}

	.cap-panou {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--sp-3);
		flex-wrap: wrap;
		margin-bottom: var(--sp-3);
	}

	.cap-panou h2 {
		margin: 0;
	}

	.dreapta {
		display: flex;
		align-items: center;
		gap: var(--sp-3);
		flex-wrap: wrap;
	}

	.filtre {
		display: flex;
		flex-wrap: wrap;
		gap: 2px;
		background: var(--c-surface-2);
		border-radius: var(--r-md);
		padding: 2px;
	}

	.filtre button {
		border: 0;
		background: transparent;
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		padding: var(--sp-1) var(--sp-3);
		border-radius: var(--r-sm);
		cursor: pointer;
		white-space: nowrap;
	}

	.filtre button:hover {
		color: var(--c-text);
	}

	.filtre button.activ {
		background: var(--c-surface);
		color: var(--c-text);
		font-weight: var(--fw-medium);
		box-shadow: var(--shadow-sm);
	}

	.tabel-wrap {
		border: 1px solid var(--c-border);
		border-radius: var(--r-md);
		overflow-x: auto;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--fs-sm);
	}

	thead th {
		background: var(--c-surface-2);
		text-align: left;
		font-weight: var(--fw-medium);
		font-size: var(--fs-xs);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--c-text-muted);
		padding: var(--sp-2) var(--sp-3);
		white-space: nowrap;
		border-bottom: 1px solid var(--c-border);
	}

	tbody td {
		padding: var(--sp-1) var(--sp-3);
		border-bottom: 1px solid var(--c-border);
		vertical-align: middle;
		height: 38px;
	}

	tbody tr:last-child td {
		border-bottom: 0;
	}

	tbody tr:hover {
		background: var(--c-surface-hover);
	}

	.mono {
		font-family: var(--font-mono);
		font-weight: var(--fw-medium);
	}

	.moale {
		color: var(--c-text-muted);
	}

	.c-cod,
	.c-nr,
	.c-act,
	.c-cul {
		width: 1%;
		white-space: nowrap;
	}

	.c-nr {
		text-align: right;
	}

	.c-act {
		text-align: right;
	}

	.pastila {
		display: inline-flex;
		align-items: center;
		gap: var(--sp-2);
		font-size: var(--fs-xs);
	}

	.pastila::before {
		content: '';
		width: 8px;
		height: 8px;
		border-radius: var(--r-full);
		background: var(--pc);
		flex: none;
	}

	.culori {
		display: flex;
		gap: 3px;
	}

	.bulina {
		width: 14px;
		height: 14px;
		border-radius: var(--r-full);
		border: 2px solid transparent;
		cursor: pointer;
		padding: 0;
		opacity: 0.35;
		transition:
			opacity var(--t-fast),
			transform var(--t-fast);
	}

	.bulina:hover {
		opacity: 0.8;
		transform: scale(1.15);
	}

	.bulina.aleasa {
		opacity: 1;
		border-color: var(--c-text);
	}

	.nume-btn {
		border: 0;
		background: transparent;
		color: var(--c-text);
		font: inherit;
		padding: var(--sp-1) var(--sp-2);
		margin-left: calc(-1 * var(--sp-2));
		border-radius: var(--r-sm);
		cursor: text;
		text-align: left;
	}

	.nume-btn:hover {
		background: var(--c-surface-2);
	}

	.edit,
	.adauga input {
		height: 30px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
	}

	.edit {
		width: 100%;
	}

	.edit:focus,
	.adauga input:focus,
	select:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.adauga {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--sp-3);
		margin-top: var(--sp-3);
	}

	.adauga input {
		flex: 1 1 200px;
		min-width: 160px;
	}

	.nr-scule {
		display: inline-block;
		min-width: 20px;
		padding: 1px 6px;
		border-radius: var(--r-sm);
		background: var(--c-accent-soft);
		color: var(--c-accent);
		font-weight: var(--fw-semibold);
		font-size: var(--fs-xs);
	}

	.form-piesa {
		border: 1px solid var(--c-accent);
		border-radius: var(--r-md);
		padding: var(--sp-4);
		margin-bottom: var(--sp-4);
		background: var(--c-bg);
	}

	.grila {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
		gap: var(--sp-4);
	}

	.camp {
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

	.err {
		font-size: var(--fs-xs);
		color: var(--c-danger);
		font-weight: var(--fw-medium);
		margin: 0;
	}

	.actiuni {
		display: flex;
		gap: var(--sp-3);
		margin-top: var(--sp-4);
	}

	.act,
	.confirma {
		display: inline-flex;
		align-items: center;
		gap: var(--sp-2);
	}

	.confirma {
		font-size: var(--fs-xs);
		color: var(--c-danger);
		font-weight: var(--fw-medium);
	}

	.gol {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		max-width: 70ch;
	}

	.alerta {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		padding: var(--sp-2) var(--sp-3);
		border-radius: var(--r-md);
		font-size: var(--fs-sm);
		margin-bottom: var(--sp-4);
	}

	.buna {
		background: var(--c-success-soft);
		border: 1px solid var(--c-success);
	}

	.rea {
		background: var(--c-danger-soft);
		border: 1px solid var(--c-danger);
	}

	.inchide {
		margin-left: auto;
		border: 0;
		background: transparent;
		color: inherit;
		cursor: pointer;
		padding: 0 var(--sp-1);
	}

	.stare {
		color: var(--c-text-muted);
	}

	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
