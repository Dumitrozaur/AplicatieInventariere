<script lang="ts">
	interface Props {
		value: number;
		limit: number | null;
		/** 'pieces' -> "1 240 / 3 000 piese", 'hours' -> "... ore" */
		kind?: 'pieces' | 'hours' | null;
		/** pragul de avertizare, implicit 80% */
		warnAt?: number;
		compact?: boolean;
	}

	let { value, limit, kind = 'pieces', warnAt = 0.8, compact = false }: Props = $props();

	const ratio = $derived(limit && limit > 0 ? value / limit : null);
	const pct = $derived(ratio === null ? 0 : Math.min(100, Math.round(ratio * 100)));

	const level = $derived(
		ratio === null ? 'none' : ratio >= 1 ? 'critic' : ratio >= warnAt ? 'warn' : 'ok'
	);

	const unitLabel = $derived(kind === 'hours' ? 'ore' : 'piese');

	// Spatiu ca separator de mii: 3000 -> "3 000". Se citeste mult mai repede
	// dintr-o privire decat "3000", si nu se confunda cu zecimalele.
	function fmt(n: number): string {
		return Math.round(n).toLocaleString('ro-RO').replace(/ /g, ' ');
	}
</script>

{#if limit === null || limit <= 0}
	<span class="none" title="Nu are durată de viață stabilită">
		<span class="num">{fmt(value)}</span>
		{unitLabel}
	</span>
{:else}
	<div class="wear {level}" class:compact>
		<div
			class="track"
			role="progressbar"
			aria-valuenow={pct}
			aria-valuemin="0"
			aria-valuemax="100"
			aria-label="Uzură: {pct}% din durata de viață"
		>
			<div class="fill" style:width="{pct}%"></div>
		</div>
		<span class="text">
			<span class="num">{fmt(value)}</span><span class="sep">/</span><span class="num lim"
				>{fmt(limit)}</span
			>
			{#if !compact}<span class="unit">{unitLabel}</span>{/if}
			<!-- procentul e redundant vizual, dar e singurul lucru citibil de un
			     cititor de ecran si singurul care nu depinde de culoare -->
			<span class="pct {level}">{pct}%</span>
		</span>
	</div>
{/if}

<style>
	.wear {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 120px;
	}

	.compact {
		min-width: 90px;
	}

	.track {
		height: 4px;
		border-radius: var(--r-full);
		background: var(--c-surface-2);
		overflow: hidden;
	}

	.fill {
		height: 100%;
		border-radius: var(--r-full);
		transition: width var(--t-base);
	}

	.ok .fill {
		background: var(--c-success);
	}
	.warn .fill {
		background: var(--c-warn);
	}
	.critic .fill {
		background: var(--c-danger);
	}

	.text {
		display: flex;
		align-items: baseline;
		gap: 3px;
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		white-space: nowrap;
	}

	.num {
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		color: var(--c-text);
	}

	.lim,
	.sep,
	.unit {
		color: var(--c-text-muted);
	}

	.pct {
		margin-left: auto;
		font-weight: var(--fw-semibold);
		font-family: var(--font-mono);
	}

	.pct.ok {
		color: var(--c-text-muted);
	}
	.pct.warn {
		color: var(--c-warn);
	}
	.pct.critic {
		color: var(--c-danger);
	}

	.none {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		white-space: nowrap;
	}

	@media (prefers-reduced-motion: reduce) {
		.fill {
			transition: none;
		}
	}
</style>
