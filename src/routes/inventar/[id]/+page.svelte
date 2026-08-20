<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import Button from '../../../components/Button.svelte';
	import EmptyState from '../../../components/EmptyState.svelte';
	import StatusBadge from '../../../components/StatusBadge.svelte';
	import WearBar from '../../../components/WearBar.svelte';
	import { fieldsFor, formatAttr } from '$lib/attributes';
	import {
		addStockMove,
		addUnits,
		archiveItemType,
		deleteUnit,
		getItemTypeRow,
		listUnits,
		markReground,
		setUnitStatus,
		unitHasHistory,
		type ItemTypeRow
	} from '$lib/inventar';
	import { addUsage, deleteUsage, listUsage, type UsageRow } from '$lib/productie';
	import { reevalueaza } from '$lib/alerte';
	import { urlPoza } from '$lib/imagini';
	import { parseAttributes, UNIT_STATUS_LABEL, type ItemUnit, type UnitStatus } from '$lib/types';

	let articol = $state<ItemTypeRow | null>(null);
	let bucati = $state<ItemUnit[]>([]);
	let incarc = $state(true);
	let eroare = $state('');
	let mesaj = $state('');

	let deAdaugat = $state<number | null>(1);
	let adaug = $state(false);

	let stocDelta = $state<number | null>(null);
	let stocMotiv = $state<'intrare' | 'consum' | 'corectie' | 'inventar'>('intrare');
	let salvezStoc = $state(false);

	/** id-ul bucatii pentru care asteptam confirmarea stergerii */
	let confirmStergere = $state<number | null>(null);

	/** bucata al carei jurnal de utilizare e desfasurat (cel mult unul odata) */
	let unitDeschis = $state<number | null>(null);
	let istoric = $state<UsageRow[]>([]);
	let cantitateNoua = $state<number | null>(null);
	let notaNoua = $state('');
	let salvezUtilizare = $state(false);

	/** adresa pozei, refacuta cand articolul se reincarca */
	let urlImagine = $state('');

	const id = $derived(Number($page.params.id));
	const atribute = $derived(articol ? parseAttributes(articol.attributes_json) : {});
	const campuri = $derived(articol ? fieldsFor(articol.category_id) : []);
	const campuriCuValoare = $derived(
		campuri.filter((f) => {
			const v = atribute[f.key];
			return v !== undefined && v !== null && v !== '';
		})
	);
	const eBulk = $derived(articol?.tracking_mode === 'bulk');

	const STARI: UnitStatus[] = ['nou', 'in_uz', 'uzat', 'la_reascutit', 'in_reparatie', 'casat'];

	async function incarca() {
		try {
			articol = await getItemTypeRow(id);
			if (!articol) {
				eroare = 'Articolul nu există sau a fost arhivat.';
				return;
			}
			bucati = articol.tracking_mode === 'bulk' ? [] : await listUnits(id);
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			incarc = false;
		}
	}

	onMount(incarca);

	$effect(() => {
		const nume = articol?.image;
		if (!nume) {
			urlImagine = '';
			return;
		}
		urlPoza(nume)
			.then((u) => (urlImagine = u))
			.catch(() => (urlImagine = ''));
	});

	function anunta(text: string) {
		mesaj = text;
		setTimeout(() => (mesaj = ''), 3500);
	}

	async function adaugaBucati() {
		if (!articol || (deAdaugat ?? 0) < 1) return;
		adaug = true;
		try {
			await addUnits(articol.id, deAdaugat ?? 1, {
				code: articol.code,
				meterLimit: articol.default_life
			});
			anunta(`${deAdaugat} ${(deAdaugat ?? 1) === 1 ? 'bucată adăugată' : 'bucăți adăugate'}.`);
			deAdaugat = 1;
			await incarca();
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			adaug = false;
		}
	}

	async function schimbaStare(u: ItemUnit, stare: UnitStatus) {
		await setUnitStatus(u.id, stare);
		await incarca();
		// o sculă trimisă la reascuțit sau casată iese din regula de uzură
		await reevalueaza();
	}

	async function reascutit(u: ItemUnit) {
		await markReground(u.id);
		anunta(`${u.label}: contorul a repornit de la zero.`);
		await incarca();
		await reevalueaza();
	}

	async function stergeBucata(u: ItemUnit) {
		if (await unitHasHistory(u.id)) {
			eroare = `„${u.label}" are istoric de utilizare și nu poate fi ștearsă. Marcheaz-o „Casat" ca să iasă din circulație, dar să rămână în istoric.`;
			confirmStergere = null;
			return;
		}
		await deleteUnit(u.id);
		confirmStergere = null;
		anunta(`${u.label} a fost ștearsă.`);
		await incarca();
	}

	async function miscareStoc(e: Event) {
		e.preventDefault();
		if (!articol || !stocDelta) return;
		salvezStoc = true;
		try {
			// "consum" se scrie ca valoare negativa; utilizatorul introduce
			// mereu un numar pozitiv, semnul il punem noi dupa motiv.
			const semn = stocMotiv === 'consum' ? -1 : 1;
			await addStockMove(articol.id, semn * Math.abs(stocDelta), stocMotiv);
			anunta('Stoc actualizat.');
			stocDelta = null;
			await incarca();
			// stocul tocmai s-a schimbat: poate a disparut motivul unei alerte
			await reevalueaza();
		} catch (err) {
			eroare = err instanceof Error ? err.message : String(err);
		} finally {
			salvezStoc = false;
		}
	}

	async function arhiveaza() {
		if (!articol) return;
		await archiveItemType(articol.id);
		goto('/inventar');
	}

	// --- jurnal de utilizare ---

	const unitateContor = $derived(articol?.meter_kind === 'hours' ? 'ore' : 'piese');

	async function comutaJurnal(u: ItemUnit) {
		if (unitDeschis === u.id) {
			unitDeschis = null;
			return;
		}
		unitDeschis = u.id;
		cantitateNoua = null;
		notaNoua = '';
		istoric = await listUsage(u.id, 15);
	}

	async function adaugaUtilizare(u: ItemUnit, e: Event) {
		e.preventDefault();
		if (!cantitateNoua || cantitateNoua <= 0) return;
		salvezUtilizare = true;
		try {
			await addUsage(u.id, cantitateNoua, notaNoua || null);
			anunta(`${u.label}: +${cantitateNoua} ${unitateContor}.`);
			cantitateNoua = null;
			notaNoua = '';
			istoric = await listUsage(u.id, 15);
			await incarca();
		} catch (err) {
			eroare = err instanceof Error ? err.message : String(err);
		} finally {
			salvezUtilizare = false;
		}
	}

	async function stergeUtilizare(r: UsageRow, u: ItemUnit) {
		await deleteUsage(r.id);
		istoric = await listUsage(u.id, 15);
		await incarca();
	}
