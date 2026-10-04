<script lang="ts">
	import '../styles/tokens.css';
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import { onMount, tick } from 'svelte';
	import { invoke } from '@tauri-apps/api/core';
	import { listen } from '@tauri-apps/api/event';
	import { getSetting, setSetting, select } from '$lib/db';
	import { numaraScadente } from '$lib/taskuri';

	let { children } = $props();

	let cautare = $state('');
	let inputCautare = $state<HTMLInputElement | null>(null);
	let tema = $state<'sistem' | 'light' | 'dark'>('sistem');

	// insignele din meniu: cifrele care cer atenție
	let nrAlerte = $state(0);
	let nrScadente = $state(0);

	const nav = [
		{ href: '/', label: 'Panou de control' },
		{ href: '/inventar', label: 'Inventar' },
		{ href: '/productie', label: 'Producție' },
		{ href: '/programe', label: 'Programe' },
		{ href: '/taskuri', label: 'Task-uri', insigna: () => nrScadente },
		{ href: '/alerte', label: 'Alerte', insigna: () => nrAlerte },
		{ href: '/rapoarte', label: 'Rapoarte' }
	];

	function activ(href: string, curent: string): boolean {
		return href === '/' ? curent === '/' : curent.startsWith(href);
	}

	async function incarcaInsigne() {
		try {
			const [a, s] = await Promise.all([
				select<{ n: number }>(
					"SELECT COUNT(*) AS n FROM alerts WHERE status IN ('noua','vazuta')"
				),
				numaraScadente()
			]);
			nrAlerte = a[0]?.n ?? 0;
			nrScadente = s.depasite + s.azi;
		} catch {
			// baza încă nu e disponibilă
		}
	}

	async function aplicaTema(t: typeof tema) {
		tema = t;
		await setSetting('tema', t);
		if (t === 'sistem') document.documentElement.removeAttribute('data-theme');
		else document.documentElement.setAttribute('data-theme', t);
	}

	/** Butonul din bara de sus rotește: sistem → deschis → închis → sistem. */
	function roteșteTema() {
		aplicaTema(tema === 'sistem' ? 'light' : tema === 'light' ? 'dark' : 'sistem');
	}

	const semnTema = $derived(tema === 'light' ? '☀' : tema === 'dark' ? '☾' : '◐');
	const numeTema = $derived(
		tema === 'light' ? 'Temă deschisă' : tema === 'dark' ? 'Temă închisă' : 'Ca sistemul'
	);

	function cautaGlobal(e: Event) {
		e.preventDefault();
		const q = cautare.trim();
		goto(q ? `/inventar?q=${encodeURIComponent(q)}` : '/inventar');
	}

	// „/" duce în căutare de oriunde, ca în orice unealtă în care căutarea
	// e acțiunea principală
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
			inputCautare?.blur();
		}
	}

	onMount(() => {
		(async () => {
			try {
				tema = (await getSetting('tema', 'sistem')) as typeof tema;
				if (tema === 'light' || tema === 'dark') {
					document.documentElement.setAttribute('data-theme', tema);
				}
			} catch {
				// baza încă nu e disponibilă — rămânem pe tema sistemului
			}

			await incarcaInsigne();

			// Fereastra tocmai a fost creată dintr-un click în bara de sistem?
			// Rust a lăsat ruta cerută într-o căsuță; o luăm și mergem acolo.
			try {
				const ruta = await invoke<string | null>('ruta_ceruta');
				if (ruta) await goto(ruta);
			} catch {
				// comanda lipsește doar dacă rulăm în afara Tauri
			}
			await tick();
		})();

		const opreste = listen<string>('navigheaza', (ev) => {
			if (ev.payload) goto(ev.payload);
		});

		// insignele se împrospătează periodic, ca să nu rămână în urma
		// motorului care rulează în fundal
		const ceas = setInterval(incarcaInsigne, 60_000);

		return () => {
			clearInterval(ceas);
			opreste.then((f) => f()).catch(() => {});
		};
	});

	// la fiecare schimbare de ecran, recitim cifrele: poate tocmai ai bifat ceva
	$effect(() => {
		void $page.url.pathname;
		incarcaInsigne();
	});
