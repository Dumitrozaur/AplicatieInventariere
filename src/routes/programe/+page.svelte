<script lang="ts">
	import { onMount } from 'svelte';
	import Button from '../../components/Button.svelte';
	import EmptyState from '../../components/EmptyState.svelte';
	import {
		arbore,
		atribuiePiesa,
		deleteProgramsMany,
		kb,
		listPrograms,
		mutaProgram,
		numaraPeStare,
		ordineDinNume,
		reordoneaza,
		sculaText,
		STARE_LABEL,
		type ProgramRow,
		type StareProgram
	} from '$lib/programe';
	import { createPart, listPartCategories, listParts, type PartRow } from '$lib/productie';
	import { norm } from '$lib/inventar';
	import { culoare } from '$lib/paleta';
	import type { PartCategory } from '$lib/types';

	let programe = $state<ProgramRow[]>([]);
	let contoare = $state<Record<StareProgram, number>>({ ciorna: 0, verificat: 0, scos: 0 });
	let piese = $state<PartRow[]>([]);
	let categorii = $state<PartCategory[]>([]);
	let stare = $state<StareProgram | 'toate'>('verificat');
	let caut = $state('');
	let incarc = $state(true);
	let lucrez = $state(false);
	let eroare = $state('');
	let mesaj = $state('');

	/** ramura aleasă din arbore: `null` = tot, `{cat}` sau `{cat, piesa}` */
	let ramura = $state<{ cat: number | null; piesa?: number } | null>(null);
	let alese = $state<Set<number>>(new Set());

	let confirmSterg = $state(false);

	// atribuire
	let piesaTinta = $state<number | null>(null);
	let faPiesa = $state(false);
	let nCod = $state('');
	let nNume = $state('');
	let nCategorie = $state<number>(0);

	async function incarca() {
		try {
			const [pr, c, pz, cat] = await Promise.all([
				listPrograms(stare),
				numaraPeStare(),
				listParts(),
				listPartCategories()
			]);
			programe = pr;
			contoare = c;
			piese = pz;
			categorii = cat;
			if (!nCategorie && cat.length > 0) nCategorie = cat[0].id;
			eroare = '';
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			incarc = false;
		}
	}

	onMount(incarca);

	function anunta(t: string) {
		mesaj = t;
		setTimeout(() => (mesaj = ''), 4000);
	}

	const total = $derived(contoare.ciorna + contoare.verificat + contoare.scos);
	const pom = $derived(arbore(programe));
	const neatribuite = $derived(programe.filter((p) => p.part_id === null).length);

	/** Programele care trec de ramura aleasă și de căutare. */
	const afisate = $derived.by(() => {
		let v = programe;
		const r = ramura;
		if (r) {
			v = v.filter((p) => (p.category_id ?? null) === r.cat);
			if (r.piesa !== undefined) v = v.filter((p) => p.part_id === r.piesa);
		}
		const q = norm(caut.trim());
		if (!q) return v;
		const bucati = q.split(/\s+/);
		return v.filter((p) => {
			const fan = norm(
				[
					p.name,
					p.nume_original,
					sculaText(p),
					p.scula_nr ?? '',
					p.operatii ?? '',
					p.part_name ?? '',
					p.part_code ?? '',
					p.category_name ?? '',
					p.masina_label ?? ''
				].join(' ')
			);
			return bucati.every((b) => fan.includes(b));
		});
	});

	/**
	 * Ordinea se poate schimba doar cand te uiti la O SINGURA piesa.
	 * Altfel „mai sus" n-ar avea sens: sus față de ce, dacă lista amestecă piese?
	 */
	const potOrdona = $derived(
		ramura?.piesa !== undefined && !caut.trim() && afisate.length > 1
	);

	function aratTot() {
		ramura = null;
		alese = new Set();
		confirmSterg = false;
	}

	/**
	 * Programele bifate ȘI vizibile.
	 *
	 * Căutarea poate ascunde rânduri bifate mai devreme, iar o acțiune pe ele ar
	 * lucra pe nevăzute. La atribuire ar fi doar nedumeritor; la ștergere ar fi
	 * primejdios. Deci tot ce face bara de jos — numărul arătat inclusiv — se
	 * socotește pe ce ai în față.
	 */
	const aleseVizibile = $derived(afisate.filter((p) => alese.has(p.id)));
	const nrAlese = $derived(aleseVizibile.length);
	const nrVerificate = $derived(aleseVizibile.filter((p) => p.stare === 'verificat').length);

	function alegeRamura(cat: number | null, piesa?: number) {
		ramura = ramura?.cat === cat && ramura?.piesa === piesa ? null : { cat, piesa };
		alese = new Set();
		confirmSterg = false;
	}

	function comuta(id: number) {
		// Orice schimbare de selecție anulează confirmarea: altfel ai putea
		// confirma trei programe și șterge patru.
		confirmSterg = false;
		const s = new Set(alese);
		if (s.has(id)) s.delete(id);
		else s.add(id);
		alese = s;
	}

	function comutaTot() {
		confirmSterg = false;
		alese = alese.size === afisate.length ? new Set() : new Set(afisate.map((p) => p.id));
	}

	async function atribuie(partId: number | null) {
		if (alese.size === 0) return;
		lucrez = true;
		try {
			const ids = aleseVizibile.map((p) => p.id);
			await atribuiePiesa(ids, partId);
			// La atribuire punem si o ordine de pornire, citita din nume: fisierele
			// tale incep cu cifra pasului, deci de cele mai multe ori iese corect
			// din prima si n-ai ce mai aranjat.
			if (partId !== null) {
				const aleI = programe.filter((p) => ids.includes(p.id));
				const existente = programe.filter((p) => p.part_id === partId && !ids.includes(p.id));
				await reordoneaza(ordineDinNume([...existente, ...aleI]));
			}
			const p = piese.find((x) => x.id === partId);
			anunta(
				partId === null
					? `${ids.length} ${ids.length === 1 ? 'program' : 'programe'} fără piesă.`
					: `${ids.length} ${ids.length === 1 ? 'program atribuit' : 'programe atribuite'} la „${p?.name ?? ''}”, în ordinea din nume.`
			);
			alese = new Set();
			piesaTinta = null;
			await incarca();
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			lucrez = false;
		}
	}

	/** Piesa se creează de aici, ca să nu te trimită pe altă pagină în mijlocul sortării. */
	async function creeazaPiesa(ev: Event) {
		ev.preventDefault();
		if (!nCod.trim() || !nNume.trim() || !nCategorie) return;
		lucrez = true;
		try {
			const id = await createPart({ category_id: nCategorie, code: nCod, name: nNume });
			piese = await listParts();
			faPiesa = false;
			nCod = '';
			nNume = '';
			await atribuie(id);
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
			lucrez = false;
		}
	}

	async function stergeAlese() {
		const ids = aleseVizibile.map((p) => p.id);
		if (ids.length === 0) return;
		lucrez = true;
		try {
			const n = await deleteProgramsMany(ids);
			anunta(
				n === 1
					? 'Un program a fost scos din catalog.'
					: `${n} programe au fost scoase din catalog.`
			);
			alese = new Set();
			confirmSterg = false;
			await incarca();
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			lucrez = false;
		}
	}

	async function muta(id: number, delta: -1 | 1) {
		lucrez = true;
		try {
			await mutaProgram(afisate, id, delta);
			await incarca();
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			lucrez = false;
		}
	}

	async function dupaNume() {
		lucrez = true;
		try {
			await reordoneaza(ordineDinNume(afisate));
			anunta('Ordonate după numărul din nume.');
			await incarca();
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			lucrez = false;
		}
	}

	const titluRamura = $derived.by(() => {
		const r = ramura;
		if (!r) return null;
		const c = pom.find((x) => x.category_id === r.cat);
		if (r.piesa === undefined) return c?.name ?? null;
		const p = c?.piese.find((x) => x.part_id === r.piesa);
		return p ? `${c?.name} · ${p.name}` : null;
	});
