<script lang="ts">
	import { onMount } from 'svelte';
	import type { Traseu } from '$lib/programe';

	interface Props {
		traseu: Traseu;
		/** denumirea sculei, pentru colțul de informații */
		scula?: string | null;
	}

	let { traseu, scula = null }: Props = $props();

	let panza = $state<HTMLCanvasElement | null>(null);
	let cutie = $state<HTMLDivElement | null>(null);

	/** cât din traseu se arată, 0..1 — cursorul de parcurgere */
	let pana = $state(1);
	let aratRapide = $state(true);
	let scara = $state(1);
	let dx = $state(0);
	let dy = $state(0);
	let subCursor = $state<{ x: number; y: number } | null>(null);
	let latime = $state(600);
	let inalt = $state(380);

	/**
	 * Câte benzi de adâncime.
	 *
	 * Culoarea se schimbă din bandă în bandă, nu din segment în segment: o pânză
	 * care ar schimba culoarea la fiecare segment ar cere 50.000 de trasări pe
	 * cadru. Cu 14 benzi sunt 14, iar ochiul nu vede diferența.
	 */
	const BENZI = 14;
	const PUNCTE_TOTAL = $derived(traseu.puncte);

	const zMin = $derived(traseu.limite.z_min);
	const zMax = $derived(traseu.limite.z_max);
	const latimeReala = $derived(traseu.limite.x_max - traseu.limite.x_min);
	const inaltReala = $derived(traseu.limite.y_max - traseu.limite.y_min);

	// --- culorile, citite din tokens ---
	let rampa = $state<string[]>([]);
	let culoareRapid = $state('#999');
	let culoareGrila = $state('#ddd');

	function citesteCulorile() {
		const s = getComputedStyle(document.documentElement);
		const opriri = [1, 2, 3, 4, 5]
			.map((i) => s.getPropertyValue(`--z-${i}`).trim())
			.filter((c) => c.length > 0);
		culoareRapid = s.getPropertyValue('--z-rapid').trim() || '#999';
		culoareGrila = s.getPropertyValue('--c-border').trim() || '#ddd';
		rampa = opriri.length >= 2 ? interpoleaza(opriri, BENZI) : opriri;
	}

	/** Desface opririle scării în `n` trepte, prin amestec liniar. */
	function interpoleaza(opriri: string[], n: number): string[] {
		const rgb = opriri.map((h) => {
			const v = h.replace('#', '');
			return [
				parseInt(v.slice(0, 2), 16),
				parseInt(v.slice(2, 4), 16),
				parseInt(v.slice(4, 6), 16)
			];
		});
		const out: string[] = [];
		for (let i = 0; i < n; i++) {
			const t = n === 1 ? 0 : (i / (n - 1)) * (rgb.length - 1);
			const a = Math.floor(t);
			const b = Math.min(rgb.length - 1, a + 1);
			const f = t - a;
			const c = [0, 1, 2].map((k) => Math.round(rgb[a][k] + (rgb[b][k] - rgb[a][k]) * f));
			out.push(`rgb(${c[0]},${c[1]},${c[2]})`);
		}
		return out;
	}

	// --- traseul, construit o dată în coordonate reale ---
	let drumuriTaiere = $state<Path2D[]>([]);
	let drumRapid = $state<Path2D | null>(null);

	/**
	 * Construiește traseul în coordonate de piesă, nu de ecran.
	 *
	 * Așa panoramarea și mărirea sunt doar o transformare a pânzei, nu o
	 * reconstrucție: se reface numai când se mutare cursorul de parcurgere sau se
	 * schimbă programul.
	 */
	function construieste() {
		if (rampa.length === 0) return;
		const taiere: Path2D[] = Array.from({ length: rampa.length }, () => new Path2D());
		const rapid = new Path2D();
		const interval = zMax - zMin;
		let buget = Math.max(2, Math.round(PUNCTE_TOTAL * pana));

		for (const d of traseu.drumuri) {
			const n = d.pts.length / 3;
			if (buget <= 0) break;
			const pana_aici = Math.min(n, buget);
			buget -= pana_aici;
			if (pana_aici < 2) continue;

			if (d.rapid) {
				rapid.moveTo(d.pts[0], d.pts[1]);
				for (let i = 1; i < pana_aici; i++) rapid.lineTo(d.pts[i * 3], d.pts[i * 3 + 1]);
				continue;
			}
			for (let i = 1; i < pana_aici; i++) {
				const z = (d.pts[(i - 1) * 3 + 2] + d.pts[i * 3 + 2]) / 2;
				const t = interval > 1e-6 ? (zMax - z) / interval : 0;
				const b = Math.min(rampa.length - 1, Math.max(0, Math.floor(t * rampa.length)));
				taiere[b].moveTo(d.pts[(i - 1) * 3], d.pts[(i - 1) * 3 + 1]);
				taiere[b].lineTo(d.pts[i * 3], d.pts[i * 3 + 1]);
			}
		}
		drumuriTaiere = taiere;
		drumRapid = rapid;
	}

	function incadreaza() {
		if (!panza || latimeReala <= 0 || inaltReala <= 0) return;
		const margine = 28;
		const sx = (latime - margine * 2) / latimeReala;
		const sy = (inalt - margine * 2) / inaltReala;
		scara = Math.min(sx, sy);
		dx = latime / 2 - ((traseu.limite.x_min + traseu.limite.x_max) / 2) * scara;
		// Y se întoarce: pe ecran crește în jos, pe masă crește în sus
		dy = inalt / 2 + ((traseu.limite.y_min + traseu.limite.y_max) / 2) * scara;
	}

	function deseneaza() {
		const c = panza;
		if (!c) return;
		const ctx = c.getContext('2d');
		if (!ctx) return;
		const dpr = window.devicePixelRatio || 1;
		if (c.width !== Math.round(latime * dpr) || c.height !== Math.round(inalt * dpr)) {
			c.width = Math.round(latime * dpr);
			c.height = Math.round(inalt * dpr);
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, latime, inalt);

		// conturul zonei de lucru, ca referință pentru semifabricat
		ctx.save();
		ctx.setTransform(dpr * scara, 0, 0, -dpr * scara, dpr * dx, dpr * dy);
		ctx.lineWidth = 1 / scara;
		ctx.strokeStyle = culoareGrila;
		ctx.setLineDash([4 / scara, 4 / scara]);
		ctx.strokeRect(
			traseu.limite.x_min,
			traseu.limite.y_min,
			latimeReala,
			inaltReala
		);
		ctx.setLineDash([]);

		if (aratRapide && drumRapid) {
			ctx.lineWidth = 1 / scara;
			ctx.strokeStyle = culoareRapid;
			ctx.setLineDash([3 / scara, 3 / scara]);
			ctx.stroke(drumRapid);
			ctx.setLineDash([]);
		}

		ctx.lineWidth = 1.6 / scara;
		ctx.lineCap = 'round';
		for (let i = 0; i < drumuriTaiere.length; i++) {
			ctx.strokeStyle = rampa[i];
			ctx.stroke(drumuriTaiere[i]);
		}
		ctx.restore();
	}

	onMount(() => {
		citesteCulorile();
		const obs = new ResizeObserver(() => {
			if (!cutie) return;
			latime = Math.max(260, cutie.clientWidth);
			inalt = Math.max(240, Math.round(cutie.clientWidth * 0.62));
			incadreaza();
			deseneaza();
		});
		if (cutie) obs.observe(cutie);
		return () => obs.disconnect();
	});

	// reconstruim doar când se schimbă programul, parcurgerea sau culorile
	$effect(() => {
		void traseu;
		void pana;
		void rampa;
		construieste();
	});

	// redesenăm la orice schimbare de transformare sau de conținut
	$effect(() => {
		void [drumuriTaiere, drumRapid, scara, dx, dy, aratRapide, latime, inalt];
		deseneaza();
	});

	// --- panoramare și mărire ---
	let trag = false;
	let ultimX = 0;
	let ultimY = 0;

	function apasare(e: PointerEvent) {
		trag = true;
		ultimX = e.clientX;
		ultimY = e.clientY;
		(e.target as HTMLElement).setPointerCapture?.(e.pointerId);
	}

	function mutare(e: PointerEvent) {
		const c = panza;
		if (c) {
			const r = c.getBoundingClientRect();
			subCursor = {
				x: (e.clientX - r.left - dx) / scara,
				y: -(e.clientY - r.top - dy) / scara
			};
		}
		if (!trag) return;
		dx += e.clientX - ultimX;
		dy += e.clientY - ultimY;
		ultimX = e.clientX;
		ultimY = e.clientY;
	}

	function ridicare() {
		trag = false;
	}

	function rotita(e: WheelEvent) {
		e.preventDefault();
		const c = panza;
		if (!c) return;
		const r = c.getBoundingClientRect();
		const mx = e.clientX - r.left;
		const my = e.clientY - r.top;
		const f = e.deltaY < 0 ? 1.15 : 1 / 1.15;
		const nou = Math.min(400, Math.max(0.02, scara * f));
		// mărim în jurul cursorului, nu al centrului: altfel detaliul pe care
		// te uiți fuge de sub mouse
		dx = mx - ((mx - dx) * nou) / scara;
		dy = my - ((my - dy) * nou) / scara;
		scara = nou;
	}

	function nr(v: number, z = 1): string {
		return v.toFixed(z);
	}
