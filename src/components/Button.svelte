<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
		size?: 'sm' | 'md';
		type?: 'button' | 'submit' | 'reset';
		disabled?: boolean;
		loading?: boolean;
		title?: string;
		href?: string;
		onclick?: (e: MouseEvent) => void;
		children: Snippet;
	}

	let {
		variant = 'secondary',
		size = 'md',
		type = 'button',
		disabled = false,
		loading = false,
		title,
		href,
		onclick,
		children
	}: Props = $props();

	// In timpul incarcarii butonul ramane focusabil, dar nu mai raspunde:
	// altfel utilizatorul pierde pozitia din pagina la fiecare salvare.
	const inert = $derived(disabled || loading);
</script>

{#if href}
	<a
		class="btn {variant} {size}"
		class:disabled={inert}
		{href}
		{title}
		aria-disabled={inert}
		tabindex={inert ? -1 : 0}
	>
		{@render children()}
	</a>
{:else}
	<button
		class="btn {variant} {size}"
		class:is-loading={loading}
		{type}
		{title}
		disabled={inert}
		onclick={onclick}
	>
		{#if loading}<span class="spinner" aria-hidden="true"></span>{/if}
		<span class="label">{@render children()}</span>
	</button>
{/if}

<style>
	.btn {
		--h: 30px;
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--sp-2);
		height: var(--h);
		padding: 0 var(--sp-3);
		border: 1px solid transparent;
		border-radius: var(--r-md);
		background: transparent;
		color: var(--c-text);
		font-size: var(--fs-md);
		font-weight: var(--fw-medium);
		line-height: 1;
		white-space: nowrap;
		cursor: pointer;
		text-decoration: none;
		transition:
			background var(--t-fast),
			border-color var(--t-fast),
			color var(--t-fast);
	}

	.btn.sm {
		--h: 26px;
		padding: 0 var(--sp-2);
		font-size: var(--fs-sm);
	}

	.btn:hover:not(:disabled):not(.disabled) {
		text-decoration: none;
	}

	/* --- primary: auriu cu text închis, nu alb — auriul e prea luminos
	   ca textul alb să treacă pragul de contrast --- */
	.primary {
		background: var(--c-accent-fill);
		border-color: var(--c-accent-fill);
		color: var(--c-accent-ink);
	}
	.primary:hover:not(:disabled) {
		background: var(--c-accent-fill-h);
		border-color: var(--c-accent-fill-h);
	}
	.primary:active:not(:disabled) {
		filter: brightness(0.94);
	}

	/* --- secondary --- */
	.secondary {
		background: var(--c-surface);
		border-color: var(--c-border-strong);
		color: var(--c-text);
	}
	.secondary:hover:not(:disabled) {
		background: var(--c-surface-hover);
	}
	.secondary:active:not(:disabled) {
		background: var(--c-surface-2);
	}

	/* --- ghost --- */
	.ghost {
		color: var(--c-text-muted);
	}
	.ghost:hover:not(:disabled) {
		background: var(--c-surface-hover);
		color: var(--c-text);
	}

	/* --- danger --- */
	.danger {
		background: transparent;
		border-color: var(--c-border-strong);
		color: var(--c-danger);
	}
	.danger:hover:not(:disabled) {
		background: var(--c-danger-soft);
		border-color: var(--c-danger);
	}

	/* --- dezactivat --- */
	.btn:disabled,
	.btn.disabled {
		opacity: 0.45;
		cursor: not-allowed;
		pointer-events: none;
	}

	/* --- incarcare --- */
	.is-loading .label {
		opacity: 0.6;
	}

	.spinner {
		width: 12px;
		height: 12px;
		border: 2px solid currentColor;
		border-right-color: transparent;
		border-radius: var(--r-full);
		animation: spin 620ms linear infinite;
		flex: none;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	/* Fara animatie: aratam progresul prin pulsatie de opacitate, nu prin rotire */
	@media (prefers-reduced-motion: reduce) {
		.spinner {
			animation: pulse 1s ease-in-out infinite;
		}
		@keyframes pulse {
			50% {
				opacity: 0.35;
			}
		}
	}
</style>
