<script lang="ts">
	interface Props {
		titlu: string;
		faza: string;
		descriere: string;
		/** ce va putea face utilizatorul aici, cand faza e gata */
		puncte: string[];
	}

	let { titlu, faza, descriere, puncte }: Props = $props();
</script>

<h1>{titlu}</h1>

<div class="panou">
	<p class="faza">{faza}</p>
	<p class="desc">{descriere}</p>
	<ul>
		{#each puncte as p (p)}
			<li>{p}</li>
		{/each}
	</ul>
</div>

<style>
	h1 {
		margin-bottom: var(--sp-4);
	}

	.panou {
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		padding: var(--sp-5);
		max-width: 620px;
	}

	.faza {
		display: inline-block;
		font-size: var(--fs-xs);
		font-weight: var(--fw-medium);
		color: var(--c-text-muted);
		background: var(--c-surface-2);
		border-radius: var(--r-full);
		padding: 2px var(--sp-3);
		margin-bottom: var(--sp-3);
	}

	.desc {
		color: var(--c-text);
		margin-bottom: var(--sp-3);
		max-width: 65ch;
		text-wrap: pretty;
	}

	ul {
		margin: 0;
		padding-left: var(--sp-5);
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		display: flex;
		flex-direction: column;
		gap: var(--sp-1);
	}
</style>
