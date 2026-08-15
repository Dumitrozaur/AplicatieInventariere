<script lang="ts">
	import { onMount } from 'svelte';
	import Button from '../components/Button.svelte';
	import {
		alerteActive,
		cifre,
		miscariRecente,
		stocScazut,
		uzuraApropiata,
		type AlertaScurta,
		type Cifre,
		type Miscare,
		type RandStoc,
		type UzuraScula
	} from '$lib/panou';
	import { deCand, linkPentru, SEVERITATE_SEMN } from '$lib/alerte';
	import { getZiua, listProductionForDate } from '$lib/productie';
	import { today, UNIT_STATUS_LABEL, type ProductionDay } from '$lib/types';

	let c = $state<Cifre | null>(null);
	let stoc = $state<RandStoc[]>([]);
	let alerte = $state<AlertaScurta[]>([]);
	let uzura = $state<UzuraScula[]>([]);
	let miscari = $state<Miscare[]>([]);
	let ziua = $state<ProductionDay | null>(null);
	let produsAzi = $state(0);

	let incarc = $state(true);
	let eroare = $state('');

	const dataLunga = new Date().toLocaleDateString('ro-RO', {
		weekday: 'long',
		day: 'numeric',
		month: 'long'
	});

	const productieNenotata = $derived(produsAzi === 0 && ziua?.status !== 'nimic_produs');

	onMount(async () => {
		try {
			const azi = today();
			const [cf, st, al, uz, mi, zi, randuriAzi] = await Promise.all([
				cifre(),
				stocScazut(6),
				alerteActive(5),
				uzuraApropiata(5),
				miscariRecente(6),
				getZiua(azi),
				listProductionForDate(azi)
			]);
			c = cf;
			stoc = st;
			alerte = al;
			uzura = uz;
			miscari = mi;
			ziua = zi;
			produsAzi = randuriAzi.reduce((s, r) => s + r.qty, 0);
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			incarc = false;
		}
	});

	function fmt(n: number): string {
		return n.toLocaleString('ro-RO');
	}

	function procent(v: number, lim: number): number {
		return lim > 0 ? Math.min(100, Math.round((v / lim) * 100)) : 0;
	}

	function nivel(v: number, lim: number): 'ok' | 'warn' | 'critic' {
		const r = lim > 0 ? v / lim : 0;
		return r >= 1 ? 'critic' : r >= 0.8 ? 'warn' : 'ok';
	}

	function ora(moment: string): string {
		return moment.length >= 16 ? moment.slice(11, 16) : moment.slice(0, 10);
	}
</script>

