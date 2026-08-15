<script lang="ts">
	import type { Punct } from '$lib/rapoarte';

	interface Props {
		puncte: Punct[];
		unitate?: string;
		/** se estompează în timpul reîncărcării, în loc să dispară */
		palid?: boolean;
	}

	let { puncte, unitate = 'buc', palid = false }: Props = $props();

	let activ = $state<number | null>(null);

	const maxim = $derived(Math.max(1, ...puncte.map((p) => p.total)));

	/** Trepte rotunde pentru axă: 0 / 50 / 100, niciodată 0 / 37 / 74. */
	const trepte = $derived.by(() => {
		const brut = maxim / 3;
		const ordin = Math.pow(10, Math.floor(Math.log10(brut)));
		const pas = [1, 2, 2.5, 5, 10].map((m) => m * ordin).find((v) => v >= brut) ?? ordin * 10;
		const sus = Math.ceil(maxim / pas) * pas;
		const out: number[] = [];
		for (let v = 0; v <= sus + 0.001; v += pas) out.push(v);
		return { valori: out, sus };
	});

	const indiceVarf = $derived.by(() => {
		let idx = -1;
		let val = 0;
		puncte.forEach((p, i) => {
			if (p.total > val) {
				val = p.total;
				idx = i;
			}
		});
		return val > 0 ? idx : -1;
	});

	function fmt(n: number): string {
		return Math.round(n).toLocaleString('ro-RO');
	}

	/** Etichetele de pe axă se răresc singure când sunt prea multe puncte. */
	const pasEtichete = $derived(Math.max(1, Math.ceil(puncte.length / 14)));
</script>

<div class="grafic" class:palid>
	<div class="zona">
		<div class="axa-y" aria-hidden="true">
			{#each [...trepte.valori].reverse() as v (v)}
				<span class="tick num">{fmt(v)}</span>
			{/each}
		</div>

		<div class="plot">
			<!-- caroiaj: fire continue, o treaptă față de suprafață, niciodată punctate -->
			<div class="grila" aria-hidden="true">
				{#each trepte.valori as v (v)}
					<div class="linie" style:bottom="{(v / trepte.sus) * 100}%" class:baza={v === 0}></div>
				{/each}
			</div>

			<div class="coloane">
				{#each puncte as p, i (p.cheie)}
					<div
						class="banda"
						class:activa={activ === i}
						tabindex="0"
						role="button"
						aria-label="{p.eticheta}: {fmt(p.total)} {unitate}"
						onmouseenter={() => (activ = i)}
						onmouseleave={() => (activ = null)}
						onfocus={() => (activ = i)}
						onblur={() => (activ = null)}
					>
						{#if i === indiceVarf && p.total > 0}
							<span class="varf num">{fmt(p.total)}</span>
						{/if}
						<div
							class="bara"
							class:goala={p.total === 0}
							style:height="{p.total === 0 ? 0 : Math.max(2, (p.total / trepte.sus) * 100)}%"
						></div>
					</div>
				{/each}
			</div>

			{#if activ !== null && puncte[activ]}
				<div
					class="sfat"
					style:left="{((activ + 0.5) / puncte.length) * 100}%"
					role="status"
				>
					<span class="s-data">{puncte[activ].eticheta}</span>
					<span class="s-val num">{fmt(puncte[activ].total)}</span>
					<span class="s-um">{unitate}</span>
				</div>
			{/if}
		</div>
	</div>

	<!-- banda etichetelor face parte din înălțimea graficului, ca să nu apară
	     o bară de derulare proprie în card -->
	<div class="axa-x" aria-hidden="true">
		<div class="spatiu-y"></div>
		<div class="etichete">
			{#each puncte as p, i (p.cheie)}
				<span class="et" class:vizibila={i % pasEtichete === 0}>{p.eticheta}</span>
			{/each}
		</div>
	</div>
</div>

<style>
	.grafic {
		transition: opacity var(--t-base);
	}

	/* la reîncărcare ținem randarea veche estompată — fără salt de aşezare */
	.palid {
		opacity: 0.45;
	}

	.zona {
		display: flex;
		gap: var(--sp-2);
		height: 210px;
	}

	.axa-y {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		width: 46px;
		flex: none;
		text-align: right;
	}

	.tick {
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
		font-variant-numeric: tabular-nums;
		line-height: 1;
		transform: translateY(-0.35em);
	}

	.plot {
		position: relative;
		flex: 1;
		min-width: 0;
	}

	.grila {
		position: absolute;
		inset: 0;
	}

	.linie {
		position: absolute;
		left: 0;
		right: 0;
		height: 1px;
		background: var(--grafic-grila);
	}

	.linie.baza {
		background: var(--grafic-axa);
	}

	.coloane {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: flex-end;
		/* spațiul de 2px dintre bare e ce le separă — nu un contur desenat */
		gap: 2px;
	}

	.banda {
		flex: 1;
		min-width: 0;
		height: 100%;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		align-items: center;
		position: relative;
		cursor: default;
		/* ținta de hover e toată coloana, nu doar bara — altfel ar trebui
		   nimerit un dreptunghi de 4px înălțime */
		border-radius: var(--r-sm);
	}

	.banda:hover,
	.banda.activa {
		background: color-mix(in srgb, var(--c-accent) 7%, transparent);
	}

	.banda:focus-visible {
		outline: 2px solid var(--c-accent);
		outline-offset: 1px;
	}

	.bara {
		width: 100%;
		max-width: 24px;
		background: var(--seria-1);
		/* capătul dinspre valoare e rotunjit, baza rămâne pătrată */
		border-radius: 4px 4px 0 0;
		transition: height var(--t-base);
	}

	.bara.goala {
		height: 2px !important;
		background: var(--grafic-axa);
		border-radius: 0;
	}

	/* o singură etichetă directă: vârful. Un număr pe fiecare bară n-ar fi citit. */
	.varf {
		position: absolute;
		bottom: 100%;
		font-size: var(--fs-xs);
		font-weight: var(--fw-semibold);
		color: var(--c-text);
		white-space: nowrap;
		margin-bottom: 2px;
		font-variant-numeric: tabular-nums;
	}

	.banda:has(.bara[style*='height: 100%']) .varf,
	.banda .varf {
		pointer-events: none;
	}

	.sfat {
		position: absolute;
		bottom: 100%;
		transform: translateX(-50%);
		margin-bottom: var(--sp-2);
		background: var(--c-surface);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		box-shadow: var(--shadow-md);
		padding: var(--sp-1) var(--sp-2);
		display: flex;
		align-items: baseline;
		gap: var(--sp-2);
		white-space: nowrap;
		pointer-events: none;
		z-index: 2;
	}

	.s-data {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
	}

	.s-val {
		font-weight: var(--fw-semibold);
		font-variant-numeric: tabular-nums;
	}

	.s-um {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
	}

	.axa-x {
		display: flex;
		gap: var(--sp-2);
		margin-top: var(--sp-2);
	}

	.spatiu-y {
		width: 46px;
		flex: none;
	}

	.etichete {
		flex: 1;
		display: flex;
		gap: 2px;
		min-width: 0;
	}

	.et {
		flex: 1;
		min-width: 0;
		text-align: center;
		font-size: 10px;
		color: var(--c-text-faint);
		white-space: nowrap;
		overflow: hidden;
		visibility: hidden;
	}

	.et.vizibila {
		visibility: visible;
	}

	@media (prefers-reduced-motion: reduce) {
		.bara,
		.grafic {
			transition: none;
		}
	}
</style>
