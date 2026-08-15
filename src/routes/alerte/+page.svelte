<script lang="ts">
	import { onMount } from 'svelte';
	import Button from '../../components/Button.svelte';
	import EmptyState from '../../components/EmptyState.svelte';
	import {
		amana,
		deCand,
		linkPentru,
		listActive,
		listRezolvate,
		marcheazaToateVazute,
		marcheazaVazuta,
		reactiveaza,
		reimprospateazaBadge,
		SEVERITATE_ETICHETA,
		SEVERITATE_SEMN,
		SURSA_ETICHETA,
		verificaAcum,
		type Alert
	} from '$lib/alerte';

	let active = $state<Alert[]>([]);
	let rezolvate = $state<Alert[]>([]);
	let incarc = $state(true);
	let verific = $state(false);
	let eroare = $state('');
	let mesaj = $state('');
	let amanMeniu = $state<number | null>(null);

	const nesnoozate = $derived(active.filter((a) => a.status !== 'amanata'));
	const amanate = $derived(active.filter((a) => a.status === 'amanata'));
	const noi = $derived(active.filter((a) => a.status === 'noua').length);

	const OPTIUNI_AMANARE = [
		{ ore: 1, eticheta: 'o oră' },
		{ ore: 4, eticheta: '4 ore' },
		{ ore: 24, eticheta: 'până mâine' },
		{ ore: 24 * 7, eticheta: 'o săptămână' }
	];

	async function incarca() {
		try {
			[active, rezolvate] = await Promise.all([listActive(), listRezolvate(20)]);
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			incarc = false;
		}
	}

	onMount(incarca);

	function anunta(t: string) {
		mesaj = t;
		setTimeout(() => (mesaj = ''), 3500);
	}

	async function ruleazaVerificarea() {
		verific = true;
		eroare = '';
		try {
			const n = await verificaAcum();
			anunta(n === 0 ? 'Verificat. Nimic de rezolvat.' : `Verificat. ${n} alerte active.`);
			await incarca();
		} catch (e) {
			eroare = `Verificarea a eșuat: ${e instanceof Error ? e.message : String(e)}`;
		} finally {
			verific = false;
		}
	}

	async function toateVazute() {
		await marcheazaToateVazute();
		await incarca();
		await reimprospateazaBadge();
	}

	async function vazuta(a: Alert) {
		await marcheazaVazuta(a.id);
		await incarca();
		await reimprospateazaBadge();
	}

	async function amanaAlerta(a: Alert, ore: number) {
		await amana(a.id, ore);
		amanMeniu = null;
		anunta(`„${a.title}" revine mai târziu.`);
		await incarca();
		await reimprospateazaBadge();
	}

	async function reactiveazaAlerta(a: Alert) {
		await reactiveaza(a.id);
		await incarca();
		await reimprospateazaBadge();
	}
</script>