</script>

<div class="traseu">
	<div class="panza-cutie" bind:this={cutie}>
		<canvas
			bind:this={panza}
			style:width="{latime}px"
			style:height="{inalt}px"
			onpointerdown={apasare}
			onpointermove={mutare}
			onpointerup={ridicare}
			onpointerleave={() => {
				ridicare();
				subCursor = null;
			}}
			onwheel={rotita}
			aria-label="Traseul sculei, vedere de sus"
		></canvas>

		<div class="colt">
			{#if scula}<div class="scula">{scula}</div>{/if}
			<div>{nr(latimeReala, 0)} × {nr(inaltReala, 0)} mm</div>
			<div class="moale">adâncime {nr(zMin)} … {nr(zMax)} mm</div>
			{#if subCursor}
				<div class="cursor mono">X {nr(subCursor.x)} Y {nr(subCursor.y)}</div>
			{/if}
		</div>

		<div class="legenda">
			<span class="et">superficial</span>
			<div class="scara" aria-hidden="true">
				{#each rampa as c, i (i)}<i style:background={c}></i>{/each}
			</div>
			<span class="et">adânc</span>
			{#if aratRapide}
				<span class="rapid-cheie"><i style:background={culoareRapid}></i> deplasare rapidă</span>
			{/if}
		</div>
	</div>

	<div class="comenzi">
		<label class="parcurgere">
			<span>Parcurgere</span>
			<input type="range" min="0.01" max="1" step="0.005" bind:value={pana} />
			<span class="proc mono">{Math.round(pana * 100)}%</span>
		</label>
		<label class="bif"><input type="checkbox" bind:checked={aratRapide} /> Deplasări rapide</label>
		<button onclick={() => { incadreaza(); deseneaza(); }}>Încadrează</button>
	</div>

	<p class="nota">
		Trage ca să muți, rotița ca să mărești. Vedere de sus; adâncimea e în culoare.
		{#if traseu.trunchiat}
			<strong>Desenul e trunchiat</strong> — programul are mai multe puncte decât se pot arăta.
		{/if}
		{#if traseu.toli}
			Programul e în toli; cotele au fost prefăcute în milimetri.
		{/if}
	</p>
</div>

<style>
	.traseu {
		display: flex;
		flex-direction: column;
		gap: var(--sp-3);
	}

	.panza-cutie {
		position: relative;
		background: var(--c-surface-2);
		border: 1px solid var(--c-border);
		border-radius: var(--r-md);
		overflow: hidden;
		min-width: 0;
	}

	canvas {
		display: block;
		touch-action: none;
		cursor: grab;
	}

	canvas:active {
		cursor: grabbing;
	}

	.colt {
		position: absolute;
		top: var(--sp-2);
		left: var(--sp-2);
		font-size: var(--fs-xs);
		line-height: 1.5;
		color: var(--c-text);
		background: color-mix(in srgb, var(--c-surface) 86%, transparent);
		border: 1px solid var(--c-border);
		border-radius: var(--r-sm);
		padding: 4px var(--sp-2);
		pointer-events: none;
	}

	.scula {
		font-weight: var(--fw-semibold);
	}

	.moale {
		color: var(--c-text-muted);
	}

	.cursor {
		color: var(--c-text-muted);
		border-top: 1px solid var(--c-border);
		margin-top: 2px;
		padding-top: 2px;
	}

	.legenda {
		position: absolute;
		bottom: var(--sp-2);
		right: var(--sp-2);
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		font-size: 10px;
		color: var(--c-text-muted);
		background: color-mix(in srgb, var(--c-surface) 86%, transparent);
		border: 1px solid var(--c-border);
		border-radius: var(--r-sm);
		padding: 3px var(--sp-2);
		pointer-events: none;
		flex-wrap: wrap;
	}

	.scara {
		display: flex;
		height: 8px;
		border-radius: 2px;
		overflow: hidden;
	}

	.scara i {
		width: 9px;
		height: 100%;
	}

	.rapid-cheie {
		display: flex;
		align-items: center;
		gap: 4px;
		padding-left: var(--sp-2);
		border-left: 1px solid var(--c-border);
	}

	.rapid-cheie i {
		width: 12px;
		height: 2px;
		display: inline-block;
	}

	.comenzi {
		display: flex;
		align-items: center;
		gap: var(--sp-4);
		flex-wrap: wrap;
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
	}

	.parcurgere {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		flex: 1 1 260px;
		min-width: 0;
	}

	.parcurgere input {
		flex: 1;
		min-width: 0;
		accent-color: var(--c-accent);
	}

	.proc {
		min-width: 3.5ch;
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	.bif {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		cursor: pointer;
	}

	.comenzi button {
		height: 28px;
		padding: 0 var(--sp-3);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-sm);
		cursor: pointer;
	}

	.nota {
		margin: 0;
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
	}

	.mono {
		font-family: var(--font-mono);
	}
</style>
