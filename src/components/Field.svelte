<script lang="ts">
	interface Props {
		label: string;
		value: string | number | null;
		type?: 'text' | 'number' | 'select' | 'textarea';
		options?: string[];
		placeholder?: string;
		/** unitatea de masura, afisata in interiorul campului, la dreapta */
		suffix?: string;
		hint?: string;
		error?: string;
		required?: boolean;
		disabled?: boolean;
		autofocus?: boolean;
		step?: number;
		min?: number;
		max?: number;
		/** lasa campul sa ocupe toata latimea randului din grila */
		wide?: boolean;
		id?: string;
		oninput?: () => void;
	}

	let {
		label,
		value = $bindable(),
		type = 'text',
		options = [],
		placeholder,
		suffix,
		hint,
		error,
		required = false,
		disabled = false,
		autofocus = false,
		step,
		min,
		max,
		wide = false,
		id,
		oninput
	}: Props = $props();

	// Fiecare camp are nevoie de un id stabil ca <label for> sa functioneze:
	// fara el, click pe eticheta nu focuseaza campul si cititoarele de ecran
	// nu stiu ce descrie eticheta.
	const generat = `f${Math.random().toString(36).slice(2, 9)}`;
	const uid = $derived(id ?? generat);
	const describedBy = $derived(error ? `${uid}-err` : hint ? `${uid}-hint` : undefined);
</script>

<div class="field" class:wide class:has-error={!!error}>
	<label for={uid}>
		{label}{#if required}<span class="req" aria-hidden="true">*</span>{/if}
	</label>

	<div class="control">
		{#if type === 'select'}
			<select
				id={uid}
				bind:value
				{disabled}
				{required}
				aria-invalid={!!error}
				aria-describedby={describedBy}
				onchange={oninput}
			>
				<option value="">—</option>
				{#each options as o (o)}
					<option value={o}>{o}</option>
				{/each}
			</select>
		{:else if type === 'textarea'}
			<textarea
				id={uid}
				bind:value
				{placeholder}
				{disabled}
				{required}
				rows="3"
				aria-invalid={!!error}
				aria-describedby={describedBy}
				oninput={oninput}
			></textarea>
		{:else if type === 'number'}
			<!-- svelte-ignore a11y_autofocus -->
			<input
				id={uid}
				type="number"
				bind:value
				{placeholder}
				{disabled}
				{required}
				{step}
				{min}
				{max}
				{autofocus}
				inputmode="decimal"
				aria-invalid={!!error}
				aria-describedby={describedBy}
				oninput={oninput}
			/>
		{:else}
			<!-- svelte-ignore a11y_autofocus -->
			<input
				id={uid}
				type="text"
				bind:value
				{placeholder}
				{disabled}
				{required}
				{autofocus}
				aria-invalid={!!error}
				aria-describedby={describedBy}
				oninput={oninput}
			/>
		{/if}

		{#if suffix}<span class="suffix" aria-hidden="true">{suffix}</span>{/if}
	</div>

	{#if error}
		<p class="err" id="{uid}-err">{error}</p>
	{:else if hint}
		<p class="hint" id="{uid}-hint">{hint}</p>
	{/if}
</div>

<style>
	.field {
		display: flex;
		flex-direction: column;
		gap: var(--sp-1);
		min-width: 0;
	}

	.wide {
		grid-column: 1 / -1;
	}

	label {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		font-weight: var(--fw-medium);
	}

	.req {
		color: var(--c-danger);
		margin-left: 2px;
	}

	.control {
		position: relative;
		display: flex;
	}

	input,
	select,
	textarea {
		width: 100%;
		min-width: 0;
		height: 32px;
		padding: 0 var(--sp-3);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
		transition:
			border-color var(--t-fast),
			background var(--t-fast);
	}

	textarea {
		height: auto;
		padding: var(--sp-2) var(--sp-3);
		resize: vertical;
		line-height: var(--lh-base);
	}

	select {
		cursor: pointer;
		/* spatiu pentru sageata proprie a sistemului */
		padding-right: var(--sp-2);
	}

	input::placeholder,
	textarea::placeholder {
		/* la fel de lizibil ca textul de corp — un placeholder gri deschis
		   e cel mai frecvent esec de contrast */
		color: var(--c-text-faint);
	}

	input:hover:not(:disabled),
	select:hover:not(:disabled),
	textarea:hover:not(:disabled) {
		border-color: var(--c-text-faint);
	}

	input:focus,
	select:focus,
	textarea:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	input:disabled,
	select:disabled,
	textarea:disabled {
		background: var(--c-surface-2);
		color: var(--c-text-faint);
		cursor: not-allowed;
	}

	.has-error input,
	.has-error select,
	.has-error textarea {
		border-color: var(--c-danger);
	}

	.has-error input:focus,
	.has-error select:focus,
	.has-error textarea:focus {
		box-shadow: 0 0 0 3px var(--c-danger-soft);
	}

	/* Unitatea de masura sta in camp, la dreapta; textul ii face loc */
	.suffix {
		position: absolute;
		right: var(--sp-3);
		top: 50%;
		transform: translateY(-50%);
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		pointer-events: none;
	}

	.control:has(.suffix) input {
		padding-right: 3.25rem;
	}

	/* Sagetile de incrementare fura spatiu si nu se folosesc la tastatura */
	input[type='number']::-webkit-outer-spin-button,
	input[type='number']::-webkit-inner-spin-button {
		appearance: none;
		margin: 0;
	}

	input[type='number'] {
		appearance: textfield;
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
	}

	.hint,
	.err {
		font-size: var(--fs-xs);
		margin: 0;
	}

	.hint {
		color: var(--c-text-muted);
	}

	.err {
		color: var(--c-danger);
		font-weight: var(--fw-medium);
	}
</style>