</script>

<svelte:head><title>Programe · Luthar's Inventory</title></svelte:head>

<div class="head">
	<div>
		<h1>Programe</h1>
		<p class="sub">
			{#if total === 0}
				Catalogul programelor care au undă verde pentru CNC.
			{:else}
				{contoare.verificat} verificate{#if contoare.ciorna > 0}, {contoare.ciorna} în ciornă{/if}{#if neatribuite > 0}
					· <strong>{neatribuite} fără piesă</strong>{/if}.
			{/if}
		</p>
	</div>
	<Button variant="primary" href="/programe/import">Importă dintr-un folder</Button>
</div>

{#if eroare}<div class="eroare" role="alert">{eroare}</div>{/if}
{#if mesaj}<div class="ok" role="status">{mesaj}</div>{/if}

{#if incarc}
	<p class="gol">Se încarcă…</p>
{:else if total === 0}
	<EmptyState
		title="Catalogul e gol"
		description="Dă-i un folder cu programe. Le citește singur — numele, scula, diametrul, adâncimea și turația ies din cod. Apoi bifezi doar pe cele care au undă verde."
	>
		{#snippet action()}
			<Button variant="primary" href="/programe/import">Importă dintr-un folder</Button>
		{/snippet}
	</EmptyState>
{:else}
	<div class="coloane">
		<aside class="arbore">
			<button class="nod tot" class:activ={ramura === null} onclick={aratTot}>
				Toate <span class="nr">{programe.length}</span>
			</button>
			{#each pom as c (c.category_id ?? 'fara')}
				<button
					class="nod cat"
					class:activ={ramura?.cat === c.category_id && ramura?.piesa === undefined}
					class:fara={c.category_id === null}
					onclick={() => alegeRamura(c.category_id)}
				>
					{#if c.category_id !== null}
						<span class="bulina" style:--pc={culoare(c.color)}></span>
					{/if}
					<span class="et">{c.name}</span>
					<span class="nr">{c.nr}</span>
				</button>
				{#each c.piese as p (p.part_id)}
					<button
						class="nod piesa"
						class:activ={ramura?.piesa === p.part_id}
						onclick={() => alegeRamura(c.category_id, p.part_id)}
					>
						<span class="et">{p.name}</span>
						<span class="nr">{p.nr}</span>
					</button>
				{/each}
			{/each}
		</aside>

		<div class="dreapta">
			<div class="bara">
				<input
					class="cauta"
					type="search"
					bind:value={caut}
					placeholder="Caută după nume, sculă, operație, piesă…"
					aria-label="Caută în programe"
				/>
				<div class="filtre" role="group" aria-label="Filtrează după stare">
					<button class:activ={stare === 'verificat'} onclick={() => { stare = 'verificat'; incarca(); }}>
						Verificate <span class="nr">{contoare.verificat}</span>
					</button>
					{#if contoare.ciorna > 0}
						<button class:activ={stare === 'ciorna'} onclick={() => { stare = 'ciorna'; incarca(); }}>
							Ciorne <span class="nr">{contoare.ciorna}</span>
						</button>
					{/if}
					<button class:activ={stare === 'toate'} onclick={() => { stare = 'toate'; incarca(); }}>
						Toate <span class="nr">{total}</span>
					</button>
				</div>
			</div>

			{#if titluRamura}
				<div class="context">
					<span class="unde">{titluRamura}</span>
					{#if potOrdona}
						<Button size="sm" onclick={dupaNume} disabled={lucrez}>Ordonează după nume</Button>
					{/if}
					<button class="renunta" onclick={aratTot}>arată tot</button>
				</div>
			{/if}

			{#if afisate.length === 0}
				<p class="gol">
					{caut.trim() ? `Nimic pentru „${caut.trim()}”.` : 'Nimic aici.'}
				</p>
			{:else}
				<div class="tabel-wrap">
					<table>
						<thead>
							<tr>
								<th class="c-bif">
									<input
										type="checkbox"
										checked={alese.size === afisate.length}
										indeterminate={alese.size > 0 && alese.size < afisate.length}
										onchange={comutaTot}
										aria-label="Bifează tot"
									/>
								</th>
								{#if potOrdona}<th class="c-ord"><span class="sr">Ordine</span></th>{/if}
								<th>Program</th>
								<th>Sculă</th>
								<th>Piesă</th>
								<th class="c-nr">Mărime</th>
								{#if stare === 'toate'}<th>Stare</th>{/if}
							</tr>
						</thead>
						<tbody>
							{#each afisate as p, i (p.id)}
								<tr class:bifat={alese.has(p.id)}>
									<td class="c-bif">
										<input
											type="checkbox"
											checked={alese.has(p.id)}
											onchange={() => comuta(p.id)}
											aria-label="Bifează {p.name}"
										/>
									</td>
									{#if potOrdona}
										<td class="c-ord">
											<span class="pas">{i + 1}</span>
											<button
												onclick={() => muta(p.id, -1)}
												disabled={lucrez || i === 0}
												aria-label="Mai sus">↑</button
											>
											<button
												onclick={() => muta(p.id, 1)}
												disabled={lucrez || i === afisate.length - 1}
												aria-label="Mai jos">↓</button
											>
										</td>
									{/if}
									<td>
										<a class="link-rand" href="/programe/{p.id}">
											<span class="nume">{p.name}</span>
											<span class="fisier mono">{p.nume_original}</span>
										</a>
									</td>
									<td>
										<span class="scula">{sculaText(p)}</span>
										{#if !p.citit}
											<span class="necitit" title="Antetul nu s-a putut citi">necitit</span>
										{/if}
									</td>
									<td class="moale">
										{#if p.part_name}
											{p.part_name}
										{:else}
											<span class="fara-piesa">fără piesă</span>
										{/if}
									</td>
									<td class="c-nr num moale">{kb(p.octeti)}</td>
									{#if stare === 'toate'}
										<td><span class="pastila s-{p.stare}">{STARE_LABEL[p.stare]}</span></td>
									{/if}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}

			{#if nrAlese > 0}
				<div class="atribuire" class:primejdie={confirmSterg}>
					{#if confirmSterg}
						<span class="cate">
							Se șterg {nrAlese}
							{nrAlese === 1 ? 'program' : 'programe'} din catalog{#if nrVerificate > 0}, dintre
								care <strong>{nrVerificate} {nrVerificate === 1 ? 'verificat' : 'verificate'}</strong
								>{/if}.
						</span>
						<span class="liniste">Fișierele de pe disc, de unde le-ai importat, rămân neatinse.</span>
						<Button size="sm" variant="danger" onclick={stergeAlese} loading={lucrez}>
							Șterge {nrAlese}
						</Button>
						<Button size="sm" variant="ghost" onclick={() => (confirmSterg = false)} disabled={lucrez}>
							Nu
						</Button>
					{:else}
						<span class="cate">
							{nrAlese} {nrAlese === 1 ? 'program selectat' : 'programe selectate'}
						</span>
						{#if faPiesa}
							<form class="piesa-noua" onsubmit={creeazaPiesa}>
								<select bind:value={nCategorie} disabled={lucrez} aria-label="Categorie">
									{#each categorii as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
								</select>
								<input bind:value={nCod} placeholder="Cod" size="6" disabled={lucrez} aria-label="Cod piesă" />
								<input bind:value={nNume} placeholder="Denumire" disabled={lucrez} aria-label="Denumire piesă" />
								<Button type="submit" size="sm" variant="primary" loading={lucrez}>Creează și atribuie</Button>
								<Button size="sm" variant="ghost" onclick={() => (faPiesa = false)}>Renunță</Button>
							</form>
						{:else}
							<select bind:value={piesaTinta} disabled={lucrez} aria-label="Piesa la care se atribuie">
								<option value={null}>Alege piesa…</option>
								{#each piese as p (p.id)}
									<option value={p.id}>{p.category_name} · {p.name}</option>
								{/each}
							</select>
							<Button
								size="sm"
								variant="primary"
								onclick={() => atribuie(piesaTinta)}
								disabled={lucrez || piesaTinta === null}
							>
								Atribuie
							</Button>
							<Button size="sm" onclick={() => (faPiesa = true)} disabled={lucrez}>Piesă nouă…</Button>
							<Button size="sm" variant="ghost" onclick={() => atribuie(null)} disabled={lucrez}>
								Scoate piesa
							</Button>
							<!-- Ștergerea stă despărțită de restul și împinsă la capăt: e singura
							     acțiune de aici care nu se poate lua înapoi, deci n-are ce căuta
							     lângă butonul pe care îl apeși des. -->
							<span class="desparte"></span>
							<Button size="sm" variant="danger" onclick={() => (confirmSterg = true)} disabled={lucrez}>
								Șterge…
							</Button>
						{/if}
					{/if}
				</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--sp-4);
		flex-wrap: wrap;
		margin-bottom: var(--sp-4);
	}

	h1 {
		margin: 0;
	}

	.sub {
		margin: var(--sp-1) 0 0;
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
	}

	.coloane {
		display: grid;
		grid-template-columns: 230px minmax(0, 1fr);
		gap: var(--sp-4);
		align-items: start;
	}

	@media (max-width: 900px) {
		.coloane {
			grid-template-columns: 1fr;
		}
	}

	.arbore {
		display: flex;
		flex-direction: column;
		gap: 1px;
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		padding: var(--sp-2);
		position: sticky;
		top: var(--sp-3);
	}

	.nod {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		width: 100%;
		border: none;
		background: transparent;
		color: var(--c-text);
		font-size: var(--fs-sm);
		text-align: left;
		padding: 5px var(--sp-2);
		border-radius: var(--r-md);
		cursor: pointer;
	}

	.nod:hover {
		background: var(--c-surface-hover);
	}

	.nod.activ {
		background: var(--c-accent-soft);
		color: var(--c-accent);
		font-weight: var(--fw-medium);
	}

	.nod.tot {
		font-weight: var(--fw-medium);
		margin-bottom: var(--sp-1);
	}

	.nod.piesa {
		padding-left: var(--sp-5);
		color: var(--c-text-muted);
		font-size: var(--fs-xs);
	}

	.nod.piesa.activ {
		color: var(--c-accent);
	}

	.nod.fara .et {
		color: var(--c-warn);
	}

	.et {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.bulina {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--pc);
		flex: none;
	}

	.nr {
		font-variant-numeric: tabular-nums;
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
	}

	.dreapta {
		min-width: 0;
	}

	.bara {
		display: flex;
		gap: var(--sp-3);
		flex-wrap: wrap;
		align-items: center;
		margin-bottom: var(--sp-3);
	}

	.cauta {
		flex: 1 1 240px;
		min-width: 0;
		height: 34px;
		padding: 0 var(--sp-3);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
	}

	.cauta:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.filtre {
		display: flex;
		gap: 4px;
		flex-wrap: wrap;
	}

	.filtre button {
		height: 34px;
		padding: 0 var(--sp-3);
		border: 1px solid var(--c-border);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		cursor: pointer;
	}

	.filtre button.activ {
		border-color: var(--c-accent);
		background: var(--c-accent-soft);
		color: var(--c-accent);
		font-weight: var(--fw-medium);
	}

	.context {
		display: flex;
		align-items: center;
		gap: var(--sp-3);
		flex-wrap: wrap;
		margin-bottom: var(--sp-3);
		font-size: var(--fs-sm);
	}

	.unde {
		font-weight: var(--fw-medium);
	}

	.renunta {
		border: none;
		background: transparent;
		color: var(--c-accent);
		font-size: var(--fs-xs);
		cursor: pointer;
		text-decoration: underline;
	}

	.tabel-wrap {
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		overflow-x: auto;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--fs-sm);
	}

	thead th {
		text-align: left;
		padding: var(--sp-2) var(--sp-3);
		background: var(--c-surface-2);
		color: var(--c-text-muted);
		font-size: var(--fs-xs);
		font-weight: var(--fw-semibold);
		text-transform: uppercase;
		letter-spacing: 0.03em;
		white-space: nowrap;
	}

	tbody td {
		padding: var(--sp-2) var(--sp-3);
		border-top: 1px solid var(--c-border);
		vertical-align: middle;
	}

	tbody tr:hover {
		background: var(--c-surface-hover);
	}

	tbody tr.bifat {
		background: var(--c-accent-soft);
	}

	.c-bif {
		width: 34px;
	}

	.c-ord {
		width: 84px;
		white-space: nowrap;
	}

	.pas {
		display: inline-block;
		min-width: 16px;
		font-variant-numeric: tabular-nums;
		font-weight: var(--fw-semibold);
		color: var(--c-text-muted);
	}

	.c-ord button {
		border: 1px solid var(--c-border);
		background: var(--c-surface);
		color: var(--c-text-muted);
		border-radius: var(--r-sm);
		width: 20px;
		height: 20px;
		line-height: 1;
		font-size: 11px;
		cursor: pointer;
		padding: 0;
	}

	.c-ord button:disabled {
		opacity: 0.35;
		cursor: default;
	}

	.c-nr {
		text-align: right;
	}

	.num {
		font-variant-numeric: tabular-nums;
	}

	.moale {
		color: var(--c-text-muted);
	}

	.mono {
		font-family: var(--font-mono);
	}

	.link-rand {
		display: flex;
		flex-direction: column;
		gap: 1px;
		text-decoration: none;
		color: inherit;
	}

	.nume {
		font-weight: var(--fw-medium);
		color: var(--c-accent);
	}

	.link-rand:hover .nume {
		text-decoration: underline;
	}

	.fisier {
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
	}

	.scula {
		white-space: nowrap;
	}

	.necitit {
		margin-left: var(--sp-2);
		font-size: var(--fs-xs);
		color: var(--c-warn);
	}

	.fara-piesa {
		color: var(--c-warn);
		font-size: var(--fs-xs);
	}

	.pastila {
		display: inline-block;
		padding: 1px 8px;
		border-radius: 999px;
		font-size: var(--fs-xs);
		font-weight: var(--fw-medium);
		white-space: nowrap;
	}

	.s-verificat {
		background: var(--c-success-soft);
		color: var(--c-success);
	}

	.s-ciorna {
		background: var(--c-surface-2);
		color: var(--c-text-muted);
	}

	.s-scos {
		background: var(--c-danger-soft);
		color: var(--c-danger);
	}

	.atribuire {
		position: sticky;
		bottom: 0;
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		flex-wrap: wrap;
		margin-top: var(--sp-3);
		padding: var(--sp-3);
		background: var(--c-surface);
		border: 1px solid var(--c-accent);
		border-radius: var(--r-lg);
	}

	.cate {
		font-size: var(--fs-sm);
		font-weight: var(--fw-medium);
		margin-right: var(--sp-2);
	}

	.atribuire.primejdie {
		border-color: var(--c-danger);
		background: var(--c-danger-soft);
	}

	.liniste {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		margin-right: var(--sp-2);
	}

	/* împinge ștergerea la capătul barei, departe de restul */
	.desparte {
		flex: 1;
		min-width: var(--sp-3);
	}

	.piesa-noua {
		display: flex;
		gap: var(--sp-2);
		flex-wrap: wrap;
		align-items: center;
	}

	select,
	.piesa-noua input {
		height: 30px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-sm);
	}

	select {
		cursor: pointer;
	}

	.eroare,
	.ok {
		border-radius: var(--r-lg);
		padding: var(--sp-3);
		margin-bottom: var(--sp-4);
		font-size: var(--fs-sm);
	}

	.eroare {
		background: var(--c-danger-soft);
		border: 1px solid var(--c-danger);
	}

	.ok {
		background: var(--c-success-soft);
		border: 1px solid var(--c-success);
	}

	.gol {
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
	}

	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
</style>
