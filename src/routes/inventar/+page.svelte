<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/stores';
	import Button from '../../components/Button.svelte';
	import EmptyState from '../../components/EmptyState.svelte';
	import { attrSummary, summaryFieldsFor } from '$lib/attributes';
	import {
		filterRows,
		listCategories,
		listItemTypes,
		pregateste,
		type ItemTypeRowGata
	} from '$lib/inventar';
	import { urlPoza } from '$lib/imagini';
	import type { Category } from '$lib/types';

	let categorii = $state<Category[]>([]);
	let randuri = $state<ItemTypeRowGata[]>([]);
	let cautare = $state('');
	let categorieActiva = $state<number | null>(null);
	let incarc = $state(true);
	let eroare = $state('');
	let inputCautare = $state<HTMLInputElement | null>(null);

	/** adresele miniaturilor, rezolvate o data dupa incarcare */
	let miniaturi = $state<Record<number, string>>({});

	const rezultate = $derived(filterRows(randuri, cautare));
	const coloaneAtr = $derived(categorieActiva ? summaryFieldsFor(categorieActiva) : []);

	async function incarca() {
		incarc = true;
		eroare = '';
		try {
			const [cats, brute] = await Promise.all([listCategories(), listItemTypes(categorieActiva)]);
			categorii = cats;
			randuri = pregateste(brute);

			// miniaturile se rezolva o singura data, nu la fiecare desenare
			const cuPoza = randuri.filter((r) => r.image);
			const perechi = await Promise.all(
				cuPoza.map(async (r) => [r.id, await urlPoza(r.image as string, true).catch(() => '')] as const)
			);
			miniaturi = Object.fromEntries(perechi.filter(([, u]) => u));
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			incarc = false;
		}
	}

	onMount(() => {
		// căutarea din bara de sus trimite aici cu ?q=…
		const q = $page.url.searchParams.get('q');
		if (q) cautare = q;
		incarca();
		inputCautare?.focus();
	});

	function schimbaCategorie(id: number | null) {
		categorieActiva = id;
		incarca();
		inputCautare?.focus();
	}

	// "/" duce direct in cautare, ca in orice unealta in care cautarea e
	// actiunea principala. Escape goleste campul fara sa-l paraseasca.
	function scurtaturi(e: KeyboardEvent) {
		const t = e.target as HTMLElement | null;
		const inCamp = t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
		if (e.key === '/' && !inCamp) {
			e.preventDefault();
			inputCautare?.focus();
			inputCautare?.select();
		}
		if (e.key === 'Escape' && t === inputCautare) {
			cautare = '';
		}
	}
</script>

<svelte:window onkeydown={scurtaturi} />

<header class="head">
	<div>
		<h1>Inventar</h1>
		<p class="sub">Scule, mașini, portscule, instrumente și consumabile</p>
	</div>
	<Button variant="primary" href="/inventar/nou">Adaugă articol</Button>
</header>

