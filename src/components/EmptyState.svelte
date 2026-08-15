<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		title: string;
		/** Ce sa faca utilizatorul mai departe — nu "nu exista date". */
		description?: string;
		action?: Snippet;
	}

	let { title, description, action }: Props = $props();
</script>

<div class="empty">
	<h3>{title}</h3>
	{#if description}<p>{description}</p>{/if}
	{#if action}<div class="action">{@render action()}</div>{/if}
</div>

<style>
	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: var(--sp-2);
		padding: var(--sp-7) var(--sp-4);
		color: var(--c-text-muted);
	}

	h3 {
		font-size: var(--fs-lg);
		font-weight: var(--fw-medium);
		color: var(--c-text);
	}

	p {
		font-size: var(--fs-md);
		max-width: 46ch;
		text-wrap: pretty;
	}

	.action {
		margin-top: var(--sp-3);
	}
</style>
