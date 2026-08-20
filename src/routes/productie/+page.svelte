<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import Button from '../../components/Button.svelte';
	import EmptyState from '../../components/EmptyState.svelte';
	import {
		addProduction,
		bucatiSugerate,
		deleteProduction,
		getZiua,
		listPartTools,
		listParts,
		listProductionForDate,
		listUnitOptiuni,
		listZileRecente,
		marcheazaZiua,
		redeschideZiua,
		updateProductionQty,
		type PartRow,
		type ProductionRow,
		type UnitOptiune,
		type ZiSumar
	} from '$lib/productie';
	import { reevalueaza } from '$lib/alerte';
	import { culoare } from '$lib/paleta';
	import { today, type ProductionDay } from '$lib/types';

	let data = $state(today());
	let piese = $state<PartRow[]>([]);
	let masini = $state<UnitOptiune[]>([]);
	let scule = $state<UnitOptiune[]>([]);
	let randuri = $state<ProductionRow[]>([]);
	let ziua = $state<ProductionDay | null>(null);
	let zileRecente = $state<ZiSumar[]>([]);
	let incarc = $state(true);
	let eroare = $state('');
	let mesaj = $state('');

	// randul in curs de introducere
	let codPiesa = $state('');
	let cantitate = $state<number | null>(null);
	let masinaId = $state<number | null>(null);
	/** bucatile de scula folosite la randul in curs de introducere */
	let sculeAlese = $state<number[]>([]);
	/** codurile din reteta pentru care nu exista nicio bucata folosibila */
	let sculeLipsa = $state<string[]>([]);
	let observatie = $state('');
	let adaug = $state(false);
	let inputPiesa = $state<HTMLInputElement | null>(null);
	let eroareRand = $state('');

	let confirmSterg = $state<number | null>(null);
	let editQtyId = $state<number | null>(null);
	let editQty = $state<number | null>(null);

	const esteAzi = $derived(data === today());
	const totalZi = $derived(randuri.reduce((s, r) => s + r.qty, 0));
	const piesaGasita = $derived(
		piese.find((p) => p.code.toLowerCase() === codPiesa.trim().toLowerCase()) ?? null
	);

	function dataRO(d: string): string {
		const [a, l, z] = d.split('-').map(Number);
		return new Date(a, l - 1, z).toLocaleDateString('ro-RO', {
			weekday: 'long',
			day: 'numeric',
			month: 'long'
		});
	}

	function muta(zile: number) {
		const [a, l, z] = data.split('-').map(Number);
		const d = new Date(a, l - 1, z + zile);
		const p = (n: number) => String(n).padStart(2, '0');
		data = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
		incarcaZi();
	}

	async function incarcaZi() {
		try {
			[randuri, ziua, zileRecente] = await Promise.all([
				listProductionForDate(data),
				getZiua(data),
				listZileRecente(14)
			]);
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		}
	}

	onMount(async () => {
		try {
			[piese, masini, scule] = await Promise.all([
				listParts(),
				listUnitOptiuni('hours'),
				listUnitOptiuni('pieces')
			]);
			await incarcaZi();
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			incarc = false;
			await tick();
			inputPiesa?.focus();
		}
	});

	// -------------------------------------------------------------------------
	//  Precompletarea sculelor din reteta piesei
	// -------------------------------------------------------------------------

	/** ultima piesa pentru care s-a aplicat reteta — ca sa n-o reaplicam la fiecare tasta */
	let retetaPentru = $state<number | null>(null);
	/**
	 * Numarul cererii in curs. Daca tastezi repede si pornesc doua citiri, doar
	 * a ultimei are voie sa scrie in formular — altfel raspunsul mai lent ar
	 * ajunge ultimul si ai ramane cu sculele piesei precedente.
	 */
	let cerereReteta = 0;

	async function aplicaReteta(partId: number | null) {
		const aMea = ++cerereReteta;
		sculeLipsa = [];
		// Piesa fara reteta nu goleste ce ai ales manual: intr-o serie lucrezi cu
		// aceleasi freze, iar stergerea alegerii la fiecare rand ar fi enervanta.
		if (partId === null) return;

		const reteta = await listPartTools(partId);
		if (aMea !== cerereReteta) return;
		if (reteta.length === 0) return;

		const sugestii = await bucatiSugerate(reteta.map((t) => t.item_type_id));
		if (aMea !== cerereReteta) return;

		sculeAlese = reteta
			.map((t) => sugestii.get(t.item_type_id)?.id)
			.filter((id): id is number => id !== undefined);
		// O scula ceruta de reteta careia nu i-a mai ramas nicio bucata buna e o
		// informatie utila, nu o eroare: o spunem, dar te lasam sa notezi productia.
		sculeLipsa = reteta.filter((t) => !sugestii.has(t.item_type_id)).map((t) => t.code);
	}

	$effect(() => {
		const id = piesaGasita?.id ?? null;
		untrack(() => {
			if (id === retetaPentru) return;
			retetaPentru = id;
			void aplicaReteta(id);
		});
	});

	function adaugaScula() {
		const liber = scule.find((s) => !sculeAlese.includes(s.id)) ?? scule[0];
		if (liber) sculeAlese = [...sculeAlese, liber.id];
	}

	function scoateScula(i: number) {
		sculeAlese = sculeAlese.filter((_, j) => j !== i);
	}

	function anunta(t: string) {
		mesaj = t;
		setTimeout(() => (mesaj = ''), 3000);
	}

	async function adaugaRand(e?: Event) {
		e?.preventDefault();
		eroareRand = '';

		if (!piesaGasita) {
			eroareRand = codPiesa.trim()
				? `Nu există nicio piesă cu codul „${codPiesa.trim()}".`
				: 'Alege o piesă.';
			return;
		}
		if (!cantitate || cantitate <= 0) {
			eroareRand = 'Pune o cantitate mai mare ca zero.';
			return;
		}

		adaug = true;
		try {
			await addProduction({
				prod_date: data,
				part_id: piesaGasita.id,
				qty: cantitate,
				machine_unit_id: masinaId,
				// duplicatele n-au sens: aceeasi bucata ar primi de doua ori aceeasi cantitate
				tool_unit_ids: [...new Set(sculeAlese)],
				note: observatie || null
			});

			// Mașina și scula rămân alese: într-o serie lucrezi pe aceeași mașină
			// cu aceeași sculă. Se golesc doar piesa și cantitatea.
			codPiesa = '';
			cantitate = null;
			observatie = '';
			await incarcaZi();
			// ziua tocmai a fost notată: promptul nu mai are motiv
			await reevalueaza();
			await tick();
			inputPiesa?.focus();
		} catch (err) {
			eroare = err instanceof Error ? err.message : String(err);
		} finally {
			adaug = false;
		}
	}

	async function nimicProdus() {
		await marcheazaZiua(data, 'nimic_produs');
		anunta('Ziua a fost închisă. Nu vei mai fi întrebat de ea.');
		await incarcaZi();
		await reevalueaza();
	}

	async function redeschide() {
		await redeschideZiua(data);
		anunta('Ziua a fost redeschisă.');
		await incarcaZi();
	}

	async function sterge(r: ProductionRow) {
		await deleteProduction(r.id);
		confirmSterg = null;
		anunta(
			r.tool_labels
				? `Șters. Contorul sculelor ${r.tool_labels} a scăzut înapoi cu ${r.qty}.`
				: 'Înregistrare ștearsă.'
		);
		await incarcaZi();
	}

	async function salveazaQty(r: ProductionRow) {
		if (editQty === null || editQty <= 0 || editQty === r.qty) {
			editQtyId = null;
			return;
		}
		await updateProductionQty(r.id, editQty);
		editQtyId = null;
		await incarcaZi();
	}

	/** Enter pe cantitate = adaugă rândul, fără să muți mâna pe mouse. */
	function laTastaCantitate(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			adaugaRand();
		}
	}