<header class="head">
	<div>
		<h1>Alerte</h1>
		<p class="sub">
			Tot ce e scadent. Motorul rulează în fundal, independent de fereastră — de aceea te poate
			anunța și când aplicația e închisă în bara de sistem.
		</p>
	</div>
	<div class="actiuni-cap">
		{#if noi > 0}
			<Button onclick={toateVazute}>Marchează toate ca văzute</Button>
		{/if}
		<Button variant="primary" onclick={ruleazaVerificarea} loading={verific}>Verifică acum</Button>
	</div>
</header>

{#if mesaj}<p class="alerta buna" role="status">{mesaj}</p>{/if}
{#if eroare}
	<p class="alerta rea" role="alert">
		{eroare}
		<button class="inchide" onclick={() => (eroare = '')} aria-label="Închide">✕</button>
	</p>
{/if}

{#if incarc}
	<p class="stare">Se încarcă…</p>
{:else if active.length === 0}
	<div class="panou">
		<EmptyState
			title="Nimic de rezolvat"
			description="Nicio sculă la limită, nicio mentenanță scadentă, niciun termen depășit. Aplicația verifică singură la fiecare 15 minute — nu trebuie să intri aici ca să afli."
		/>
	</div>
{:else}
	{#if nesnoozate.length > 0}
		<ul class="lista">
			{#each nesnoozate as a (a.id)}
				<li class="alerta-rand {a.severity}" class:noua={a.status === 'noua'}>
					<span class="semn" aria-hidden="true">{SEVERITATE_SEMN[a.severity]}</span>

					<div class="continut">
						<div class="linie-sus">
							<a href={linkPentru(a)} class="titlu">{a.title}</a>
							{#if a.status === 'noua'}<span class="punct-nou" title="Nouă"></span>{/if}
						</div>
						{#if a.body}<p class="corp">{a.body}</p>{/if}
						<p class="meta">
							<span class="sursa">{SURSA_ETICHETA[a.source_type] ?? a.source_type}</span>
							<span class="sev">{SEVERITATE_ETICHETA[a.severity]}</span>
							<span>{deCand(a.first_raised_at)}</span>
						</p>
					</div>

					<div class="unelte">
						{#if amanMeniu === a.id}
							<div class="amanare">
								<span class="am-titlu">Amână</span>
								{#each OPTIUNI_AMANARE as o (o.ore)}
									<button onclick={() => amanaAlerta(a, o.ore)}>{o.eticheta}</button>
								{/each}
								<button class="renunt" onclick={() => (amanMeniu = null)}>renunță</button>
							</div>
						{:else}
							{#if a.status === 'noua'}
								<Button size="sm" variant="ghost" onclick={() => vazuta(a)}>Am văzut</Button>
							{/if}
							<Button size="sm" onclick={() => (amanMeniu = a.id)}>Amână</Button>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	{/if}

	{#if amanate.length > 0}
		<section class="amanate">
			<h2>Amânate</h2>
			<ul class="lista subtire">
				{#each amanate as a (a.id)}
					<li class="alerta-rand amanata">
						<span class="semn" aria-hidden="true">{SEVERITATE_SEMN[a.severity]}</span>
						<div class="continut">
							<span class="titlu-mic">{a.title}</span>
							<p class="meta">
								revine pe {a.snooze_until?.slice(0, 16) ?? '—'}
							</p>
						</div>
						<div class="unelte">
							<Button size="sm" variant="ghost" onclick={() => reactiveazaAlerta(a)}>
								Adu înapoi
							</Button>
						</div>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
{/if}

{#if rezolvate.length > 0}
	<details class="rezolvate">
		<summary>Rezolvate recent ({rezolvate.length})</summary>
		<ul>
			{#each rezolvate as a (a.id)}
				<li>
					<span class="r-titlu">{a.title}</span>
					<span class="r-data">{a.resolved_at?.slice(0, 16) ?? ''}</span>
				</li>
			{/each}
		</ul>
		<p class="nota">
			Alertele se închid singure când motivul dispare — marchezi scula ca reascuțită, bifezi
			task-ul, completezi stocul. Nu trebuie să le ștergi de mână.
		</p>
	</details>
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
		max-width: 68ch;
		text-wrap: pretty;
	}

	.actiuni-cap {
		display: flex;
		gap: var(--sp-2);
		flex: none;
	}

	.lista {
		list-style: none;
		margin: 0 0 var(--sp-4);
		padding: 0;
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		overflow: hidden;
		max-width: 900px;
	}

	.alerta-rand {
		display: flex;
		align-items: flex-start;
		gap: var(--sp-3);
		padding: var(--sp-3);
		border-bottom: 1px solid var(--c-border);
	}

	.alerta-rand:last-child {
		border-bottom: 0;
	}

	.alerta-rand:hover {
		background: var(--c-surface-hover);
	}

	/* Severitatea se vede prin semn SI prin culoare, niciodata doar prin culoare. */
	.semn {
		flex: none;
		font-size: 11px;
		line-height: 1.5;
		width: 14px;
		text-align: center;
	}

	.critic .semn {
		color: var(--c-danger);
	}

	.avertisment .semn {
		color: var(--c-warn);
	}

	.info .semn {
		color: var(--c-info);
	}

	.continut {
		flex: 1;
		min-width: 0;
	}

	.linie-sus {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
	}

	.titlu {
		font-size: var(--fs-md);
		font-weight: var(--fw-medium);
		color: var(--c-text);
	}

	.titlu:hover {
		color: var(--c-accent);
		text-decoration: none;
	}

	.titlu-mic {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
	}

	.punct-nou {
		width: 6px;
		height: 6px;
		border-radius: var(--r-full);
		background: var(--c-accent);
		flex: none;
	}

	.corp {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		margin-top: 2px;
		text-wrap: pretty;
	}

	.meta {
		display: flex;
		gap: var(--sp-3);
		flex-wrap: wrap;
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
		margin-top: var(--sp-2);
	}

	.sursa {
		background: var(--c-surface-2);
		border-radius: var(--r-full);
		padding: 1px var(--sp-2);
	}

	.critic .sev {
		color: var(--c-danger);
		font-weight: var(--fw-medium);
	}

	.avertisment .sev {
		color: var(--c-warn);
	}

	.unelte {
		flex: none;
		display: flex;
		align-items: center;
		gap: var(--sp-2);
	}

	.amanare {
		display: flex;
		align-items: center;
		gap: var(--sp-1);
		flex-wrap: wrap;
		background: var(--c-surface-2);
		border: 1px solid var(--c-border);
		border-radius: var(--r-md);
		padding: var(--sp-1) var(--sp-2);
	}

	.am-titlu {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		margin-right: var(--sp-1);
	}

	.amanare button {
		border: 0;
		background: transparent;
		color: var(--c-accent);
		font-size: var(--fs-xs);
		padding: 2px var(--sp-2);
		border-radius: var(--r-sm);
		cursor: pointer;
		white-space: nowrap;
	}

	.amanare button:hover {
		background: var(--c-accent-soft);
	}

	.amanare .renunt {
		color: var(--c-text-faint);
	}

	.amanata {
		opacity: 0.7;
	}

	.amanate h2 {
		font-size: var(--fs-xs);
		font-weight: var(--fw-semibold);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--c-text-muted);
		margin-bottom: var(--sp-2);
	}

	.subtire .alerta-rand {
		padding: var(--sp-2) var(--sp-3);
		align-items: center;
	}

	.panou {
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		padding: var(--sp-4);
		max-width: 900px;
	}

	.rezolvate {
		max-width: 900px;
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		padding: var(--sp-3) var(--sp-4);
		margin-top: var(--sp-4);
	}

	.rezolvate summary {
		cursor: pointer;
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
	}

	.rezolvate ul {
		list-style: none;
		margin: var(--sp-3) 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--sp-1);
	}

	.rezolvate li {
		display: flex;
		justify-content: space-between;
		gap: var(--sp-3);
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
	}

	.r-titlu {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.r-data {
		font-family: var(--font-mono);
		color: var(--c-text-faint);
		flex: none;
	}

	.nota {
		margin-top: var(--sp-3);
		padding-top: var(--sp-3);
		border-top: 1px solid var(--c-border);
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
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
		max-width: 900px;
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
