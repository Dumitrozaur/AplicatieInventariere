<script lang="ts">
	import { UNIT_STATUS_LABEL, type UnitStatus } from '$lib/types';

	interface Props {
		status: UnitStatus;
		size?: 'sm' | 'md';
	}

	let { status, size = 'md' }: Props = $props();

	/**
	 * Fiecare stare are ALT SEMN, nu doar alta culoare.
	 *
	 * Principiul 5 din PRODUCT.md: ecranul e citit sub neon, uneori de la doi metri,
	 * pe monitoare de calitate indoielnica. Daca singura diferenta dintre "in uz" si
	 * "uzat" ar fi nuanta, jumatate din informatie s-ar pierde. Semnul si eticheta
	 * text raman lizibile oricum.
	 */
	const MARK: Record<UnitStatus, string> = {
		nou: '●',
		in_uz: '■',
		uzat: '▲',
		la_reascutit: '○',
		in_reparatie: '□',
		casat: '✕'
	};
</script>

<span class="badge {status} {size}">
	<span class="mark" aria-hidden="true">{MARK[status]}</span>
	{UNIT_STATUS_LABEL[status]}
</span>

<style>
	.badge {
		display: inline-flex;
		align-items: center;
		gap: var(--sp-2);
		padding: 2px var(--sp-2);
		border-radius: var(--r-full);
		background: var(--c-surface-2);
		font-size: var(--fs-xs);
		font-weight: var(--fw-medium);
		white-space: nowrap;
		line-height: 1.6;
	}

	.sm {
		font-size: 11px;
		padding: 1px var(--sp-2);
	}

	.mark {
		font-size: 9px;
		line-height: 1;
	}

	.nou .mark {
		color: var(--c-st-nou);
	}
	.in_uz .mark {
		color: var(--c-st-in-uz);
	}
	.uzat .mark {
		color: var(--c-st-uzat);
	}
	.la_reascutit .mark {
		color: var(--c-st-reascutit);
	}
	.in_reparatie .mark {
		color: var(--c-st-reparatie);
	}
	.casat {
		color: var(--c-text-faint);
	}
	.casat .mark {
		color: var(--c-st-casat);
	}
</style>
