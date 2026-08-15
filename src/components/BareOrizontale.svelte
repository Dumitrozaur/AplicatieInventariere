<script module lang="ts">
	// tipurile se exportă din scriptul de modul, nu din cel de instanță
	export interface RandBara {
		cheie: string | number;
		eticheta: string;
		sub?: string;
		valoare: number;
		/** culoare proprie (identitate); lipsă = o singură culoare pentru toate */
		culoare?: string;
	}
</script>

<script lang="ts">
	interface Props {
		randuri: RandBara[];
		unitate?: string;
		palid?: boolean;
		gol?: string;
	}

	let { randuri, unitate = 'buc', palid = false, gol = 'Nimic de arătat.' }: Props = $props();

	const maxim = $derived(Math.max(1, ...randuri.map((r) => r.valoare)));
	const total = $derived(randuri.reduce((s, r) => s + r.valoare, 0));

	function fmt(n: number): string {
		return Math.round(n).toLocaleString('ro-RO');
	}

	function procent(v: number): string {
		return total > 0 ? `${Math.round((v / total) * 100)}%` : '0%';
	}
</script>

{#if randuri.length === 0}
	<p class="gol">{gol}</p>
{:else}
	<ul class="bare" class:palid>
		{#each randuri as r (r.cheie)}
			<li title="{r.eticheta}: {fmt(r.valoare)} {unitate} ({procent(r.valoare)})">
				<div class="cap">
					<span class="et">{r.eticheta}</span>
					{#if r.sub}<span class="sub">{r.sub}</span>{/if}
				</div>
				<div class="pista">
					<div
						class="bara"
						style:width="{Math.max(1.5, (r.valoare / maxim) * 100)}%"
						style:background={r.culoare ?? 'var(--seria-1)'}
					></div>
					<!-- valoarea stă în afara capătului barei: așa nu poate fi
					     niciodată tăiată de o bară prea scurtă -->
					<span class="val num">{fmt(r.valoare)}</span>
					<span class="pct">{procent(r.valoare)}</span>
				</div>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.bare {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		/* spațiul dintre bare le separă — fără contururi */
		gap: var(--sp-3);
		transition: opacity var(--t-base);
	}

	.palid {
		opacity: 0.45;
	}

	li {
		display: grid;
		grid-template-columns: minmax(90px, 190px) 1fr;
		align-items: center;
		gap: var(--sp-3);
		min-height: 24px;
	}

	.cap {
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.et {
		font-size: var(--fs-sm);
		color: var(--c-text);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.sub {
		font-size: 10px;
		color: var(--c-text-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.pista {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		min-width: 0;
	}

	.bara {
		height: 14px;
		/* capătul dinspre valoare rotunjit, baza pătrată */
		border-radius: 0 4px 4px 0;
		flex: none;
		transition: width var(--t-base);
	}

	.val {
		font-size: var(--fs-sm);
		font-weight: var(--fw-medium);
		font-variant-numeric: tabular-nums;
		color: var(--c-text);
		flex: none;
	}

	.pct {
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
		font-variant-numeric: tabular-nums;
		flex: none;
	}

	.gol {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		padding: var(--sp-3) 0;
	}

	@media (prefers-reduced-motion: reduce) {
		.bara,
		.bare {
			transition: none;
		}
	}
</style>
