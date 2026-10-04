<script lang="ts">
	import { onMount } from 'svelte';
	import type { Traseu } from '$lib/programe';
	// Matematica proiecției stă separat, într-un modul pur, ca să poată fi
	// verificată din teste: desenul nu se poate citi automat, deci o greșeală de
	// calcul s-ar vedea doar ca „arată cumva strâmb".
	import { camera, centru as centrulCutiei, intindereEcran, proiecteaza } from '$lib/proiectie';

	interface Props {
		traseu: Traseu;
		/** denumirea sculei, pentru colțul de informații */
		scula?: string | null;
	}

	let { traseu, scula = null }: Props = $props();

	/**
	 * De ce nu există un motor 3D aici.
	 *
	 * Traseul e numai linii, iar pentru linii ajunge o proiecție scrisă de mână:
	 * rotești, aduni, desenezi. Un motor ca three.js aduce materiale, lumini,
	 * plase și încărcătoare — nimic din ce îi trebuie unei polilinii — în schimbul
	 * unei dependințe mari într-o aplicație clădită pe ideea de a sta în 30 MB.
	 *
	 * Modelul mașinii, când va fi gata, e o treabă cu totul alta: plase, lumini,
	 * ocluzie. Motorul se alege atunci, cu modelul în față și cu memoria măsurată,
	 * nu ghicind acum.
	 *
	 * Vederea de sus nu e un al doilea desenator, e aceeași cameră la elevație
	 * 90°. De aceea există o singură proiecție în fișierul ăsta.
	 */

	type Mod = '2d' | '3d';

	let panza = $state<HTMLCanvasElement | null>(null);
	let cutie = $state<HTMLDivElement | null>(null);

	let mod = $state<Mod>('2d');
	/** cât din traseu se arată, 0..1 — cursorul de parcurgere */
	let pana = $state(1);
	let aratRapide = $state(true);
	let aratCutia = $state(true);

	// camera
	let azimut = $state(0); // rotire în jurul axei Z, în grade
	let elevatie = $state(90); // 90 = exact de sus
	let scara = $state(1);
	let dx = $state(0);
	let dy = $state(0);

	let subCursor = $state<{ x: number; y: number } | null>(null);
	let latime = $state(600);
	let inalt = $state(380);
	/** în timpul tragerii desenăm din N în N puncte, ca rotirea să rămână lină */
	let calitate = $state(1);

	/**
	 * Câte benzi de adâncime.
	 *
	 * Culoarea se schimbă din bandă în bandă, nu din segment în segment: altfel
	 * pânza ar cere 50.000 de trasări pe cadru. Cu 14 benzi sunt 14, iar ochiul nu
	 * vede diferența.
	 */
	const BENZI = 14;

	const zMin = $derived(traseu.limite.z_min);
	const zMax = $derived(traseu.limite.z_max);
	const lX = $derived(traseu.limite.x_max - traseu.limite.x_min);
	const lY = $derived(traseu.limite.y_max - traseu.limite.y_min);
	const lZ = $derived(traseu.limite.z_max - traseu.limite.z_min);
	const centru = $derived(centrulCutiei(traseu.limite));

	// --- culorile, citite din tokens ---
	let rampa = $state<string[]>([]);
	let culoareRapid = $state('#999');
	let culoareGrila = $state('#ddd');
	let culoareSlab = $state('#bbb');

	function citesteCulorile() {
		const s = getComputedStyle(document.documentElement);
		const opriri = [1, 2, 3, 4, 5]
			.map((i) => s.getPropertyValue(`--z-${i}`).trim())
			.filter((c) => c.length > 0);
		culoareRapid = s.getPropertyValue('--z-rapid').trim() || '#999';
		culoareGrila = s.getPropertyValue('--c-border-strong').trim() || '#ddd';
		culoareSlab = s.getPropertyValue('--c-border').trim() || '#bbb';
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

	// ---------------------------------------------------------------------
	//  Proiecția
	// ---------------------------------------------------------------------

	// ---------------------------------------------------------------------
	//  Construirea desenului
	// ---------------------------------------------------------------------

	let drumuriTaiere = $state<Path2D[]>([]);
	let drumRapid = $state<Path2D | null>(null);

	function construieste() {
		if (rampa.length === 0) return;
		const m = camera(azimut, elevatie);
		const taiere: Path2D[] = Array.from({ length: rampa.length }, () => new Path2D());
		const rapid = new Path2D();
		const interval = zMax - zMin;
		const pas = Math.max(1, Math.round(calitate));
		let buget = Math.max(2, Math.round(traseu.puncte * pana));

		for (const d of traseu.drumuri) {
			const n = d.pts.length / 3;
			if (buget <= 0) break;
			const panaAici = Math.min(n, buget);
			buget -= panaAici;
			if (panaAici < 2) continue;

			if (d.rapid) {
				if (!aratRapide) continue;
				let [sx, sy] = proiecteaza(m, centru, d.pts[0], d.pts[1], d.pts[2]);
				rapid.moveTo(sx, sy);
				for (let i = pas; i < panaAici; i += pas) {
					[sx, sy] = proiecteaza(m, centru, d.pts[i * 3], d.pts[i * 3 + 1], d.pts[i * 3 + 2]);
					rapid.lineTo(sx, sy);
				}
				continue;
			}

			let [ax, ay] = proiecteaza(m, centru, d.pts[0], d.pts[1], d.pts[2]);
			let zA = d.pts[2];
			for (let i = pas; i < panaAici; i += pas) {
				const k = i * 3;
				const [bx, by] = proiecteaza(m, centru, d.pts[k], d.pts[k + 1], d.pts[k + 2]);
				const zB = d.pts[k + 2];
				const t = interval > 1e-6 ? (zMax - (zA + zB) / 2) / interval : 0;
				const b = Math.min(rampa.length - 1, Math.max(0, Math.floor(t * rampa.length)));
				taiere[b].moveTo(ax, ay);
				taiere[b].lineTo(bx, by);
				ax = bx;
				ay = by;
				zA = zB;
			}
		}
		drumuriTaiere = taiere;
		drumRapid = aratRapide ? rapid : null;
	}

	/** Cutia care arată întinderea tăierilor — reperul pentru semifabricat. */
	function deseneazaCutia(ctx: CanvasRenderingContext2D, m: ReturnType<typeof camera>) {
		const l = traseu.limite;
		const colturi: [number, number, number][] = [
			[l.x_min, l.y_min, l.z_min],
			[l.x_max, l.y_min, l.z_min],
			[l.x_max, l.y_max, l.z_min],
			[l.x_min, l.y_max, l.z_min],
			[l.x_min, l.y_min, l.z_max],
			[l.x_max, l.y_min, l.z_max],
			[l.x_max, l.y_max, l.z_max],
			[l.x_min, l.y_max, l.z_max]
		];
		const p = colturi.map(([x, y, z]) => proiecteaza(m, centru, x, y, z));
		const jos: [number, number][] = [
			[0, 1],
			[1, 2],
			[2, 3],
			[3, 0]
		];
		const sus: [number, number][] = [
			[4, 5],
			[5, 6],
			[6, 7],
			[7, 4]
		];
		const stalpi: [number, number][] = [
			[0, 4],
			[1, 5],
			[2, 6],
			[3, 7]
		];

		ctx.setLineDash([4 / scara, 4 / scara]);
		// Fundul cutiei e reperul cel mai folositor — acolo stă masa — deci e
		// trasat mai apăsat decât restul.
		ctx.strokeStyle = culoareGrila;
		ctx.beginPath();
		for (const [a, b] of jos) {
			ctx.moveTo(p[a][0], p[a][1]);
			ctx.lineTo(p[b][0], p[b][1]);
		}
		ctx.stroke();

		if (mod === '3d' && lZ > 1e-6) {
			ctx.strokeStyle = culoareSlab;
			ctx.beginPath();
			for (const [a, b] of [...sus, ...stalpi]) {
				ctx.moveTo(p[a][0], p[a][1]);
				ctx.lineTo(p[b][0], p[b][1]);
			}
			ctx.stroke();
		}
		ctx.setLineDash([]);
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

		const m = camera(azimut, elevatie);
		ctx.save();
		// Y crește în sus pe masă și în jos pe ecran, deci scara pe Y e negativă.
		ctx.setTransform(dpr * scara, 0, 0, -dpr * scara, dpr * dx, dpr * dy);
		ctx.lineWidth = 1 / scara;

		if (aratCutia) deseneazaCutia(ctx, m);

		if (drumRapid) {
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

	/** Încadrează desenul, pentru camera de acum. */
	function incadreaza() {
		if (!panza) return;
		const m = camera(azimut, elevatie);
		const { hMin, hMax, vMin, vMax } = intindereEcran(traseu.limite, m, centru);
		const margine = 30;
		const w = Math.max(1e-6, hMax - hMin);
		const h = Math.max(1e-6, vMax - vMin);
		scara = Math.min((latime - margine * 2) / w, (inalt - margine * 2) / h);
		dx = latime / 2 - ((hMin + hMax) / 2) * scara;
		dy = inalt / 2 + ((vMin + vMax) / 2) * scara;
	}

	function schimbaModul(nou: Mod) {
		mod = nou;
		if (nou === '2d') {
			azimut = 0;
			elevatie = 90;
		} else if (elevatie > 85) {
			// o vedere de trei sferturi, nu una lipită de verticală
			azimut = -35;
			elevatie = 55;
		}
		incadreaza();
	}

	onMount(() => {
		citesteCulorile();
		const obs = new ResizeObserver(() => {
			if (!cutie) return;
			latime = Math.max(260, cutie.clientWidth);
			inalt = Math.max(260, Math.round(cutie.clientWidth * 0.62));
			incadreaza();
		});
		if (cutie) obs.observe(cutie);

		// Tema se poate schimba din Setări cât fișa e deschisă; scara de adâncime
		// trebuie recitită, altfel ar rămâne cea pentru fundalul celălalt.
		const temaObs = new MutationObserver(citesteCulorile);
		temaObs.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['data-theme']
		});
		const sistem = window.matchMedia('(prefers-color-scheme: dark)');
		sistem.addEventListener('change', citesteCulorile);

		return () => {
			obs.disconnect();
			temaObs.disconnect();
			sistem.removeEventListener('change', citesteCulorile);
		};
	});

	// Desenul se reconstruiește când se schimbă camera, parcurgerea sau culorile.
	// Scara și deplasarea NU intră aici: ele sunt doar o transformare a pânzei.
	$effect(() => {
		void [traseu, pana, rampa, azimut, elevatie, aratRapide, calitate];
		construieste();
	});

	$effect(() => {
		void [drumuriTaiere, drumRapid, scara, dx, dy, latime, inalt, aratCutia, mod];
		deseneaza();
	});

	// Un program nou se încadrează singur; panoramarea de dinainte n-ar avea sens
	// pe altă piesă.
	$effect(() => {
		void traseu;
		incadreaza();
	});

	// ---------------------------------------------------------------------
	//  Mouse
	// ---------------------------------------------------------------------

	let trag = false;
	let mut = false; // mutare, nu rotire
	let ultimX = 0;
	let ultimY = 0;

	function apasare(e: PointerEvent) {
		trag = true;
		// în 2D nu există ce roti, deci tragerea mută întotdeauna
		mut = mod === '2d' || e.shiftKey || e.button === 1;
		ultimX = e.clientX;
		ultimY = e.clientY;
		if (!mut) calitate = 3;
		(e.target as HTMLElement).setPointerCapture?.(e.pointerId);
	}

	function mutare(e: PointerEvent) {
		const c = panza;
		if (c && mod === '2d') {
			const r = c.getBoundingClientRect();
			subCursor = {
				x: (e.clientX - r.left - dx) / scara + centru.x,
				y: -(e.clientY - r.top - dy) / scara + centru.y
			};
		} else {
			subCursor = null;
		}
		if (!trag) return;
		const px = e.clientX - ultimX;
		const py = e.clientY - ultimY;
		ultimX = e.clientX;
		ultimY = e.clientY;
		if (mut) {
			dx += px;
			dy += py;
		} else {
			azimut = (azimut - px * 0.4) % 360;
			// elevația se oprește înainte de verticală: exact la 90° desenul
			// turtește și nu se mai înțelege ce se întâmplă
			elevatie = Math.min(89, Math.max(-89, elevatie + py * 0.3));
		}
	}

	function ridicare() {
		if (trag && !mut) calitate = 1;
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
		// mărim în jurul cursorului, nu al centrului: altfel detaliul pe care te
		// uiți fuge de sub mouse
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
			aria-label="Traseul sculei, {mod === '2d' ? 'vedere de sus' : 'vedere spațială'}"
		></canvas>

		<div class="colt">
			{#if scula}<div class="scula">{scula}</div>{/if}
			<div>{nr(lX, 0)} × {nr(lY, 0)} × {nr(lZ)} mm</div>
			<div class="moale">adâncime {nr(zMin)} … {nr(zMax)} mm</div>
			{#if mod === '3d'}
				<div class="moale mono">rotit {nr(azimut, 0)}° · înclinat {nr(elevatie, 0)}°</div>
			{:else if subCursor}
				<div class="cursor mono">X {nr(subCursor.x)} Y {nr(subCursor.y)}</div>
			{/if}
		</div>

		<div class="comutator" role="group" aria-label="Felul vederii">
			<button class:activ={mod === '2d'} onclick={() => schimbaModul('2d')}>De sus</button>
			<button class:activ={mod === '3d'} onclick={() => schimbaModul('3d')}>Spațial</button>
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
		<label class="bif"><input type="checkbox" bind:checked={aratCutia} /> Întinderea</label>
		<button onclick={incadreaza}>Încadrează</button>
	</div>

	<p class="nota">
		{#if mod === '2d'}
			Trage ca să muți, rotița ca să mărești. Vedere de sus; adâncimea e în culoare.
		{:else}
			Trage ca să rotești, <kbd>Shift</kbd> + trage ca să muți, rotița ca să mărești. Proiecție
			ortografică: o cotă de 10 mm arată la fel oriunde în desen.
		{/if}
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

	.comutator {
		position: absolute;
		top: var(--sp-2);
		right: var(--sp-2);
		display: flex;
		gap: 2px;
		background: color-mix(in srgb, var(--c-surface) 86%, transparent);
		border: 1px solid var(--c-border);
		border-radius: var(--r-md);
		padding: 2px;
	}

	.comutator button {
		border: none;
		background: transparent;
		color: var(--c-text-muted);
		font-size: var(--fs-xs);
		padding: 3px var(--sp-2);
		border-radius: var(--r-sm);
		cursor: pointer;
	}

	.comutator button.activ {
		background: var(--c-accent-fill);
		color: var(--c-accent-ink);
		font-weight: var(--fw-medium);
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
		flex: 1 1 240px;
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
		white-space: nowrap;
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

	kbd {
		font-family: var(--font-mono);
		font-size: 10px;
		border: 1px solid var(--c-border-strong);
		border-radius: 3px;
		padding: 0 3px;
	}

	.mono {
		font-family: var(--font-mono);
	}
</style>
