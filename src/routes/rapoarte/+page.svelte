<script lang="ts">
	import { onMount } from 'svelte';
	import BareOrizontale, { type RandBara } from '../../components/BareOrizontale.svelte';
	import Button from '../../components/Button.svelte';
	import ColoaneTimp from '../../components/ColoaneTimp.svelte';
	import EmptyState from '../../components/EmptyState.svelte';
	import WearBar from '../../components/WearBar.svelte';
	import { culoare } from '$lib/paleta';
	import {
		azi,
		construiesteCSV,
		consumScule,
		granularitatePentru,
		intervalPentru,
		peCategorie,
		PERIOADE,
		pePiesa,
		randuriExport,
		serieTimp,
		sumar,
		zileIntre,
		type CheiePerioada,
		type ConsumScula,
		type Interval,
		type Punct,
		type RandCategorie,
		type RandPiesa,
		type Sumar
	} from '$lib/rapoarte';

	let perioada = $state<CheiePerioada | 'custom'>('luna');
	let iv = $state<Interval>(intervalPentru('luna'));

	let s = $state<Sumar | null>(null);
	let puncte = $state<Punct[]>([]);
	let categorii = $state<RandCategorie[]>([]);
	let piese = $state<RandPiesa[]>([]);
	let scule = $state<ConsumScula[]>([]);

	let incarc = $state(true);
	let reincarc = $state(false);
	let eroare = $state('');
	let mesaj = $state('');
	let vedereTabel = $state(false);
	let export_ = $state(false);

	const gran = $derived(granularitatePentru(iv));
	const numeGran = $derived(gran === 'zi' ? 'zi' : gran === 'saptamana' ? 'săptămână' : 'lună');
	const areDate = $derived((s?.total ?? 0) > 0);

	const bareCategorii = $derived<RandBara[]>(
		categorii.map((c) => ({
			cheie: c.id,
			eticheta: c.nume,
			valoare: c.total,
			// culoarea urmează categoria, nu poziția în clasament: dacă filtrezi,
			// supraviețuitoarele nu se recolorează
			culoare: culoare(c.culoare)
		}))
	);

	const barePiese = $derived<RandBara[]>(
		piese.map((p) => ({
			cheie: p.id,
			eticheta: p.cod,
			sub: p.nume,
			valoare: p.total
		}))
	);

	async function incarca(primaData = false) {
		if (primaData) incarc = true;
		else reincarc = true;
		eroare = '';
		try {
			const g = granularitatePentru(iv);
			[s, puncte, categorii, piese, scule] = await Promise.all([
				sumar(iv),
				serieTimp(iv, g),
				peCategorie(iv),
				pePiesa(iv, 12),
				consumScule(iv)
			]);
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			incarc = false;
			reincarc = false;
		}
	}

	onMount(() => incarca(true));

	function alegePerioada(cheie: CheiePerioada) {
		perioada = cheie;
		iv = intervalPentru(cheie);
		incarca();
	}

	function schimbaData() {
		perioada = 'custom';
		if (iv.de_la > iv.pana_la) iv = { ...iv, pana_la: iv.de_la };
		incarca();
	}

	function anunta(t: string) {
		mesaj = t;
		setTimeout(() => (mesaj = ''), 5000);
	}

	async function exporta() {
		export_ = true;
		try {
			const randuri = await randuriExport(iv);
			if (randuri.length === 0) {
				anunta('Nu e nimic de exportat în perioada asta.');
				return;
			}
			const { invoke } = await import('@tauri-apps/api/core');
			const cale = await invoke<string>('exporta_fisier', {
				nume: `productie-${iv.de_la}_${iv.pana_la}.csv`,
				continut: construiesteCSV(randuri)
			});
			anunta(`Exportat: ${cale}`);
		} catch (e) {
			eroare = `Exportul a eșuat: ${e instanceof Error ? e.message : String(e)}`;
		} finally {
			export_ = false;
		}
	}

	function fmt(n: number): string {
		return Math.round(n).toLocaleString('ro-RO');
	}

	function fmtZecimal(n: number): string {
		return n.toLocaleString('ro-RO', { maximumFractionDigits: 1 });
	}

	function dataRO(zi: string): string {
		return new Date(`${zi}T00:00:00`).toLocaleDateString('ro-RO', {
			day: 'numeric',
			month: 'long'
		});
	}
</script>

<header class="head">
	<div>
		<h1>Rapoarte</h1>
		<p class="sub">Ce a ieșit din atelier.</p>
	</div>
</header>

<!-- Un singur rând de filtre, deasupra a tot ce filtrează. Niciun grafic
     nu-și are propriul selector. -->