</script>

<svelte:window onkeydown={scurtaturi} />

<div class="app">
	<aside class="sidebar">
		<div class="marca">
			<span class="marca-semn" aria-hidden="true">◧</span>
			<span class="marca-text">
				<span class="marca-nume">LUTHAR'S</span>
				<span class="marca-sub">INVENTORY</span>
			</span>
		</div>

		<nav>
			{#each nav as item (item.href)}
				{@const esteActiv = activ(item.href, $page.url.pathname)}
				{@const n = item.insigna?.() ?? 0}
				<a href={item.href} class="nav-item" class:activ={esteActiv}>
					<span class="chip" class:aprins={esteActiv} aria-hidden="true"></span>
					<span class="nav-text">{item.label}</span>
					{#if n > 0}
						<span class="insigna" class:urgent={item.href === '/alerte'}>{n > 99 ? '99+' : n}</span>
					{/if}
				</a>
			{/each}
		</nav>

		<div class="subsol">
			<a href="/setari" class="nav-item mic" class:activ={activ('/setari', $page.url.pathname)}>
				<span class="chip" class:aprins={activ('/setari', $page.url.pathname)} aria-hidden="true"
				></span>
				<span class="nav-text">Setări</span>
			</a>
			<p class="versiune">v1.1.0 · atelier</p>
		</div>
	</aside>

	<div class="dreapta">
		<header class="bara-sus">
			<form class="cauta" onsubmit={cautaGlobal} role="search">
				<span class="lupa" aria-hidden="true">○</span>
				<input
					bind:this={inputCautare}
					bind:value={cautare}
					type="search"
					placeholder="Caută cod, denumire sau locație…"
					aria-label="Caută în inventar"
					autocomplete="off"
					spellcheck="false"
				/>
				<kbd aria-hidden="true">/</kbd>
			</form>

			<div class="unelte">
				<a class="buton-nou" href="/inventar/nou">+ Articol nou</a>
				<button class="tema" onclick={roteșteTema} title={numeTema} aria-label={numeTema}>
					<span aria-hidden="true">{semnTema}</span>
				</button>
			</div>
		</header>

		<main class="continut">
			{@render children()}
		</main>
	</div>
</div>

<style>
	.app {
		display: grid;
		grid-template-columns: var(--sidebar-w) 1fr;
		height: 100vh;
		overflow: hidden;
	}

	/* ---------- bara laterală ---------- */

	.sidebar {
		background: var(--c-sidebar);
		border-right: 1px solid var(--c-border);
		display: flex;
		flex-direction: column;
		padding: var(--sp-4) var(--sp-3) var(--sp-3);
		gap: var(--sp-5);
		min-height: 0;
	}

	.marca {
		display: flex;
		align-items: center;
		gap: var(--sp-3);
		padding: 0 var(--sp-2) var(--sp-4);
		border-bottom: 1px solid var(--c-border);
	}

	.marca-semn {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-sm);
		background: var(--c-surface);
		color: var(--c-accent);
		font-size: 13px;
		flex: none;
	}

	.marca-text {
		display: flex;
		flex-direction: column;
		line-height: 1.1;
		min-width: 0;
	}

	.marca-nume {
		font-family: var(--font-titlu);
		font-size: 0.9rem;
		letter-spacing: 0.02em;
		color: var(--c-text);
	}

	.marca-sub {
		font-size: 9px;
		letter-spacing: 0.22em;
		color: var(--c-text-faint);
	}

	nav {
		display: flex;
		flex-direction: column;
		gap: 1px;
		flex: 1;
		min-height: 0;
		overflow-y: auto;
	}

	.nav-item {
		display: flex;
		align-items: center;
		gap: var(--sp-3);
		padding: var(--sp-2) var(--sp-2);
		border-radius: var(--r-sm);
		color: var(--c-text-muted);
		font-size: var(--fs-md);
		text-decoration: none;
		transition:
			background var(--t-fast),
			color var(--t-fast);
	}

	.nav-item:hover {
		background: var(--c-surface-hover);
		color: var(--c-text);
		text-decoration: none;
	}

	.nav-item.activ {
		background: var(--c-surface);
		color: var(--c-text);
		font-weight: var(--fw-medium);
		box-shadow: var(--shadow-sm);
	}

	/* pătratul din stânga: gol când e inactiv, auriu plin când e activ.
	   E al doilea semn al stării active, pe lângă fundal — nu doar culoarea. */
	.chip {
		width: 10px;
		height: 10px;
		border-radius: 2px;
		background: var(--c-border-strong);
		flex: none;
		transition: background var(--t-fast);
	}

	/* auriul de text, nu cel de umplere: la 10px, tonul luminos ajunge la
	   2,5:1 față de bara laterală și arată spălăcit */
	.chip.aprins {
		background: var(--c-accent);
	}

	.nav-text {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.insigna {
		flex: none;
		min-width: 18px;
		height: 18px;
		padding: 0 5px;
		border-radius: var(--r-full);
		background: var(--c-accent-fill);
		color: var(--c-accent-ink);
		font-size: 10px;
		font-weight: var(--fw-semibold);
		font-family: var(--font-mono);
		display: grid;
		place-items: center;
	}

	.insigna.urgent {
		background: var(--c-danger);
		color: #fff;
	}

	.subsol {
		border-top: 1px solid var(--c-border);
		padding-top: var(--sp-3);
	}

	.versiune {
		font-family: var(--font-mono);
		font-size: 10px;
		color: var(--c-text-faint);
		padding: var(--sp-2) var(--sp-2) 0;
	}

	/* ---------- bara de sus ---------- */

	.dreapta {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
	}

	.bara-sus {
		height: var(--topbar-h);
		flex: none;
		display: flex;
		align-items: center;
		gap: var(--sp-4);
		padding: 0 var(--sp-5);
		background: var(--c-sidebar);
		border-bottom: 1px solid var(--c-border);
	}

	.cauta {
		position: relative;
		display: flex;
		align-items: center;
		flex: 1;
		max-width: 420px;
	}

	.lupa {
		position: absolute;
		left: var(--sp-3);
		color: var(--c-text-faint);
		font-size: 11px;
		pointer-events: none;
	}

	.cauta input {
		width: 100%;
		height: 32px;
		padding: 0 2.25rem 0 2rem;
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
		font-family: var(--font-mono);
		font-size: 10px;
		color: var(--c-text-faint);
		background: var(--c-surface-2);
		border: 1px solid var(--c-border);
		border-radius: var(--r-sm);
		padding: 0 4px;
		pointer-events: none;
		transition: opacity var(--t-fast);
	}

	.unelte {
		margin-left: auto;
		display: flex;
		align-items: center;
		gap: var(--sp-3);
	}

	.buton-nou {
		display: inline-flex;
		align-items: center;
		height: 30px;
		padding: 0 var(--sp-3);
		border-radius: var(--r-md);
		background: var(--c-accent-fill);
		color: var(--c-accent-ink);
		font-size: var(--fs-sm);
		font-weight: var(--fw-medium);
		text-decoration: none;
		white-space: nowrap;
		transition: background var(--t-fast);
	}

	.buton-nou:hover {
		background: var(--c-accent-fill-h);
		text-decoration: none;
	}

	.tema {
		width: 30px;
		height: 30px;
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text-muted);
		cursor: pointer;
		display: grid;
		place-items: center;
		font-size: 13px;
		transition:
			color var(--t-fast),
			border-color var(--t-fast);
	}

	.tema:hover {
		color: var(--c-accent);
		border-color: var(--c-accent);
	}

	.continut {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: var(--sp-5) var(--sp-5) var(--sp-7);
	}
</style>
