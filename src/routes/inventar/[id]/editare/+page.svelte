<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import ItemTypeForm from '../../../../components/ItemTypeForm.svelte';
	import { getItemTypeRow, type ItemTypeRow } from '$lib/inventar';

	let articol = $state<ItemTypeRow | null>(null);
	let incarc = $state(true);
	let eroare = $state('');

	const id = $derived(Number($page.params.id));

	onMount(async () => {
		try {
			articol = await getItemTypeRow(id);
			if (!articol) eroare = 'Articolul nu există sau a fost șters.';
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			incarc = false;
		}
	});
</script>

<nav class="drum" aria-label="Navigare">
	<a href="/inventar">Inventar</a>
	<span aria-hidden="true">/</span>
	{#if articol}<a href="/inventar/{articol.id}">{articol.code}</a>
		<span aria-hidden="true">/</span>{/if}
	<span>Editare</span>
</nav>

{#if incarc}
	<p class="stare">Se încarcă…</p>
{:else if eroare}
	<div class="eroare" role="alert">{eroare}</div>
{:else if articol}
	<h1>Editează {articol.code}</h1>
	<p class="sub">{articol.name}</p>

	<ItemTypeForm
		initial={articol}
		onsaved={(savedId) => goto(`/inventar/${savedId}`)}
		oncancel={() => goto(`/inventar/${id}`)}
	/>
{/if}

<style>
	.drum {
		display: flex;
		flex-wrap: wrap;
		gap: var(--sp-2);
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		margin-bottom: var(--sp-3);
	}

	h1 {
		margin-bottom: var(--sp-1);
		font-family: var(--font-mono);
	}

	.sub {
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		margin-bottom: var(--sp-5);
	}

	.stare {
		color: var(--c-text-muted);
	}

	.eroare {
		background: var(--c-danger-soft);
		border: 1px solid var(--c-danger);
		border-radius: var(--r-lg);
		padding: var(--sp-4);
	}
</style>