<div class="filtre">
	<div class="perioade" role="tablist" aria-label="Perioadă">
		{#each PERIOADE as p (p.cheie)}
			<button
				role="tab"
				aria-selected={perioada === p.cheie}
				class:activ={perioada === p.cheie}
				onclick={() => alegePerioada(p.cheie)}
			>
				{p.eticheta}
			</button>
		{/each}
	</div>

	<div class="custom">
		<input type="date" bind:value={iv.de_la} onchange={schimbaData} max={azi()} aria-label="De la" />
		<span aria-hidden="true">→</span>
		<input
			type="date"
			bind:value={iv.pana_la}
			onchange={schimbaData}
			max={azi()}
			aria-label="Până la"
		/>
	</div>

	<div class="dreapta">
		<Button onclick={() => (vedereTabel = !vedereTabel)}>
			{vedereTabel ? 'Vezi graficele' : 'Vezi tabelul'}
		</Button>
		<Button variant="primary" onclick={exporta} loading={export_} disabled={!areDate}>
			Export CSV
		</Button>
	</div>
</div>

{#if mesaj}<p class="alerta buna" role="status">{mesaj}</p>{/if}
{#if eroare}
	<p class="alerta rea" role="alert">
		{eroare}
		<button class="inchide" onclick={() => (eroare = '')} aria-label="Închide">✕</button>
	</p>
{/if}

{#if incarc}
	<p class="stare">Se încarcă…</p>
{:else if !areDate}
	<div class="panou">
		<EmptyState
			title="Nimic produs în perioada asta"
			description="Rapoartele se construiesc din jurnalul zilnic de producție. După câteva săptămâni de notat, aici vei vedea ce piese duc greul și cum variază producția."
		>
			{#snippet action()}
				<Button variant="primary" href="/productie">Notează producția</Button>
			{/snippet}
		</EmptyState>
	</div>
{:else if s}
	<!-- O singură cifră mare pe ecran, restul o susțin -->
	<section class="sumar">
		<div class="erou">
			<p class="e-eticheta">Total produs</p>
			<p class="e-valoare">{fmt(s.total)}</p>
			<p class="e-detaliu">
				bucăți, în {zileIntre(iv.de_la, iv.pana_la)} zile calendaristice
			</p>
		</div>

		<div class="fise">
			<div class="fisa">
				<p class="f-eticheta">Zile cu producție</p>
				<p class="f-valoare">{s.zile_cu_productie}</p>
			</div>
			<div class="fisa">
				<p class="f-eticheta">Medie pe zi lucrată</p>
				<p class="f-valoare">{fmtZecimal(s.medie_pe_zi_lucrata)}</p>
			</div>
			<div class="fisa">
				<p class="f-eticheta">Cea mai bună zi</p>
				<p class="f-valoare">{fmt(s.varf_cantitate)}</p>
				{#if s.varf_zi}<p class="f-detaliu">{dataRO(s.varf_zi)}</p>{/if}
			</div>
			<div class="fisa">
				<p class="f-eticheta">Zile închise fără producție</p>
				<p class="f-valoare">{s.zile_inchise}</p>
			</div>
		</div>
	</section>

	{#if vedereTabel}
		<section class="panou">
			<h2>Producție pe {numeGran}</h2>
			<div class="tabel-wrap">
				<table>
					<thead>
						<tr><th>Perioadă</th><th class="c-num">Bucăți</th></tr>
					</thead>
					<tbody>
						{#each puncte.filter((p) => p.total > 0) as p (p.cheie)}
							<tr>
								<td class="mono">{p.cheie}</td>
								<td class="c-num num">{fmt(p.total)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<section class="panou">
			<h2>Pe piesă</h2>
			<div class="tabel-wrap">
				<table>
					<thead>
						<tr><th>Cod</th><th>Denumire</th><th>Categorie</th><th class="c-num">Bucăți</th></tr>
					</thead>
					<tbody>
						{#each piese as p (p.id)}
							<tr>
								<td class="mono">{p.cod}</td>
								<td>{p.nume}</td>
								<td class="moale">{p.categorie}</td>
								<td class="c-num num">{fmt(p.total)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>
	{:else}
		<section class="panou">
			<div class="cap-panou">
				<h2>Producție pe {numeGran}</h2>
				<span class="nota-cap">
					{#if gran !== 'zi'}Intervalul e lung, deci datele se adună pe {numeGran}.{/if}
				</span>
			</div>
			<ColoaneTimp {puncte} palid={reincarc} />
		</section>

		<div class="doua">
			<section class="panou">
				<h2>Pe categorie</h2>
				<BareOrizontale
					randuri={bareCategorii}
					palid={reincarc}
					gol="Nicio categorie cu producție în perioada asta."
				/>
			</section>

			<section class="panou">
				<h2>Cele mai produse piese</h2>
				<BareOrizontale
					randuri={barePiese}
					palid={reincarc}
					gol="Nicio piesă produsă în perioada asta."
				/>
			</section>
		</div>
	{/if}

	<section class="panou">
		<h2>Scule folosite</h2>
		{#if scule.length === 0}
			<p class="gol">
				Nicio sculă notată în perioada asta. Completează câmpul <em>sculă folosită</em> când notezi
				producția, iar aici vei vedea care scule duc greul — și dacă durata de viață pe care le-ai
				pus-o se potrivește cu realitatea.
			</p>
		{:else}
			<div class="tabel-wrap">
				<table>
					<thead>
						<tr>
							<th>Sculă</th>
							<th>Articol</th>
							<th class="c-num">Piese în perioadă</th>
							<th class="c-uz">Uzură totală</th>
						</tr>
					</thead>
					<tbody>
						{#each scule as sc (sc.unit_id)}
							<tr>
								<td class="mono">{sc.eticheta}</td>
								<td class="moale">{sc.denumire}</td>
								<td class="c-num num">{fmt(sc.piese)}</td>
								<td class="c-uz">
									<WearBar value={sc.meter_value} limit={sc.meter_limit} kind="pieces" compact />
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>
{/if}

<style>
	.head {
		margin-bottom: var(--sp-4);
	}

	.sub {
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		margin-top: var(--sp-1);
	}

	.filtre {
		display: flex;
		align-items: center;
		gap: var(--sp-3);
		flex-wrap: wrap;
		margin-bottom: var(--sp-4);
		padding-bottom: var(--sp-4);
		border-bottom: 1px solid var(--c-border);
	}

	.perioade {
		display: flex;
		flex-wrap: wrap;
		gap: 2px;
		background: var(--c-surface-2);
		border-radius: var(--r-md);
		padding: 2px;
	}

	.perioade button {
		border: 0;
		background: transparent;
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		padding: var(--sp-1) var(--sp-3);
		border-radius: var(--r-sm);
		cursor: pointer;
		white-space: nowrap;
	}

	.perioade button:hover {
		color: var(--c-text);
	}

	.perioade button.activ {
		background: var(--c-surface);
		color: var(--c-text);
		font-weight: var(--fw-medium);
		box-shadow: var(--shadow-sm);
	}

	.custom {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		color: var(--c-text-faint);
		font-size: var(--fs-sm);
	}

	.custom input {
		height: 30px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
	}

	.custom input:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.dreapta {
		margin-left: auto;
		display: flex;
		gap: var(--sp-2);
	}

	.sumar {
		display: flex;
		gap: var(--sp-5);
		align-items: flex-start;
		flex-wrap: wrap;
		margin-bottom: var(--sp-4);
	}

	.erou {
		min-width: 180px;
	}

	.e-eticheta,
	.f-eticheta {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	/* cifra mare: aceeași fontă ca restul, cifre proporționale — `tabular-nums`
	   ar face-o să pară rărită la dimensiuni mari */
	.e-valoare {
		font-size: 3rem;
		font-weight: var(--fw-semibold);
		line-height: 1.05;
		margin-top: var(--sp-1);
	}

	.e-detaliu {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
	}

	.fise {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
		gap: var(--sp-4) var(--sp-5);
		flex: 1;
		min-width: 260px;
		padding-top: var(--sp-2);
	}

	.f-valoare {
		font-size: var(--fs-xl);
		font-weight: var(--fw-semibold);
		margin-top: 2px;
	}

	.f-detaliu {
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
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
		margin-bottom: var(--sp-4);
	}

	.cap-panou {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--sp-3);
		flex-wrap: wrap;
	}

	.cap-panou h2 {
		margin-bottom: var(--sp-4);
	}

	.nota-cap {
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
	}

	.doua {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
		gap: var(--sp-4);
	}

	.doua .panou {
		margin-bottom: var(--sp-4);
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

	.mono {
		font-family: var(--font-mono);
		font-weight: var(--fw-medium);
	}

	.moale {
		color: var(--c-text-muted);
	}

	.c-num {
		text-align: right;
		white-space: nowrap;
		width: 1%;
	}

	.c-uz {
		width: 170px;
	}

	.gol {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		max-width: 72ch;
		text-wrap: pretty;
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
</style>