<p class="supra-titlu">ATELIER · {dataLunga.toUpperCase()}</p>
<div class="cap">
	<h1>Panou de control</h1>
	{#if productieNenotata && !incarc}
		<Button variant="primary" href="/productie">Notează producția de azi</Button>
	{/if}
</div>

{#if eroare}
	<p class="alerta rea" role="alert">{eroare}</p>
{:else if incarc}
	<p class="stare">Se încarcă…</p>
{:else if c}
	<!-- ---------- fișe de sumar ---------- -->
	<section class="fise">
		<div class="fisa">
			<p class="f-eticheta">Articole în inventar</p>
			<p class="f-cifra">{fmt(c.articole)}</p>
			<p class="f-detaliu">
				{#if c.articole_noi_7z > 0}+{c.articole_noi_7z} în ultimele 7 zile{:else}neschimbat săptămâna
					asta{/if}
			</p>
		</div>

		<div class="fisa" class:atentie={c.stoc_scazut > 0}>
			<p class="f-eticheta">Stoc scăzut</p>
			<p class="f-cifra">{fmt(c.stoc_scazut)}</p>
			<p class="f-detaliu">
				{#if c.stoc_epuizat > 0}{c.stoc_epuizat} complet epuizate{:else}sub pragul minim{/if}
			</p>
		</div>

		<div class="fisa" class:critic={c.alerte_critice > 0}>
			<p class="f-eticheta">Alerte active</p>
			<p class="f-cifra">{fmt(c.alerte_total)}</p>
			<p class="f-detaliu">
				{#if c.alerte_critice > 0}{c.alerte_critice} critice{:else}niciuna critică{/if}
			</p>
		</div>

		<div class="fisa">
			<p class="f-eticheta">Scule scoase din uz</p>
			<p class="f-cifra">{fmt(c.scule_scoase)}</p>
			<p class="f-detaliu">
				{#if c.scule_la_reascutit > 0}{c.scule_la_reascutit} la reascuțit{:else}uzate sau în
					reparație{/if}
			</p>
		</div>
	</section>

	<div class="coloane">
		<!-- ---------- stânga ---------- -->
		<div class="stanga">
			<section class="panou">
				<div class="p-cap">
					<h2>Stoc scăzut — de recomandat</h2>
					<a class="p-link" href="/inventar">VEZI TOATE</a>
				</div>

				{#if stoc.length === 0}
					<p class="gol">
						Niciun consumabil sub prag. Pragurile se pun pe fișa articolului, la câmpul
						<em>prag minim de stoc</em>.
					</p>
				{:else}
					<table>
						<thead>
							<tr>
								<th>Articol</th>
								<th>Cod</th>
								<th class="c-num">Stoc</th>
								<th class="c-num">Minim</th>
								<th>Categorie</th>
							</tr>
						</thead>
						<tbody>
							{#each stoc as s (s.id)}
								<tr>
									<td>
										<span class="punct" class:zero={s.stoc <= 0} aria-hidden="true"></span>
										<a href="/inventar/{s.id}">{s.nume}</a>
									</td>
									<td class="mono">{s.cod}</td>
									<td class="c-num mono critic-num">{fmt(s.stoc)} {s.unitate}</td>
									<td class="c-num mono slab">{fmt(s.minim)}</td>
									<td class="slab">{s.categorie}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				{/if}
			</section>

			<section class="panou">
				<div class="p-cap">
					<h2>Mișcări recente</h2>
					<a class="p-link" href="/rapoarte">JURNAL COMPLET</a>
				</div>

				{#if miscari.length === 0}
					<p class="gol">Nimic înregistrat încă. Aici apar producția, utilizarea sculelor și mișcările de stoc.</p>
				{:else}
					<ul class="miscari">
						{#each miscari as m, i (m.moment + i)}
							<li>
								<span class="m-ora mono">{ora(m.moment)}</span>
								<span class="m-text">{m.descriere}</span>
								<span class="m-detaliu">{m.detaliu ?? ''}</span>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		</div>

		<!-- ---------- dreapta ---------- -->
		<div class="dreapta">
			<!-- Singurul panou inversat din ecran. Are voie să strige fiindcă
			     e singurul lucru care cere o decizie acum. -->
			<section class="panou invers">
				<div class="p-cap">
					<h2 class="h-invers">Alerte active</h2>
					{#if c.alerte_total > 0}<span class="i-numar">{c.alerte_total}</span>{/if}
				</div>

				{#if alerte.length === 0}
					<p class="gol-invers">Nimic de rezolvat.</p>
				{:else}
					<ul class="lista-alerte">
						{#each alerte as a (a.id)}
							<li class={a.severity}>
								<a href={linkPentru(a)}>
									<span class="a-titlu">
										<span class="a-semn" aria-hidden="true">{SEVERITATE_SEMN[a.severity]}</span>
										{a.title}
									</span>
									<span class="a-sub">{a.body ?? deCand(a.first_raised_at)}</span>
								</a>
							</li>
						{/each}
					</ul>
					{#if c.alerte_total > alerte.length}
						<a class="a-toate" href="/alerte">
							încă {c.alerte_total - alerte.length} · vezi toate
						</a>
					{/if}
				{/if}
			</section>

			<section class="panou">
				<h2>Uzura sculelor</h2>
				{#if uzura.length === 0}
					<p class="gol">
						Nicio bucată cu durată de viață stabilită. Pune-o pe fișa articolului și contorul începe
						să conteze.
					</p>
				{:else}
					<ul class="uzuri">
						{#each uzura as u (u.id)}
							{@const p = procent(u.meter_value, u.meter_limit)}
							{@const n = nivel(u.meter_value, u.meter_limit)}
							<li>
								<div class="u-cap">
									<span class="u-nume">
										{u.eticheta}
										<span class="u-tip">· {u.denumire}</span>
									</span>
									<span class="u-cifre mono {n}">
										{fmt(Math.round(u.meter_value))} / {fmt(Math.round(u.meter_limit))}
										<span class="u-um">{u.meter_kind === 'hours' ? 'h' : 'buc'}</span>
									</span>
								</div>
								<div class="u-pista">
									<div class="u-fill {n}" style:width="{p}%"></div>
								</div>
								{#if u.status !== 'nou' && u.status !== 'in_uz'}
									<span class="u-stare">{UNIT_STATUS_LABEL[u.status]}</span>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		</div>
	</div>
{/if}

<style>
	.supra-titlu {
		font-size: var(--fs-xs);
		letter-spacing: var(--ls-eticheta);
		color: var(--c-text-faint);
		margin-bottom: var(--sp-1);
	}

	.cap {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--sp-4);
		flex-wrap: wrap;
		margin-bottom: var(--sp-5);
	}

	/* ---------- fișe ---------- */

	.fise {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
		gap: var(--sp-4);
		margin-bottom: var(--sp-4);
	}

	.fisa {
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		padding: var(--sp-4);
		box-shadow: var(--shadow-sm);
	}

	.f-eticheta {
		font-size: 10px;
		text-transform: uppercase;
		letter-spacing: var(--ls-eticheta);
		color: var(--c-text-muted);
	}

	/* cifra mare poartă serifa temei; cifre proporționale, nu tabulare —
	   la dimensiunea asta tabularele arată rărite */
	.f-cifra {
		font-family: var(--font-titlu);
		font-size: 2.25rem;
		line-height: 1.1;
		margin: var(--sp-2) 0 var(--sp-1);
	}

	.fisa.atentie .f-cifra {
		color: var(--c-warn);
	}

	.fisa.critic .f-cifra {
		color: var(--c-danger);
	}

	.f-detaliu {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
	}

	/* ---------- așezare ---------- */

	.coloane {
		display: grid;
		grid-template-columns: minmax(0, 1.55fr) minmax(280px, 1fr);
		gap: var(--sp-4);
		align-items: start;
	}

	@media (max-width: 1150px) {
		.coloane {
			grid-template-columns: 1fr;
		}
	}

	.stanga,
	.dreapta {
		display: flex;
		flex-direction: column;
		gap: var(--sp-4);
		min-width: 0;
	}

	.panou {
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		padding: var(--sp-4);
		box-shadow: var(--shadow-sm);
	}

	.p-cap {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--sp-3);
		margin-bottom: var(--sp-3);
	}

	.p-link {
		font-size: 10px;
		letter-spacing: var(--ls-eticheta);
		color: var(--c-text-faint);
	}

	.p-link:hover {
		color: var(--c-accent);
		text-decoration: none;
	}

	/* ---------- tabel ---------- */

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--fs-sm);
	}

	thead th {
		text-align: left;
		font-weight: var(--fw-normal);
		font-size: 10px;
		text-transform: uppercase;
		letter-spacing: var(--ls-eticheta);
		color: var(--c-text-faint);
		padding: 0 var(--sp-3) var(--sp-2);
		border-bottom: 1px solid var(--c-border);
		white-space: nowrap;
	}

	tbody td {
		padding: var(--sp-2) var(--sp-3);
		border-bottom: 1px solid var(--c-border);
	}

	tbody tr:last-child td {
		border-bottom: 0;
	}

	tbody tr:hover {
		background: var(--c-surface-hover);
	}

	.punct {
		display: inline-block;
		width: 5px;
		height: 5px;
		border-radius: var(--r-full);
		background: var(--c-warn);
		margin-right: var(--sp-2);
		vertical-align: middle;
	}

	.punct.zero {
		background: var(--c-danger);
	}

	.mono {
		font-family: var(--font-mono);
	}

	.c-num {
		text-align: right;
		white-space: nowrap;
		width: 1%;
	}

	.critic-num {
		color: var(--c-danger);
		font-weight: var(--fw-semibold);
	}

	.slab {
		color: var(--c-text-muted);
	}

	tbody a {
		color: var(--c-text);
	}

	tbody a:hover {
		color: var(--c-accent);
		text-decoration: none;
	}

	/* ---------- panoul inversat ---------- */

	.invers {
		background: var(--c-invers-bg);
		border-color: var(--c-invers-border);
		color: var(--c-invers-text);
	}

	.h-invers {
		color: var(--c-invers-muted);
	}

	.i-numar {
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		color: var(--c-invers-accent);
	}

	.lista-alerte {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.lista-alerte li {
		border-top: 1px solid var(--c-invers-border);
	}

	.lista-alerte li:first-child {
		border-top: 0;
	}

	.lista-alerte a {
		display: block;
		padding: var(--sp-2) 0 var(--sp-2) var(--sp-3);
		color: var(--c-invers-text);
		position: relative;
	}

	/* linia colorată din stânga marchează severitatea; semnul de lângă titlu
	   o spune și fără culoare */
	.lista-alerte a::before {
		content: '';
		position: absolute;
		left: 0;
		top: var(--sp-2);
		bottom: var(--sp-2);
		width: 2px;
		border-radius: var(--r-full);
		background: var(--c-invers-muted);
	}

	.lista-alerte .critic a::before {
		background: var(--c-danger);
	}

	.lista-alerte .avertisment a::before {
		background: var(--c-invers-accent);
	}

	.lista-alerte a:hover {
		text-decoration: none;
		background: var(--c-invers-2);
	}

	.a-titlu {
		display: block;
		font-size: var(--fs-sm);
		font-weight: var(--fw-medium);
	}

	.a-semn {
		font-size: 9px;
		margin-right: 3px;
	}

	.critic .a-semn {
		color: var(--c-danger);
	}

	.avertisment .a-semn {
		color: var(--c-invers-accent);
	}

	.a-sub {
		display: block;
		font-size: 10px;
		text-transform: uppercase;
		letter-spacing: var(--ls-eticheta);
		color: var(--c-invers-muted);
		margin-top: 2px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.a-toate {
		display: block;
		margin-top: var(--sp-3);
		padding-top: var(--sp-3);
		border-top: 1px solid var(--c-invers-border);
		font-size: var(--fs-xs);
		color: var(--c-invers-accent);
	}

	.gol-invers {
		font-size: var(--fs-sm);
		color: var(--c-invers-muted);
	}

	/* ---------- uzură ---------- */

	.uzuri {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--sp-3);
	}

	.u-cap {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--sp-3);
	}

	.u-nume {
		font-size: var(--fs-sm);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-width: 0;
	}

	.u-tip {
		color: var(--c-text-faint);
		font-size: var(--fs-xs);
	}

	.u-cifre {
		font-size: var(--fs-xs);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		flex: none;
		color: var(--c-text-muted);
	}

	.u-cifre.warn {
		color: var(--c-warn);
	}

	.u-cifre.critic {
		color: var(--c-danger);
		font-weight: var(--fw-semibold);
	}

	.u-um {
		color: var(--c-text-faint);
	}

	.u-pista {
		height: 3px;
		background: var(--c-surface-2);
		border-radius: var(--r-full);
		margin-top: var(--sp-2);
		overflow: hidden;
	}

	.u-fill {
		height: 100%;
		border-radius: var(--r-full);
	}

	.u-fill.ok {
		background: var(--c-success);
	}
	.u-fill.warn {
		background: var(--c-warn);
	}
	.u-fill.critic {
		background: var(--c-danger);
	}

	.u-stare {
		display: inline-block;
		font-size: 10px;
		text-transform: uppercase;
		letter-spacing: var(--ls-eticheta);
		color: var(--c-text-faint);
		margin-top: var(--sp-1);
	}

	/* ---------- mișcări ---------- */

	.miscari {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.miscari li {
		display: grid;
		grid-template-columns: 48px 1fr auto;
		gap: var(--sp-3);
		align-items: baseline;
		padding: var(--sp-2) var(--sp-3);
		border-bottom: 1px solid var(--c-border);
		font-size: var(--fs-sm);
	}

	.miscari li:last-child {
		border-bottom: 0;
	}

	.m-ora {
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
	}

	.m-text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.m-detaliu {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		white-space: nowrap;
	}

	.gol {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		max-width: 62ch;
		text-wrap: pretty;
	}

	.alerta {
		padding: var(--sp-3);
		border-radius: var(--r-md);
		font-size: var(--fs-sm);
	}

	.rea {
		background: var(--c-danger-soft);
		border: 1px solid var(--c-danger);
	}

	.stare {
		color: var(--c-text-muted);
	}
</style>