</script>

<header class="head">
	<div>
		<h1>Producție</h1>
		<p class="sub">Ce a ieșit din atelier, notat pe zile.</p>
	</div>
	<Button href="/productie/administrare">Categorii și piese</Button>
</header>

{#if mesaj}<p class="alerta buna" role="status">{mesaj}</p>{/if}
{#if eroare}
	<p class="alerta rea" role="alert">
		{eroare}
		<button class="inchide" onclick={() => (eroare = '')} aria-label="Închide">✕</button>
	</p>
{/if}

<div class="nav-zi">
	<Button size="sm" onclick={() => muta(-1)} title="Ziua precedentă">←</Button>
	<div class="data-camp">
		<input
			type="date"
			bind:value={data}
			onchange={incarcaZi}
			aria-label="Ziua pentru care notezi"
			max={today()}
		/>
		<span class="data-text">{dataRO(data)}{#if esteAzi}<strong> · azi</strong>{/if}</span>
	</div>
	<Button size="sm" onclick={() => muta(1)} disabled={esteAzi} title="Ziua următoare">→</Button>
	{#if !esteAzi}
		<Button
			size="sm"
			onclick={() => {
				data = today();
				incarcaZi();
			}}>Azi</Button
		>
	{/if}
</div>

{#if incarc}
	<p class="stare">Se încarcă…</p>
{:else if piese.length === 0}
	<div class="panou">
		<EmptyState
			title="Întâi spune ce produci"
			description="Definește categoriile și piesele o singură dată. După aceea, notarea zilnică înseamnă cod, cantitate, Enter."
		>
			{#snippet action()}
				<Button variant="primary" href="/productie/administrare">Definește piesele</Button>
			{/snippet}
		</EmptyState>
	</div>
{:else}
	<div class="doua">
		<div>
			{#if ziua?.status === 'nimic_produs'}
				<div class="panou inchisa">
					<p><strong>Zi închisă:</strong> nu s-a produs nimic.</p>
					<Button size="sm" onclick={redeschide}>Redeschide ziua</Button>
				</div>
			{:else}
				<form class="panou form-rand" onsubmit={adaugaRand}>
					<h2>Adaugă în {esteAzi ? 'ziua de azi' : dataRO(data)}</h2>

					<div class="rand-intrare">
						<div class="camp piesa">
							<label for="cod-piesa">Piesă</label>
							<input
								id="cod-piesa"
								bind:this={inputPiesa}
								bind:value={codPiesa}
								list="lista-piese"
								placeholder="cod piesă"
								autocomplete="off"
								disabled={adaug}
								onkeydown={(e) => {
									if (e.key === 'Enter' && piesaGasita) {
										e.preventDefault();
										(document.getElementById('cantitate') as HTMLInputElement)?.focus();
									}
								}}
							/>
							<datalist id="lista-piese">
								{#each piese as p (p.id)}
									<option value={p.code}>{p.name} · {p.category_name}</option>
								{/each}
							</datalist>
							<p class="sub-camp">
								{#if piesaGasita}
									<span class="ok-piesa">{piesaGasita.name}</span>
								{:else if codPiesa.trim()}
									<span class="rau">necunoscut</span>
								{:else}
									scrie codul, se completează singur
								{/if}
							</p>
						</div>

						<div class="camp cant">
							<label for="cantitate">Cantitate</label>
							<input
								id="cantitate"
								type="number"
								bind:value={cantitate}
								min="0"
								step="1"
								inputmode="decimal"
								placeholder="0"
								disabled={adaug}
								onkeydown={laTastaCantitate}
							/>
							<p class="sub-camp">{piesaGasita?.unit ?? 'buc'}</p>
						</div>

						<div class="camp">
							<label for="masina">Mașină</label>
							<select id="masina" bind:value={masinaId} disabled={adaug}>
								<option value={null}>—</option>
								{#each masini as m (m.id)}<option value={m.id}>{m.label}</option>{/each}
							</select>
							<p class="sub-camp">opțional</p>
						</div>

						<div class="camp scule-camp">
							<span class="et-scule" id="et-scule">Scule folosite</span>
							<div class="lista-scule">
								{#each sculeAlese as _, i (i)}
									<div class="rand-scula">
										<select bind:value={sculeAlese[i]} disabled={adaug} aria-labelledby="et-scule">
											{#each scule as s (s.id)}<option value={s.id}>{s.label}</option>{/each}
										</select>
										<button
											type="button"
											class="scoate"
											onclick={() => scoateScula(i)}
											disabled={adaug}
											aria-label="Scoate scula"
										>
											×
										</button>
									</div>
								{/each}
								<button
									type="button"
									class="mai-adauga"
									onclick={adaugaScula}
									disabled={adaug || scule.length === 0}
								>
									+ sculă
								</button>
							</div>
							<p class="sub-camp">
								{#if sculeLipsa.length > 0}
									<span class="rau">
										{sculeLipsa.join(', ')} — nicio bucată disponibilă
									</span>
								{:else if sculeAlese.length > 1}
									<span class="leg">cresc {sculeAlese.length} contoare</span>
								{:else if sculeAlese.length === 1}
									<span class="leg">contorul crește singur</span>
								{:else}
									opțional
								{/if}
							</p>
						</div>

						<div class="camp obs">
							<label for="obs">Observație</label>
							<input id="obs" bind:value={observatie} placeholder="opțional" disabled={adaug} />
						</div>

						<div class="camp buton">
							<Button type="submit" variant="primary" loading={adaug}>Adaugă</Button>
						</div>
					</div>

					{#if eroareRand}<p class="err-rand" role="alert">{eroareRand}</p>{/if}

					<p class="ajutor">
						Cod piesă → <kbd>Enter</kbd> → cantitate → <kbd>Enter</kbd>. Sculele se completează din
						rețeta piesei; mașina rămâne aleasă pentru rândul următor.
					</p>
				</form>
			{/if}

			{#if randuri.length > 0}
				<section class="panou">
					<div class="cap-panou">
						<h2>Notat în această zi</h2>
						<span class="total">
							<span class="num">{totalZi}</span> bucăți · {randuri.length}
							{randuri.length === 1 ? 'rând' : 'rânduri'}
						</span>
					</div>
					<div class="tabel-wrap">
						<table>
							<thead>
								<tr>
									<th>Piesă</th>
									<th class="c-qty">Cantitate</th>
									<th>Mașină</th>
									<th>Scule</th>
									<th class="c-act"><span class="sr">Acțiuni</span></th>
								</tr>
							</thead>
							<tbody>
								{#each randuri as r (r.id)}
									<tr>
										<td>
											<span class="pastila" style:--pc={culoare(r.category_color)}>
												<span class="mono">{r.part_code}</span>
											</span>
											<span class="nume-piesa">{r.part_name}</span>
											{#if r.note}<span class="obs-text">{r.note}</span>{/if}
										</td>
										<td class="c-qty">
											{#if editQtyId === r.id}
												<!-- svelte-ignore a11y_autofocus -->
												<input
													class="edit-qty"
													type="number"
													bind:value={editQty}
													autofocus
													min="0"
													step="1"
													onblur={() => salveazaQty(r)}
													onkeydown={(e) => {
														if (e.key === 'Enter') salveazaQty(r);
														if (e.key === 'Escape') editQtyId = null;
													}}
													aria-label="Cantitate"
												/>
											{:else}
												<button
													class="qty-btn num"
													onclick={() => {
														editQtyId = r.id;
														editQty = r.qty;
													}}
													title="Click pentru modificare"
												>
													{r.qty}<span class="um">{r.part_unit}</span>
												</button>
											{/if}
										</td>
										<td class="moale">{r.machine_label ?? '—'}</td>
										<td class="moale">
											{#if r.tool_labels}
												<span class="mono">{r.tool_labels}</span>
											{:else}—{/if}
										</td>
										<td class="c-act">
											{#if confirmSterg === r.id}
												<span class="confirma">
													Sigur?
													<Button size="sm" variant="danger" onclick={() => sterge(r)}>Șterge</Button>
													<Button size="sm" variant="ghost" onclick={() => (confirmSterg = null)}>Nu</Button>
												</span>
											{:else}
												<Button size="sm" variant="ghost" onclick={() => (confirmSterg = r.id)}>✕</Button>
											{/if}
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				</section>
			{:else if ziua?.status !== 'nimic_produs'}
				<section class="panou">
					<EmptyState
						title="Nimic notat pentru această zi"
						description="Dacă în ziua asta chiar nu s-a produs nimic, închide-o — altfel aplicația te va tot întreba de ea."
					>
						{#snippet action()}
							<Button onclick={nimicProdus}>Nimic produs în această zi</Button>
						{/snippet}
					</EmptyState>
				</section>
			{/if}
		</div>

		<aside class="panou istoric">
			<h2>Ultimele zile</h2>
			{#if zileRecente.length === 0}
				<p class="gol">Încă nimic notat.</p>
			{:else}
				<ul class="zile">
					{#each zileRecente as z (z.prod_date)}
						<li>
							<button
								class="zi"
								class:activa={z.prod_date === data}
								onclick={() => {
									data = z.prod_date;
									incarcaZi();
								}}
							>
								<span class="zi-data">{z.prod_date}</span>
								{#if z.status === 'nimic_produs'}
									<span class="zi-stare gol-zi">nimic produs</span>
								{:else}
									<span class="zi-stare"><span class="num">{z.total}</span> buc</span>
								{/if}
							</button>
						</li>
					{/each}
				</ul>
			{/if}
			<p class="nota">
				Zilele care lipsesc din listă n-au fost notate. Din faza 5, aplicația te va întreba singură
				de ele, la ora stabilită.
			</p>
		</aside>
	</div>
{/if}

<style>
	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--sp-4);
		margin-bottom: var(--sp-4);
	}

	.sub {
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		margin-top: var(--sp-1);
	}

	.nav-zi {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		margin-bottom: var(--sp-4);
		flex-wrap: wrap;
	}

	.data-camp {
		display: flex;
		align-items: center;
		gap: var(--sp-3);
	}

	.data-camp input {
		height: 32px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
		font-family: var(--font-mono);
	}

	.data-camp input:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.data-text {
		font-size: var(--fs-md);
		color: var(--c-text-muted);
		text-transform: capitalize;
	}

	.doua {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 260px;
		gap: var(--sp-4);
		align-items: start;
	}

	@media (max-width: 1100px) {
		.doua {
			grid-template-columns: 1fr;
		}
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

	.form-rand {
		border-color: var(--c-border-strong);
	}

	.rand-intrare {
		display: grid;
		grid-template-columns: minmax(140px, 1.4fr) 90px minmax(110px, 1fr) minmax(150px, 1.2fr) minmax(120px, 1fr) auto;
		gap: var(--sp-3);
		align-items: start;
	}

	@media (max-width: 900px) {
		.rand-intrare {
			grid-template-columns: 1fr 1fr;
		}
		.obs,
		.buton {
			grid-column: 1 / -1;
		}
	}

	.camp {
		display: flex;
		flex-direction: column;
		gap: var(--sp-1);
		min-width: 0;
	}

	.camp.buton {
		justify-content: flex-start;
		padding-top: 1.35rem;
	}

	label {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		font-weight: var(--fw-medium);
	}

	.camp input,
	.camp select {
		height: 34px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
		min-width: 0;
		width: 100%;
	}

	.piesa input,
	.cant input {
		font-family: var(--font-mono);
	}

	.cant input {
		text-align: right;
	}

	.camp input:focus,
	.camp select:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	/* ---- sculele randului: cate un selector pentru fiecare ---- */

	.et-scule {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		font-weight: var(--fw-medium);
	}

	.lista-scule {
		display: flex;
		flex-direction: column;
		gap: var(--sp-1);
		min-width: 0;
	}

	.rand-scula {
		display: flex;
		gap: 4px;
		min-width: 0;
	}

	.rand-scula select {
		flex: 1;
		min-width: 0;
	}

	.scoate {
		flex: none;
		width: 26px;
		height: 34px;
		border: 1px solid var(--c-border);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text-faint);
		font-size: 15px;
		line-height: 1;
		cursor: pointer;
	}

	.scoate:hover:not(:disabled) {
		border-color: var(--c-danger);
		color: var(--c-danger);
	}

	.mai-adauga {
		align-self: flex-start;
		border: 1px dashed var(--c-border-strong);
		border-radius: var(--r-md);
		background: transparent;
		color: var(--c-text-muted);
		font-size: var(--fs-xs);
		padding: 4px var(--sp-2);
		cursor: pointer;
	}

	.mai-adauga:hover:not(:disabled) {
		border-color: var(--c-accent);
		color: var(--c-accent);
	}

	.mai-adauga:disabled,
	.scoate:disabled {
		opacity: 0.5;
		cursor: default;
	}

	/* Aici mesajul poate fi lung („FR-06 — nicio bucata disponibila"), deci il
	   lasam sa curga pe mai multe randuri in loc sa-l taiem cu trei puncte. */
	.scule-camp .sub-camp {
		white-space: normal;
		overflow: visible;
		line-height: 1.35;
	}

	.sub-camp {
		font-size: 11px;
		color: var(--c-text-faint);
		margin: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.ok-piesa {
		color: var(--c-success);
		font-weight: var(--fw-medium);
	}

	.rau {
		color: var(--c-danger);
		font-weight: var(--fw-medium);
	}

	.leg {
		color: var(--c-accent);
	}

	.err-rand {
		margin: var(--sp-3) 0 0;
		font-size: var(--fs-sm);
		color: var(--c-danger);
		font-weight: var(--fw-medium);
	}

	.ajutor {
		margin: var(--sp-3) 0 0;
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
	}

	kbd {
		font-family: var(--font-mono);
		font-size: 10px;
		background: var(--c-surface-2);
		border: 1px solid var(--c-border);
		border-radius: var(--r-sm);
		padding: 1px 4px;
	}

	.cap-panou {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--sp-3);
		margin-bottom: var(--sp-3);
	}

	.cap-panou h2 {
		margin: 0;
	}

	.total {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
	}

	.total .num {
		font-weight: var(--fw-semibold);
		color: var(--c-text);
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

	.pastila {
		display: inline-flex;
		align-items: center;
		gap: var(--sp-2);
	}

	.pastila::before {
		content: '';
		width: 8px;
		height: 8px;
		border-radius: var(--r-full);
		background: var(--pc);
		flex: none;
	}

	.mono {
		font-family: var(--font-mono);
		font-weight: var(--fw-medium);
	}

	.nume-piesa {
		color: var(--c-text-muted);
		margin-left: var(--sp-2);
	}

	.obs-text {
		display: block;
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
		margin-top: 2px;
	}

	.moale {
		color: var(--c-text-muted);
	}

	.c-qty {
		width: 1%;
		text-align: right;
		white-space: nowrap;
	}

	.c-act {
		width: 1%;
		text-align: right;
		white-space: nowrap;
	}

	.qty-btn {
		border: 0;
		background: transparent;
		color: var(--c-text);
		font-family: var(--font-mono);
		font-size: var(--fs-md);
		font-weight: var(--fw-semibold);
		padding: var(--sp-1) var(--sp-2);
		border-radius: var(--r-sm);
		cursor: text;
	}

	.qty-btn:hover {
		background: var(--c-surface-2);
	}

	.um {
		font-size: var(--fs-xs);
		font-weight: var(--fw-normal);
		color: var(--c-text-muted);
		margin-left: 3px;
	}

	.edit-qty {
		width: 80px;
		height: 28px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-accent);
		border-radius: var(--r-sm);
		background: var(--c-surface);
		color: var(--c-text);
		font-family: var(--font-mono);
		text-align: right;
	}

	.edit-qty:focus {
		outline: none;
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.inchisa {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--sp-3);
		flex-wrap: wrap;
		border-color: var(--c-border-strong);
	}

	.inchisa p {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
	}

	.istoric {
		position: sticky;
		top: var(--sp-4);
	}

	.zile {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.zi {
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--sp-2);
		border: 0;
		background: transparent;
		padding: var(--sp-2);
		border-radius: var(--r-sm);
		cursor: pointer;
		font-size: var(--fs-sm);
		color: var(--c-text);
		text-align: left;
	}

	.zi:hover {
		background: var(--c-surface-hover);
	}

	.zi.activa {
		background: var(--c-accent-soft);
		color: var(--c-accent);
		font-weight: var(--fw-medium);
	}

	.zi-data {
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
	}

	.zi-stare {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
	}

	.zi.activa .zi-stare {
		color: inherit;
	}

	.gol-zi {
		font-style: italic;
		color: var(--c-text-faint);
	}

	.nota {
		margin-top: var(--sp-3);
		padding-top: var(--sp-3);
		border-top: 1px solid var(--c-border);
		font-size: 11px;
		color: var(--c-text-faint);
		text-wrap: pretty;
	}

	.gol {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
	}

	.confirma {
		display: inline-flex;
		align-items: center;
		gap: var(--sp-2);
		font-size: var(--fs-xs);
		color: var(--c-danger);
		font-weight: var(--fw-medium);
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