<div class="bara">
	<div class="cauta">
		<input
			bind:this={inputCautare}
			bind:value={cautare}
			type="search"
			placeholder="Caută după cod, denumire, producător, diametru…"
			aria-label="Caută în inventar"
			autocomplete="off"
			spellcheck="false"
		/>
		<kbd aria-hidden="true">/</kbd>
	</div>

	<div class="filtre" role="tablist" aria-label="Filtrează după categorie">
		<button
			role="tab"
			aria-selected={categorieActiva === null}
			class:activ={categorieActiva === null}
			onclick={() => schimbaCategorie(null)}
		>
			Toate
		</button>
		{#each categorii as c (c.id)}
			<button
				role="tab"
				aria-selected={categorieActiva === c.id}
				class:activ={categorieActiva === c.id}
				onclick={() => schimbaCategorie(c.id)}
			>
				{c.name}
			</button>
		{/each}
	</div>
</div>

{#if eroare}
	<div class="eroare">
		<strong>Inventarul nu a putut fi încărcat.</strong>
		<pre>{eroare}</pre>
	</div>
{:else if incarc}
	<!-- schelet, nu rotita: pastreaza inaltimea paginii si nu sare continutul -->
	<div class="tabel-wrap" aria-busy="true" aria-label="Se încarcă">
		<div class="schelet">
			{#each Array(6) as _, i (i)}<div class="linie"></div>{/each}
		</div>
	</div>
{:else if randuri.length === 0}
	<div class="tabel-wrap">
		<EmptyState
			title={categorieActiva ? 'Nimic în această categorie' : 'Inventarul e gol'}
			description={categorieActiva
				? 'Adaugă primul articol din această categorie, sau schimbă filtrul de mai sus.'
				: 'Începe cu sculele pe care le folosești cel mai des. Pentru fiecare tip poți spune din start câte bucăți ai — aplicația le numerotează singură.'}
		>
			{#snippet action()}
				<Button variant="primary" href="/inventar/nou">Adaugă primul articol</Button>
			{/snippet}
		</EmptyState>
	</div>
{:else if rezultate.length === 0}
	<div class="tabel-wrap">
		<EmptyState
			title="Nimic pentru „{cautare}”"
			description="Caută după cod, denumire, producător sau după un atribut — de exemplu „carbura 8” sau „TiAlN”. Diacriticele nu contează."
		>
			{#snippet action()}
				<Button onclick={() => (cautare = '')}>Șterge căutarea</Button>
			{/snippet}
		</EmptyState>
	</div>
{:else}
	<div class="tabel-wrap">
		<table>
			<thead>
				<tr>
					<th class="c-poza"><span class="sr">Poză</span></th>
					<th class="c-cod">Cod</th>
					<th>Denumire</th>
					{#if categorieActiva === null}<th class="c-cat">Categorie</th>{/if}
					{#each coloaneAtr as f (f.key)}<th class="c-atr">{f.label}</th>{/each}
					{#if categorieActiva !== null && coloaneAtr.length === 0}<th>Detalii</th>{/if}
					<th class="c-buc">Bucăți</th>
				</tr>
			</thead>
			<tbody>
				{#each rezultate as r (r.id)}
					<tr class:fara-bucati={r.tracking_mode === 'individual' && r.units_total === 0}>
						<td class="c-poza">
							{#if miniaturi[r.id]}
								<img class="mini" src={miniaturi[r.id]} alt="" loading="lazy" />
							{:else}
								<span class="mini goala" aria-hidden="true"></span>
							{/if}
						</td>
						<td class="c-cod">
							<a href="/inventar/{r.id}" class="link-rand">{r.code}</a>
						</td>
						<td class="nume">
							{r.name}
							{#if r.manufacturer}<span class="prod">{r.manufacturer}</span>{/if}
						</td>
						{#if categorieActiva === null}<td class="c-cat">{r.category_name}</td>{/if}
						{#each coloaneAtr as f (f.key)}
							<td class="c-atr" class:num={f.type === 'number'}>
								{r.attrs[f.key] ?? '—'}{#if r.attrs[f.key] && f.suffix}
									<span class="uni">{f.suffix}</span>{/if}
							</td>
						{/each}
						{#if categorieActiva !== null && coloaneAtr.length === 0}
							<td class="detalii">{attrSummary(r.category_id, r.attrs) || '—'}</td>
						{/if}
						<td class="c-buc">
							{#if r.tracking_mode === 'bulk'}
								<span class="num stoc" class:sub-prag={r.min_qty !== null && r.qty_on_hand <= r.min_qty}>
									{r.qty_on_hand}
									<span class="uni">{r.unit}</span>
								</span>
							{:else}
								<span class="bucati">
									<span class="num ok" title="Disponibile">{r.units_ok}</span>
									{#if r.units_out > 0}
										<span class="num out" title="Uzate, la reascuțit sau în reparație"
											>+{r.units_out}</span
										>
									{/if}
									{#if r.units_total === 0}<span class="gol">nicio bucată</span>{/if}
								</span>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	<p class="numar">
		{rezultate.length}
		{rezultate.length === 1 ? 'articol' : 'articole'}{#if cautare}
			din {randuri.length}{/if}
	</p>
{/if}

<style>
	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--sp-4);
		margin-bottom: var(--sp-5);
	}

	.sub {
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		margin-top: var(--sp-1);
	}

	.bara {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--sp-3);
		margin-bottom: var(--sp-4);
	}

	.cauta {
		position: relative;
		flex: 1 1 320px;
		min-width: 240px;
		display: flex;
	}

	.cauta input {
		width: 100%;
		height: 34px;
		padding: 0 2.25rem 0 var(--sp-3);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
		transition: border-color var(--t-fast);
	}

	.cauta input::placeholder {
		color: var(--c-text-faint);
	}

	.cauta input:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.cauta input:focus + kbd {
		opacity: 0;
	}

	kbd {
		position: absolute;
		right: var(--sp-2);
		top: 50%;
		transform: translateY(-50%);
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
		background: var(--c-surface-2);
		border: 1px solid var(--c-border);
		border-radius: var(--r-sm);
		padding: 1px 5px;
		pointer-events: none;
		transition: opacity var(--t-fast);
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
		transition:
			background var(--t-fast),
			color var(--t-fast);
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
		position: sticky;
		top: 0;
		z-index: 1;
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

	tbody tr {
		position: relative;
		transition: background var(--t-fast);
	}

	tbody tr:hover {
		background: var(--c-surface-hover);
	}

	tbody tr:focus-within {
		background: var(--c-surface-hover);
	}

	/* Randul intreg e o tinta de click, dar linkul real e in prima celula —
	   asa navigarea de la tastatura si click-dreapta "deschide in fereastra noua"
	   functioneaza normal, spre deosebire de un onclick pe <tr>. */
	.link-rand {
		font-family: var(--font-mono);
		font-weight: var(--fw-medium);
		color: var(--c-text);
	}

	.link-rand::after {
		content: '';
		position: absolute;
		inset: 0;
	}

	.link-rand:hover {
		color: var(--c-accent);
		text-decoration: none;
	}

	.c-cod {
		width: 1%;
		white-space: nowrap;
	}

	.c-poza {
		width: 1%;
		padding-right: 0;
	}

	.mini {
		display: block;
		width: 34px;
		height: 34px;
		border-radius: var(--r-sm);
		object-fit: cover;
		background: var(--c-surface-2);
	}

	.mini.goala {
		border: 1px dashed var(--c-border);
		background: transparent;
	}

	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	.nume {
		min-width: 200px;
	}

	.prod {
		color: var(--c-text-muted);
		margin-left: var(--sp-2);
		font-size: var(--fs-xs);
	}

	.c-cat,
	.detalii {
		color: var(--c-text-muted);
		white-space: nowrap;
	}

	.c-atr {
		white-space: nowrap;
	}

	.uni {
		color: var(--c-text-muted);
		font-size: var(--fs-xs);
		margin-left: 2px;
	}

	.c-buc {
		width: 1%;
		white-space: nowrap;
		text-align: right;
	}

	.bucati {
		display: inline-flex;
		align-items: baseline;
		gap: var(--sp-2);
	}

	.ok {
		font-weight: var(--fw-semibold);
	}

	.out {
		color: var(--c-warn);
		font-size: var(--fs-xs);
	}

	.gol,
	.fara-bucati .ok {
		color: var(--c-text-faint);
		font-weight: var(--fw-normal);
		font-size: var(--fs-xs);
	}

	.stoc.sub-prag {
		color: var(--c-danger);
		font-weight: var(--fw-semibold);
	}

	.numar {
		margin-top: var(--sp-3);
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
	}

	.schelet {
		display: flex;
		flex-direction: column;
	}

	.linie {
		height: 37px;
		border-bottom: 1px solid var(--c-border);
		background: linear-gradient(
			90deg,
			var(--c-surface) 0%,
			var(--c-surface-2) 50%,
			var(--c-surface) 100%
		);
		background-size: 200% 100%;
		animation: shimmer 1.4s ease-in-out infinite;
	}

	.linie:last-child {
		border-bottom: 0;
	}

	@keyframes shimmer {
		to {
			background-position: -200% 0;
		}
	}

	.eroare {
		background: var(--c-danger-soft);
		border: 1px solid var(--c-danger);
		border-radius: var(--r-lg);
		padding: var(--sp-4);
		color: var(--c-text);
	}

	.eroare pre {
		white-space: pre-wrap;
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		margin: var(--sp-2) 0 0;
		user-select: text;
	}

	@media (prefers-reduced-motion: reduce) {
		.linie {
			animation: none;
			background: var(--c-surface-2);
		}
	}
</style>