</script>

<nav class="drum" aria-label="Navigare">
	<a href="/inventar">Inventar</a>
	<span aria-hidden="true">/</span>
	<span>{articol?.code ?? '…'}</span>
</nav>

{#if incarc}
	<p class="stare">Se încarcă…</p>
{:else if !articol}
	<div class="alerta rea" role="alert">{eroare || 'Articolul nu a fost găsit.'}</div>
	<Button href="/inventar">Înapoi la inventar</Button>
{:else}
	<header class="cap">
		<div class="titlu">
			<h1>{articol.code}</h1>
			<p class="nume">{articol.name}</p>
			<p class="meta">
				<span class="eticheta">{articol.category_name}</span>
				{#if articol.manufacturer}<span>{articol.manufacturer}</span>{/if}
				{#if articol.mpn}<span class="mono">{articol.mpn}</span>{/if}
			</p>
		</div>
		<div class="actiuni-cap">
			<Button href="/inventar/{articol.id}/editare">Editează</Button>
			<Button variant="danger" onclick={arhiveaza} title="Iese din listă, istoricul rămâne">
				Arhivează
			</Button>
		</div>
	</header>

	{#if mesaj}
		<p class="alerta buna" role="status">{mesaj}</p>
	{/if}
	{#if eroare}
		<p class="alerta rea" role="alert">
			{eroare}
			<button class="inchide" onclick={() => (eroare = '')} aria-label="Închide">✕</button>
		</p>
	{/if}

	<div class="coloane">
		{#if articol.image && urlImagine}
			<section class="panou panou-poza">
				<img src={urlImagine} alt="Poza pentru {articol.name}" />
			</section>
		{/if}

		<section class="panou">
			<h2>Caracteristici</h2>
			{#if campuriCuValoare.length === 0}
				<p class="gol">
					Nu ai completat nicio caracteristică.
					<a href="/inventar/{articol.id}/editare">Completează-le acum</a> — după ele poți căuta.
				</p>
			{:else}
				<dl>
					{#each campuriCuValoare as f (f.key)}
						<div>
							<dt>{f.label}</dt>
							<dd class:num={f.type === 'number'}>{formatAttr(f, atribute[f.key])}</dd>
						</div>
					{/each}
				</dl>
			{/if}

			{#if articol.supplier || articol.notes}
				<div class="extra">
					{#if articol.supplier}<p><span class="et">Furnizor:</span> {articol.supplier}</p>{/if}
					{#if articol.notes}<p class="obs">{articol.notes}</p>{/if}
				</div>
			{/if}
		</section>

		{#if eBulk}
			<section class="panou">
				<h2>Stoc</h2>
				<p class="stoc-mare">
					<span class="num" class:sub-prag={articol.min_qty !== null && articol.qty_on_hand <= articol.min_qty}>
						{articol.qty_on_hand}
					</span>
					<span class="um">{articol.unit}</span>
				</p>
				{#if articol.min_qty !== null}
					<p class="prag">
						Prag minim: <span class="num">{articol.min_qty}</span> {articol.unit}
						{#if articol.qty_on_hand <= articol.min_qty}
							<strong class="sub-prag">— sub prag</strong>
						{/if}
					</p>
				{:else}
					<p class="prag">Fără prag minim — nu primești alertă de stoc.</p>
				{/if}

				<form class="stoc-form" onsubmit={miscareStoc}>
					<label for="motiv" class="mic">Înregistrează o mișcare</label>
					<div class="rand">
						<select id="motiv" bind:value={stocMotiv} disabled={salvezStoc}>
							<option value="intrare">Intrare</option>
							<option value="consum">Consum</option>
							<option value="corectie">Corecție</option>
							<option value="inventar">Inventar</option>
						</select>
						<input
							type="number"
							bind:value={stocDelta}
							placeholder="cantitate"
							min="0"
							step="0.1"
							disabled={salvezStoc}
							aria-label="Cantitate"
						/>
						<Button type="submit" variant="primary" loading={salvezStoc} disabled={!stocDelta}>
							Salvează
						</Button>
					</div>
				</form>
			</section>
		{/if}
	</div>

	{#if !eBulk}
		<section class="panou bucati-panou">
			<div class="cap-panou">
				<h2>
					Bucăți fizice
					{#if bucati.length > 0}<span class="numar">{bucati.length}</span>{/if}
				</h2>
				<form
					class="adauga"
					onsubmit={(e) => {
						e.preventDefault();
						adaugaBucati();
					}}
				>
					<input
						type="number"
						bind:value={deAdaugat}
						min="1"
						step="1"
						aria-label="Câte bucăți adaugi"
						disabled={adaug}
					/>
					<Button type="submit" loading={adaug}>Adaugă bucăți</Button>
				</form>
			</div>

			{#if bucati.length === 0}
				<EmptyState
					title="Nicio bucată înregistrată"
					description="Tipul există în catalog, dar n-ai spus câte bucăți ai. Fără bucăți nu se poate urmări uzura — fiecare are contorul ei."
				/>
			{:else}
				<div class="tabel-wrap">
					<table>
						<thead>
							<tr>
								<th>Etichetă</th>
								<th>Stare</th>
								<th>Locație</th>
								{#if articol.meter_kind}<th class="c-uzura">Uzură</th>{/if}
								<th class="c-reasc">Reascuțiri</th>
								<th class="c-act"><span class="sr">Acțiuni</span></th>
							</tr>
						</thead>
						<tbody>
							{#each bucati as u (u.id)}
								<tr class:casata={u.status === 'casat'}>
									<td class="mono">{u.label}</td>
									<td>
										<select
											class="stare-select"
											value={u.status}
											onchange={(e) => schimbaStare(u, e.currentTarget.value as UnitStatus)}
											aria-label="Starea pentru {u.label}"
										>
											{#each STARI as s (s)}
												<option value={s}>{UNIT_STATUS_LABEL[s]}</option>
											{/each}
										</select>
									</td>
									<td class="loc">{u.location || '—'}</td>
									{#if articol.meter_kind}
										<td class="c-uzura">
											<WearBar value={u.meter_value} limit={u.meter_limit} kind={articol.meter_kind} compact />
										</td>
									{/if}
									<td class="c-reasc num">{u.regrind_count || '—'}</td>
									<td class="c-act">
										{#if confirmStergere === u.id}
											<span class="confirma">
												Sigur?
												<Button size="sm" variant="danger" onclick={() => stergeBucata(u)}>Șterge</Button>
												<Button size="sm" variant="ghost" onclick={() => (confirmStergere = null)}>Nu</Button>
											</span>
										{:else}
											<span class="act">
												{#if articol.meter_kind}
													<Button
														size="sm"
														variant={unitDeschis === u.id ? 'primary' : 'secondary'}
														onclick={() => comutaJurnal(u)}
														title="Înregistrează {unitateContor} lucrate"
													>
														{unitDeschis === u.id ? 'Închide' : 'Utilizare'}
													</Button>
												{/if}
												{#if u.status === 'uzat' || u.status === 'la_reascutit'}
													<Button
														size="sm"
														onclick={() => reascutit(u)}
														title="Contorul repornește de la zero"
													>
														Reascuțită
													</Button>
												{/if}
												<Button
													size="sm"
													variant="ghost"
													onclick={() => (confirmStergere = u.id)}
													title="Șterge bucata"
												>
													✕
												</Button>
											</span>
										{/if}
									</td>
								</tr>

								{#if unitDeschis === u.id && articol.meter_kind}
									<tr class="jurnal">
										<td colspan="6">
											<div class="jurnal-continut">
												<form onsubmit={(e) => adaugaUtilizare(u, e)} class="adauga-utilizare">
													<div class="camp">
														<label for="ut-{u.id}">
															{articol.meter_kind === 'hours' ? 'Ore lucrate' : 'Piese prelucrate'}
														</label>
														<!-- svelte-ignore a11y_autofocus -->
														<input
															id="ut-{u.id}"
															type="number"
															bind:value={cantitateNoua}
															min="0"
															step={articol.meter_kind === 'hours' ? 0.5 : 1}
															autofocus
															placeholder="0"
															disabled={salvezUtilizare}
														/>
													</div>
													<div class="camp lat">
														<label for="nota-{u.id}">Observație</label>
														<input
															id="nota-{u.id}"
															bind:value={notaNoua}
															placeholder="opțional — ex. comandă, material"
															disabled={salvezUtilizare}
														/>
													</div>
													<Button
														type="submit"
														variant="primary"
														loading={salvezUtilizare}
														disabled={!cantitateNoua}
													>
														Adaugă
													</Button>
												</form>

												{#if istoric.length === 0}
													<p class="fara-istoric">
														Nimic înregistrat încă pentru {u.label}.
													</p>
												{:else}
													<ul class="istoric">
														{#each istoric as h (h.id)}
															<li>
																<span class="h-cant num">+{h.amount}</span>
																<span class="h-um">{unitateContor}</span>
																<span class="h-data">{h.at.slice(0, 16)}</span>
																{#if h.source === 'productie'}
																	<span class="h-sursa" title="Generat automat din jurnalul de producție">
																		din producție{#if h.job_ref} · {h.job_ref}{/if}
																	</span>
																{:else if h.note}
																	<span class="h-nota">{h.note}</span>
																{/if}
																{#if h.source === 'manual'}
																	<button
																		class="h-sterge"
																		onclick={() => stergeUtilizare(h, u)}
																		title="Șterge înregistrarea"
																		aria-label="Șterge înregistrarea de {h.amount} {unitateContor}"
																	>
																		✕
																	</button>
																{:else}
																	<span
																		class="h-blocat"
																		title="Se șterge din ecranul de producție, ca să dispară și înregistrarea de acolo"
																	>
																		🔒
																	</span>
																{/if}
															</li>
														{/each}
													</ul>
												{/if}
											</div>
										</td>
									</tr>
								{/if}
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>
	{/if}
{/if}

<style>
	.drum {
		display: flex;
		gap: var(--sp-2);
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		margin-bottom: var(--sp-3);
	}

	.cap {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--sp-4);
		margin-bottom: var(--sp-4);
	}

	h1 {
		font-family: var(--font-mono);
		margin-bottom: var(--sp-1);
	}

	.nume {
		font-size: var(--fs-lg);
	}

	.meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--sp-3);
		margin-top: var(--sp-2);
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
	}

	.eticheta {
		background: var(--c-surface-2);
		border-radius: var(--r-full);
		padding: 1px var(--sp-2);
		font-size: var(--fs-xs);
	}

	.mono {
		font-family: var(--font-mono);
	}

	.actiuni-cap {
		display: flex;
		gap: var(--sp-2);
		flex: none;
	}

	.coloane {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
		gap: var(--sp-4);
		margin-bottom: var(--sp-4);
	}

	.panou {
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		padding: var(--sp-4);
	}

	/* poza umple panoul, fara chenar in chenar */
	.panou-poza {
		padding: 0;
		overflow: hidden;
		display: grid;
		place-items: center;
		background: var(--c-surface-2);
		max-height: 320px;
	}

	.panou-poza img {
		width: 100%;
		height: 100%;
		max-height: 320px;
		object-fit: contain;
	}

	h2 {
		font-size: var(--fs-xs);
		font-weight: var(--fw-semibold);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--c-text-muted);
		margin-bottom: var(--sp-3);
	}

	dl {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
		gap: var(--sp-3);
		margin: 0;
	}

	dt {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
	}

	dd {
		margin: 2px 0 0;
		font-size: var(--fs-md);
	}

	.gol {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
	}

	.extra {
		margin-top: var(--sp-4);
		padding-top: var(--sp-3);
		border-top: 1px solid var(--c-border);
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		display: flex;
		flex-direction: column;
		gap: var(--sp-2);
	}

	.et {
		color: var(--c-text-faint);
	}

	.obs {
		white-space: pre-wrap;
		max-width: 70ch;
	}

	.stoc-mare {
		display: flex;
		align-items: baseline;
		gap: var(--sp-2);
	}

	.stoc-mare .num {
		font-size: 2rem;
		font-weight: var(--fw-semibold);
		font-family: var(--font-mono);
	}

	.um {
		color: var(--c-text-muted);
	}

	.sub-prag {
		color: var(--c-danger);
	}

	.prag {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		margin-top: var(--sp-1);
	}

	.stoc-form {
		margin-top: var(--sp-4);
		padding-top: var(--sp-3);
		border-top: 1px solid var(--c-border);
	}

	.mic {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		display: block;
		margin-bottom: var(--sp-2);
	}

	.rand {
		display: flex;
		gap: var(--sp-2);
		flex-wrap: wrap;
	}

	.cap-panou {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--sp-3);
		margin-bottom: var(--sp-3);
		flex-wrap: wrap;
	}

	.cap-panou h2 {
		margin: 0;
		display: flex;
		align-items: center;
		gap: var(--sp-2);
	}

	.numar {
		background: var(--c-surface-2);
		border-radius: var(--r-full);
		padding: 0 var(--sp-2);
		font-family: var(--font-mono);
	}

	.adauga {
		display: flex;
		gap: var(--sp-2);
	}

	.adauga input,
	.rand input,
	.rand select {
		height: 32px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
	}

	.adauga input {
		width: 68px;
		font-family: var(--font-mono);
		text-align: right;
	}

	.rand input {
		flex: 1 1 100px;
		min-width: 90px;
		font-family: var(--font-mono);
	}

	.adauga input:focus,
	.rand input:focus,
	.rand select:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.tabel-wrap {
		overflow-x: auto;
		border: 1px solid var(--c-border);
		border-radius: var(--r-md);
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
		padding: var(--sp-2) var(--sp-3);
		border-bottom: 1px solid var(--c-border);
		vertical-align: middle;
	}

	tbody tr:last-child td {
		border-bottom: 0;
	}

	tbody tr:hover {
		background: var(--c-surface-hover);
	}

	.casata {
		opacity: 0.55;
	}

	.stare-select {
		height: 26px;
		padding: 0 var(--sp-1);
		border: 1px solid var(--c-border);
		border-radius: var(--r-sm);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-sm);
		cursor: pointer;
	}

	.stare-select:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 2px var(--c-accent-soft);
	}

	.loc {
		color: var(--c-text-muted);
	}

	.c-uzura {
		width: 160px;
	}

	.c-reasc {
		width: 1%;
		text-align: right;
		white-space: nowrap;
	}

	.c-act {
		width: 1%;
		white-space: nowrap;
		text-align: right;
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

	/* --- jurnalul de utilizare, desfasurat sub randul bucatii --- */

	.jurnal td {
		background: var(--c-surface-2);
		padding: 0;
	}

	.jurnal-continut {
		padding: var(--sp-3) var(--sp-3) var(--sp-4);
		display: flex;
		flex-direction: column;
		gap: var(--sp-3);
	}

	.adauga-utilizare {
		display: flex;
		align-items: flex-end;
		gap: var(--sp-3);
		flex-wrap: wrap;
	}

	.adauga-utilizare .camp {
		display: flex;
		flex-direction: column;
		gap: var(--sp-1);
	}

	.adauga-utilizare .camp.lat {
		flex: 1 1 220px;
		min-width: 160px;
	}

	.adauga-utilizare label {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		font-weight: var(--fw-medium);
	}

	.adauga-utilizare input {
		height: 32px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
		width: 110px;
	}

	.adauga-utilizare .lat input {
		width: 100%;
	}

	.adauga-utilizare input[type='number'] {
		font-family: var(--font-mono);
		text-align: right;
	}

	.adauga-utilizare input:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.fara-istoric {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
	}

	.istoric {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
		max-height: 240px;
		overflow-y: auto;
	}

	.istoric li {
		display: flex;
		align-items: baseline;
		gap: var(--sp-2);
		padding: var(--sp-1) var(--sp-2);
		border-radius: var(--r-sm);
		font-size: var(--fs-xs);
	}

	.istoric li:hover {
		background: var(--c-surface);
	}

	.h-cant {
		font-family: var(--font-mono);
		font-weight: var(--fw-semibold);
		min-width: 3.5rem;
		text-align: right;
	}

	.h-um {
		color: var(--c-text-muted);
	}

	.h-data {
		font-family: var(--font-mono);
		color: var(--c-text-faint);
		margin-left: var(--sp-2);
	}

	.h-sursa {
		color: var(--c-accent);
	}

	.h-nota {
		color: var(--c-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.h-sterge,
	.h-blocat {
		margin-left: auto;
		flex: none;
	}

	.h-sterge {
		border: 0;
		background: transparent;
		color: var(--c-text-faint);
		cursor: pointer;
		padding: 0 var(--sp-1);
		border-radius: var(--r-sm);
	}

	.h-sterge:hover {
		color: var(--c-danger);
		background: var(--c-danger-soft);
	}

	.h-blocat {
		opacity: 0.4;
		cursor: help;
		font-size: 10px;
	}

	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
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
		color: var(--c-text);
		border: 1px solid var(--c-success);
	}

	.rea {
		background: var(--c-danger-soft);
		color: var(--c-text);
		border: 1px solid var(--c-danger);
	}

	.inchide {
		margin-left: auto;
		border: 0;
		background: transparent;
		color: inherit;
		cursor: pointer;
		font-size: var(--fs-sm);
		padding: 0 var(--sp-1);
	}

	.stare {
		color: var(--c-text-muted);
	}
</style>
