<script lang="ts">
	import type { TipSculaOptiune } from '$lib/productie';

	interface Props {
		/** id-urile tipurilor de scula alese */
		value: number[];
		optiuni: TipSculaOptiune[];
		disabled?: boolean;
	}

	let { value = $bindable([]), optiuni, disabled = false }: Props = $props();

	/**
	 * Lista din care alegi arata doar ce n-ai ales deja.
	 *
	 * Constrangerea UNIQUE din baza ar respinge oricum un duplicat, dar o eroare
	 * SQL pentru o greseala evidenta e o pedeapsa nemeritata — mai bine nu-i dam
	 * ocazia sa apara.
	 */
	const disponibile = $derived(optiuni.filter((o) => !value.includes(o.id)));
	const alese = $derived(
		value.map((id) => optiuni.find((o) => o.id === id)).filter((o) => o !== undefined)
	);

	let deAdaugat = $state<number | ''>('');

	function adauga() {
		if (deAdaugat === '') return;
		value = [...value, Number(deAdaugat)];
		deAdaugat = '';
	}

	function scoate(id: number) {
		value = value.filter((v) => v !== id);
	}
</script>

<div class="scule">
	<span class="eticheta">Scule folosite</span>

	{#if alese.length > 0}
		<ul class="alese">
			{#each alese as o (o.id)}
				<li class:fara-bucati={o.bucati === 0}>
					<span class="cod">{o.code}</span>
					<span class="nume">{o.name}</span>
					{#if o.bucati === 0}
						<span class="avert" title="Toate bucățile sunt casate sau în reparație">
							fără bucăți disponibile
						</span>
					{/if}
					<button type="button" onclick={() => scoate(o.id)} {disabled} aria-label="Scoate {o.code}">
						×
					</button>
				</li>
			{/each}
		</ul>
	{/if}

	{#if disponibile.length > 0}
		<div class="adaugare">
			<select bind:value={deAdaugat} {disabled} aria-label="Adaugă o sculă">
				<option value="">Alege o sculă…</option>
				{#each disponibile as o (o.id)}
					<option value={o.id}>{o.code} — {o.name}</option>
				{/each}
			</select>
			<button type="button" onclick={adauga} disabled={disabled || deAdaugat === ''}>Adaugă</button>
		</div>
	{:else if optiuni.length === 0}
		<p class="gol">
			Nu ai nicio sculă cu contor de piese în inventar. Adaugă una și revino aici.
		</p>
	{/if}

	<p class="explic">
		{#if alese.length > 1}
			Când notezi producția acestei piese, contorul fiecăreia dintre cele {alese.length} crește cu
			cantitatea produsă.
		{:else if alese.length === 1}
			Când notezi producția acestei piese, contorul ei crește cu cantitatea produsă.
		{:else}
			Opțional. Sculele alese aici apar completate singure în formularul de producție.
		{/if}
	</p>
</div>

<style>
	.scule {
		grid-column: 1 / -1;
		display: flex;
		flex-direction: column;
		gap: var(--sp-2);
		min-width: 0;
	}

	.eticheta {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		font-weight: var(--fw-medium);
	}

	.alese {
		list-style: none;
		display: flex;
		flex-wrap: wrap;
		gap: var(--sp-2);
		margin: 0;
		padding: 0;
	}

	.alese li {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		padding: var(--sp-1) var(--sp-1) var(--sp-1) var(--sp-2);
		background: var(--c-surface-2);
		border: 1px solid var(--c-border);
		border-radius: var(--r-md);
		font-size: var(--fs-sm);
	}

	.alese li.fara-bucati {
		border-color: var(--c-warn);
	}

	.cod {
		font-family: var(--font-mono);
		font-weight: var(--fw-semibold);
	}

	.nume {
		color: var(--c-text-muted);
	}

	.avert {
		font-size: var(--fs-xs);
		color: var(--c-warn);
		font-weight: var(--fw-medium);
	}

	.alese button {
		border: none;
		background: transparent;
		color: var(--c-text-muted);
		font-size: 16px;
		line-height: 1;
		padding: 2px 6px;
		border-radius: var(--r-sm);
		cursor: pointer;
	}

	.alese button:hover:not(:disabled) {
		background: var(--c-danger-soft);
		color: var(--c-danger);
	}

	.adaugare {
		display: flex;
		gap: var(--sp-2);
		flex-wrap: wrap;
	}

	select {
		flex: 1 1 220px;
		min-width: 0;
		height: 32px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
		cursor: pointer;
	}

	select:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.adaugare button {
		height: 32px;
		padding: 0 var(--sp-3);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-sm);
		cursor: pointer;
	}

	.adaugare button:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.explic,
	.gol {
		margin: 0;
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
	}
</style>
