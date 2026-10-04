<script lang="ts">
	import { onMount } from 'svelte';
	import Button from '../../components/Button.svelte';
	import EmptyState from '../../components/EmptyState.svelte';
	import {
		kb,
		listPrograms,
		numaraPeStare,
		sculaText,
		STARE_LABEL,
		type ProgramRow,
		type StareProgram
	} from '$lib/programe';
	import { norm } from '$lib/inventar';

	let programe = $state<ProgramRow[]>([]);
	let contoare = $state<Record<StareProgram, number>>({ ciorna: 0, verificat: 0, scos: 0 });
	let stare = $state<StareProgram | 'toate'>('verificat');
	let caut = $state('');
	let incarc = $state(true);
	let eroare = $state('');

	/**
	 * Cautarea se face pe tot ce ai in cap cand cauti un program: numele dat de
	 * tine, numele fisierului de pe disc, scula, operatiile, proiectul. Programele
	 * se gasesc mai des dupa sculă („care era cel cu freza de 2.8?") decat dupa
	 * numele pe care l-ai pus acum trei luni.
	 */
	const afisate = $derived.by(() => {
		const q = norm(caut.trim());
		if (!q) return programe;
		const bucati = q.split(/\s+/);
		return programe.filter((p) => {
			const fan = norm(
				[
					p.name,
					p.nume_original,
					sculaText(p),
					p.scula_nr ?? '',
					p.operatii ?? '',
					p.proiect_name ?? '',
					p.masina_label ?? '',
					p.dialect ?? ''
				].join(' ')
			);
			return bucati.every((b) => fan.includes(b));
		});
	});

	async function incarca() {
		incarc = true;
		try {
			[programe, contoare] = await Promise.all([listPrograms(stare), numaraPeStare()]);
			eroare = '';
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			incarc = false;
		}
	}

	onMount(incarca);

	const total = $derived(contoare.ciorna + contoare.verificat + contoare.scos);

	async function schimbaStare(s: StareProgram | 'toate') {
		stare = s;
		await incarca();
	}
</script>

<svelte:head><title>Programe · Luthar's Inventory</title></svelte:head>

<div class="head">
	<div>
		<h1>Programe</h1>
		<p class="sub">
			{#if total === 0}
				Catalogul programelor care au undă verde pentru CNC.
			{:else}
				{contoare.verificat}
				{contoare.verificat === 1 ? 'program verificat' : 'programe verificate'}{#if contoare.ciorna > 0}, {contoare.ciorna}
					în ciornă{/if}{#if contoare.scos > 0}, {contoare.scos} scoase{/if}.
			{/if}
		</p>
	</div>
	<Button variant="primary" href="/programe/import">Importă dintr-un folder</Button>
</div>

{#if eroare}
	<div class="eroare" role="alert">{eroare}</div>
{/if}

{#if total > 0}
	<div class="bara">
		<input
			class="cauta"
			type="search"
			bind:value={caut}
			placeholder="Caută după nume, sculă, operație, proiect…"
			aria-label="Caută în programe"
		/>
		<div class="filtre" role="group" aria-label="Filtrează după stare">
			<button class:activ={stare === 'verificat'} onclick={() => schimbaStare('verificat')}>
				Verificate <span class="nr">{contoare.verificat}</span>
			</button>
			<button class:activ={stare === 'ciorna'} onclick={() => schimbaStare('ciorna')}>
				Ciorne <span class="nr">{contoare.ciorna}</span>
			</button>
			{#if contoare.scos > 0}
				<button class:activ={stare === 'scos'} onclick={() => schimbaStare('scos')}>
					Scoase <span class="nr">{contoare.scos}</span>
				</button>
			{/if}
			<button class:activ={stare === 'toate'} onclick={() => schimbaStare('toate')}>
				Toate <span class="nr">{total}</span>
			</button>
		</div>
	</div>
{/if}

{#if incarc}
	<p class="gol">Se încarcă…</p>
{:else if total === 0}
	<EmptyState
		title="Catalogul e gol"
		description="Dă-i un folder cu programe. Le citește singur — numele, scula, diametrul, adâncimea și turația ies din cod, fără să scrii nimic. Apoi bifezi doar pe cele care au undă verde."
	>
		{#snippet action()}
			<Button variant="primary" href="/programe/import">Importă dintr-un folder</Button>
		{/snippet}
	</EmptyState>
{:else if afisate.length === 0}
	<p class="gol">
		{#if caut.trim()}
			Niciun program nu se potrivește cu „{caut.trim()}”.
		{:else}
			Niciun program în starea „{stare === 'toate' ? 'toate' : STARE_LABEL[stare]}”.
		{/if}
	</p>
{:else}
	<div class="tabel-wrap">
		<table>
			<thead>
				<tr>
					<th>Program</th>
					<th>Sculă</th>
					<th class="c-nr">Adâncime</th>
					<th>Mașină</th>
					<th>Proiect</th>
					<th class="c-nr">Mărime</th>
					{#if stare === 'toate'}<th>Stare</th>{/if}
				</tr>
			</thead>
			<tbody>
				{#each afisate as p (p.id)}
					<tr>
						<td>
							<a class="link-rand" href="/programe/{p.id}">
								<span class="nume">{p.name}</span>
								<span class="fisier mono">{p.nume_original}</span>
							</a>
						</td>
						<td>
							<span class="scula">{sculaText(p)}</span>
							{#if p.scula_nr}<span class="tnr mono">{p.scula_nr}</span>{/if}
							{#if !p.citit}
								<span class="necitit" title="Antetul nu s-a putut citi din fișier">necitit</span>
							{/if}
						</td>
						<td class="c-nr num">{p.z_min !== null ? `${p.z_min} mm` : '—'}</td>
						<td class="moale">{p.masina_label ?? '—'}</td>
						<td class="moale">{p.proiect_name ?? '—'}</td>
						<td class="c-nr num moale">{kb(p.octeti)}</td>
						{#if stare === 'toate'}
							<td><span class="pastila s-{p.stare}">{STARE_LABEL[p.stare]}</span></td>
						{/if}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	{#if caut.trim() && afisate.length < programe.length}
		<p class="gol mic">{afisate.length} din {programe.length}</p>
	{/if}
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

	.bara {
		display: flex;
		gap: var(--sp-3);
		flex-wrap: wrap;
		align-items: center;
		margin-bottom: var(--sp-4);
	}

	.cauta {
		flex: 1 1 280px;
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

	.filtre button:hover {
		background: var(--c-surface-hover);
	}

	.filtre button.activ {
		border-color: var(--c-accent);
		background: var(--c-accent-soft);
		color: var(--c-accent);
		font-weight: var(--fw-medium);
	}

	.nr {
		font-variant-numeric: tabular-nums;
		opacity: 0.7;
		margin-left: 4px;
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

	.tnr {
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
		margin-left: var(--sp-2);
	}

	.necitit {
		margin-left: var(--sp-2);
		font-size: var(--fs-xs);
		color: var(--c-warn);
		font-weight: var(--fw-medium);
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

	.eroare {
		background: var(--c-danger-soft);
		border: 1px solid var(--c-danger);
		border-radius: var(--r-lg);
		padding: var(--sp-3);
		margin-bottom: var(--sp-4);
		font-size: var(--fs-sm);
	}

	.gol {
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
	}

	.gol.mic {
		margin-top: var(--sp-2);
		font-size: var(--fs-xs);
	}
</style>
