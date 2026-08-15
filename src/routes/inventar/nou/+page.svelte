<script lang="ts">
	import { goto } from '$app/navigation';
	import ItemTypeForm from '../../../components/ItemTypeForm.svelte';
</script>

<nav class="drum" aria-label="Navigare">
	<a href="/inventar">Inventar</a>
	<span aria-hidden="true">/</span>
	<span>Articol nou</span>
</nav>

<h1>Adaugă în inventar</h1>
<p class="sub">
	Caracteristicile se schimbă după categoria aleasă — o freză are diametru și dinți, un șubler are
	domeniu de măsurare.
</p>

<ItemTypeForm onsaved={(id) => goto(`/inventar/${id}`)} oncancel={() => goto('/inventar')} />

<style>
	.drum {
		display: flex;
		gap: var(--sp-2);
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		margin-bottom: var(--sp-3);
	}

	h1 {
		margin-bottom: var(--sp-1);
	}

	.sub {
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		margin-bottom: var(--sp-5);
		max-width: 70ch;
		text-wrap: pretty;
	}
</style>
