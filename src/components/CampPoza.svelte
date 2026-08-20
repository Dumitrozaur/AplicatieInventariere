<script lang="ts">
	import Button from './Button.svelte';
	import { eImagine, MAX_OCTETI, salveazaPoza, urlPoza } from '$lib/imagini';

	interface Props {
		/** numele fisierului salvat; null cand articolul n-are poza */
		value: string | null;
		disabled?: boolean;
	}

	let { value = $bindable(), disabled = false }: Props = $props();

	let url = $state('');
	let incarc = $state(false);
	let eroare = $state('');
	let input = $state<HTMLInputElement | null>(null);

	// adresa se reface ori de cate ori se schimba poza
	$effect(() => {
		const nume = value;
		if (!nume) {
			url = '';
			return;
		}
		urlPoza(nume).then((u) => (url = u)).catch(() => (url = ''));
	});

	async function alege(e: Event) {
		const t = e.target as HTMLInputElement;
		const fisier = t.files?.[0];
		if (!fisier) return;

		eroare = '';
		if (!eImagine(fisier)) {
			eroare = 'Fișierul nu pare o imagine.';
			t.value = '';
			return;
		}
		if (fisier.size > MAX_OCTETI) {
			eroare = `Poza e prea mare (${Math.round(fisier.size / 1024 / 1024)} MB). Maxim 25 MB.`;
			t.value = '';
			return;
		}

		incarc = true;
		try {
			// Rust o roteste dupa EXIF, o micsoreaza si o salveaza in doua marimi
			value = await salveazaPoza(fisier);
		} catch (err) {
			eroare = `Nu am putut salva poza: ${err instanceof Error ? err.message : String(err)}`;
		} finally {
			incarc = false;
			t.value = '';
		}
	}

	function scoate() {
		// fisierul se sterge de pe disc abia la salvarea formularului, ca sa nu
		// pierzi poza daca te razgandesti si renunti
		value = null;
	}
</script>

<div class="camp-poza">
	<span class="eticheta">Poză</span>

	<div class="zona" class:goala={!value}>
		{#if value && url}
			<img src={url} alt="Poza articolului" />
		{:else if value}
			<span class="asteapta">se încarcă…</span>
		{:else}
			<span class="fara">fără poză</span>
		{/if}
	</div>

	<div class="butoane">
		<Button size="sm" onclick={() => input?.click()} loading={incarc} {disabled}>
			{value ? 'Schimbă' : 'Alege o poză'}
		</Button>
		{#if value}
			<Button size="sm" variant="ghost" onclick={scoate} {disabled}>Scoate</Button>
		{/if}
	</div>

	<input
		bind:this={input}
		type="file"
		accept="image/*"
		onchange={alege}
		{disabled}
		hidden
		aria-hidden="true"
		tabindex="-1"
	/>

	{#if eroare}<p class="err">{eroare}</p>{/if}
	<p class="hint">Se micșorează automat la import — o poză de telefon nu ocupă câteva MB.</p>
</div>

<style>
	.camp-poza {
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

	.zona {
		width: 100%;
		aspect-ratio: 4 / 3;
		max-height: 190px;
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface-2);
		display: grid;
		place-items: center;
		overflow: hidden;
	}

	.zona.goala {
		border-style: dashed;
	}

	img {
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.fara,
	.asteapta {
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
	}

	.butoane {
		display: flex;
		gap: var(--sp-2);
	}

	.err {
		font-size: var(--fs-xs);
		color: var(--c-danger);
		font-weight: var(--fw-medium);
		margin: 0;
	}

	.hint {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		margin: 0;
	}
</style>
