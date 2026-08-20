<script lang="ts">
	import { onMount, tick } from 'svelte';
	import Button from '../../components/Button.svelte';
	import EmptyState from '../../components/EmptyState.svelte';
	import Field from '../../components/Field.svelte';
	import {
		createTask,
		deleteTask,
		eDoarZi,
		etichetaRecurenta,
		finalizeaza,
		laTermen,
		listLegaturi,
		listTasks,
		oraDin,
		RECURENTE,
		setStatus,
		updateTask,
		urgenta,
		URGENTA_ETICHETA,
		ziDin,
		type LegaturaOptiune,
		type TaskRow,
		type Urgenta
	} from '$lib/taskuri';
	import { reevalueaza } from '$lib/alerte';
	import { today, TASK_PRIORITY_LABEL, type TaskPriority } from '$lib/types';

	const GRUPE: Urgenta[] = ['depasit', 'azi', 'saptamana', 'mai_tarziu', 'fara_termen'];

	let taskuri = $state<TaskRow[]>([]);
	let legaturi = $state<LegaturaOptiune[]>([]);
	let araFacute = $state(false);
	let incarc = $state(true);
	let eroare = $state('');
	let mesaj = $state('');

	// adaugare rapida
	let titluNou = $state('');
	let dataNoua = $state(today());
	let adaug = $state(false);
	let inputTitlu = $state<HTMLInputElement | null>(null);

	// editare desfasurata
	let editId = $state<number | null>(null);
	let eTitlu = $state('');
	let eDescriere = $state('');
	let eZi = $state('');
	let eOra = $state('');
	let eFaraTermen = $state(false);
	let ePrioritate = $state<TaskPriority>('normala');
	let eRecurenta = $state('');
	let eLegatura = $state('');
	let eSalvez = $state(false);
	let confirmSterg = $state<number | null>(null);

	const grupate = $derived.by(() => {
		const h = new Map<Urgenta, TaskRow[]>();
		for (const g of GRUPE) h.set(g, []);
		for (const t of taskuri) h.get(urgenta(t))!.push(t);
		return GRUPE.map((g) => ({ grup: g, randuri: h.get(g)! })).filter((x) => x.randuri.length > 0);
	});

	const grupateLegaturi = $derived.by(() => {
		const h = new Map<string, LegaturaOptiune[]>();
		for (const l of legaturi) {
			if (!h.has(l.grup)) h.set(l.grup, []);
			h.get(l.grup)!.push(l);
		}
		return [...h.entries()];
	});

	async function incarca() {
		try {
			taskuri = await listTasks(araFacute ? 'facute' : 'active');
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		}
	}

	onMount(async () => {
		try {
			legaturi = await listLegaturi();
			await incarca();
		} finally {
			incarc = false;
			await tick();
			inputTitlu?.focus();
		}
	});

	function anunta(t: string) {
		mesaj = t;
		setTimeout(() => (mesaj = ''), 4000);
	}

	async function adaugaRapid(e: Event) {
		e.preventDefault();
		if (!titluNou.trim()) return;
		adaug = true;
		try {
			await createTask({
				title: titluNou,
				due_at: dataNoua ? laTermen(dataNoua) : null,
				priority: 'normala'
			});
			titluNou = '';
			await incarca();
			await tick();
			inputTitlu?.focus();
		} catch (err) {
			eroare = err instanceof Error ? err.message : String(err);
		} finally {
			adaug = false;
		}
	}

	async function bifeaza(t: TaskRow) {
		const urmatorul = await finalizeaza(t);
		anunta(
			urmatorul
				? `Gata. Următorul „${t.title}" e pe ${ziDin(urmatorul)}.`
				: `„${t.title}" e făcut.`
		);
		await incarca();
		// termenul bifat nu mai e scadent: alerta lui trebuie să dispară acum,
		// nu peste un sfert de oră
		await reevalueaza();
	}

	async function redeschide(t: TaskRow) {
		await setStatus(t.id, 'deschis');
		await incarca();
	}

	function deschideEditare(t: TaskRow) {
		if (editId === t.id) {
			editId = null;
			return;
		}
		editId = t.id;
		eTitlu = t.title;
		eDescriere = t.description ?? '';
		eFaraTermen = !t.due_at;
		eZi = t.due_at ? ziDin(t.due_at) : today();
		eOra = t.due_at && !eDoarZi(t.due_at) ? oraDin(t.due_at) : '';
		ePrioritate = t.priority;
		eRecurenta = t.recurrence ?? '';
		eLegatura = t.link_type && t.link_id ? `${t.link_type}:${t.link_id}` : '';
	}

	async function salveaza(t: TaskRow) {
		if (!eTitlu.trim()) return;
		eSalvez = true;
		try {
			const [tip, id] = eLegatura ? eLegatura.split(':') : [null, null];
			await updateTask(t.id, {
				title: eTitlu,
				description: eDescriere || null,
				due_at: eFaraTermen ? null : laTermen(eZi, eOra),
				priority: ePrioritate,
				recurrence: eRecurenta || null,
				link_type: (tip as 'unit' | 'item_type' | 'part' | null) ?? null,
				link_id: id ? Number(id) : null
			});
			editId = null;
			anunta('Salvat.');
			await incarca();
		} catch (err) {
			eroare = err instanceof Error ? err.message : String(err);
		} finally {
			eSalvez = false;
		}
	}

	async function sterge(t: TaskRow) {
		await deleteTask(t.id);
		confirmSterg = null;
		editId = null;
		anunta(`„${t.title}" a fost șters.`);
		await incarca();
	}

	function dataScurta(due: string): string {
		const zi = ziDin(due);
		const [a, l, z] = zi.split('-').map(Number);
		const d = new Date(a, l - 1, z);
		const txt = d.toLocaleDateString('ro-RO', { day: 'numeric', month: 'short' });
		return eDoarZi(due) ? txt : `${txt}, ${oraDin(due)}`;
	}

	async function comutaFacute() {
		araFacute = !araFacute;
		editId = null;
		incarc = true;
		await incarca();
		incarc = false;
	}
</script>

<header class="head">
	<div>
		<h1>Task-uri</h1>
		<p class="sub">Ce trebuie făcut, cu termenul fiecăruia.</p>
	</div>
	<Button onclick={comutaFacute}>
		{araFacute ? 'Vezi ce e de făcut' : 'Vezi ce e făcut'}
	</Button>
</header>

{#if mesaj}<p class="alerta buna" role="status">{mesaj}</p>{/if}
{#if eroare}
	<p class="alerta rea" role="alert">
		{eroare}
		<button class="inchide" onclick={() => (eroare = '')} aria-label="Închide">✕</button>
	</p>
{/if}

{#if !araFacute}
	<form class="rapid" onsubmit={adaugaRapid}>
		<input
			bind:this={inputTitlu}
			bind:value={titluNou}
			placeholder="Ce trebuie făcut?"
			aria-label="Titlul task-ului"
			disabled={adaug}
		/>
		<input type="date" bind:value={dataNoua} aria-label="Termen" disabled={adaug} />
		<Button type="submit" variant="primary" loading={adaug} disabled={!titluNou.trim()}>
			Adaugă
		</Button>
	</form>
	<p class="ajutor">
		Scrii, apeși <kbd>Enter</kbd>, gata. Prioritatea, repetarea și legătura cu o sculă se pun
		după, dând click pe task.
	</p>
{/if}

{#if incarc}
	<p class="stare">Se încarcă…</p>
{:else if taskuri.length === 0}
	<div class="panou">
		<EmptyState
			title={araFacute ? 'Nimic terminat încă' : 'Niciun task deschis'}
			description={araFacute
				? 'Aici ajung task-urile bifate. Cele care se repetă apar din nou, cu termenul următor.'
				: 'Adaugă lucrurile care altfel se uită: comandat plăcuțe, verificat presiunea, dus șublerul la calibrare.'}
		/>
	</div>
{:else}
	{#each grupate as g (g.grup)}
		<section class="grup">
			<h2 class={g.grup}>
				{araFacute ? 'Terminate' : URGENTA_ETICHETA[g.grup]}
				<span class="cate">{g.randuri.length}</span>
			</h2>

			<ul class="lista">
				{#each g.randuri as t (t.id)}
					<li class="task" class:desfasurat={editId === t.id} class:facut={araFacute}>
						<div class="rand">
							<button
								class="bifa"
								class:bifat={araFacute}
								onclick={() => (araFacute ? redeschide(t) : bifeaza(t))}
								aria-label={araFacute ? 'Redeschide „{t.title}”' : 'Marchează „{t.title}” ca făcut'}
								title={araFacute ? 'Redeschide' : 'Marchează ca făcut'}
							>
								{araFacute ? '✓' : ''}
							</button>

							<button class="corp" onclick={() => deschideEditare(t)}>
								<span class="titlu">{t.title}</span>
								<span class="insemne">
									{#if t.priority === 'urgenta' || t.priority === 'ridicata'}
										<span class="prio {t.priority}">
											<span aria-hidden="true">{t.priority === 'urgenta' ? '!!' : '!'}</span>
											{TASK_PRIORITY_LABEL[t.priority]}
										</span>
									{/if}
									{#if t.recurrence}
										<span class="repeta" title="Se repetă">↻ {etichetaRecurenta(t.recurrence)}</span>
									{/if}
									{#if t.link_label}
										<span class="legat" title={t.link_nume ?? ''}>
											<span class="mono">{t.link_label}</span>
										</span>
									{/if}
									{#if t.description}<span class="are-desc" title="Are descriere">≡</span>{/if}
								</span>
							</button>

							{#if t.due_at}
								<span class="termen {g.grup}">{dataScurta(t.due_at)}</span>
							{:else}
								<span class="termen fara">—</span>
							{/if}
						</div>

						{#if editId === t.id}
							<div class="editor">
								<div class="grila">
									<Field label="Titlu" bind:value={eTitlu} required wide disabled={eSalvez} />

									<div class="camp">
										<label for="prio-{t.id}">Prioritate</label>
										<select id="prio-{t.id}" bind:value={ePrioritate} disabled={eSalvez}>
											{#each Object.entries(TASK_PRIORITY_LABEL) as [v, l] (v)}
												<option value={v}>{l}</option>
											{/each}
										</select>
									</div>

									<div class="camp">
										<label for="rec-{t.id}">Se repetă</label>
										<select id="rec-{t.id}" bind:value={eRecurenta} disabled={eSalvez}>
											{#each RECURENTE as r (r.valoare)}
												<option value={r.valoare}>{r.eticheta}</option>
											{/each}
										</select>
									</div>

									<div class="camp">
										<label for="zi-{t.id}">Termen</label>
										<div class="termen-randuri">
											<input
												id="zi-{t.id}"
												type="date"
												bind:value={eZi}
												disabled={eSalvez || eFaraTermen}
											/>
											<input
												type="time"
												bind:value={eOra}
												disabled={eSalvez || eFaraTermen}
												aria-label="Oră (opțional)"
												title="Opțional. Gol = sfârșitul zilei."
											/>
										</div>
										<label class="bifa-mica">
											<input type="checkbox" bind:checked={eFaraTermen} disabled={eSalvez} />
											fără termen
										</label>
									</div>

									<div class="camp">
										<label for="leg-{t.id}">Legat de</label>
										<select id="leg-{t.id}" bind:value={eLegatura} disabled={eSalvez}>
											<option value="">— nimic —</option>
											{#each grupateLegaturi as [grup, optiuni] (grup)}
												<optgroup label={grup}>
													{#each optiuni as o (o.tip + o.id)}
														<option value="{o.tip}:{o.id}">{o.eticheta} · {o.nume}</option>
													{/each}
												</optgroup>
											{/each}
										</select>
									</div>

									<Field
										label="Descriere"
										type="textarea"
										bind:value={eDescriere}
										wide
										disabled={eSalvez}
									/>
								</div>

								{#if eRecurenta}
									<p class="nota-rec">
										Când bifezi acest task, se creează automat următorul, calculat din termenul
										acesta. Cel bifat rămâne în istoric.
									</p>
								{/if}

								<div class="actiuni">
									<Button variant="primary" onclick={() => salveaza(t)} loading={eSalvez}>
										Salvează
									</Button>
									<Button onclick={() => (editId = null)} disabled={eSalvez}>Renunță</Button>
									<span class="spatiu"></span>
									{#if confirmSterg === t.id}
										<span class="confirma">
											Sigur?
											<Button size="sm" variant="danger" onclick={() => sterge(t)}>Șterge</Button>
											<Button size="sm" variant="ghost" onclick={() => (confirmSterg = null)}>Nu</Button>
										</span>
									{:else}
										<Button variant="danger" onclick={() => (confirmSterg = t.id)}>Șterge</Button>
									{/if}
								</div>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/each}
{/if}

<style>
	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--sp-4);
		margin-bottom: var(--sp-4);
	}

	.sub {
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		margin-top: var(--sp-1);
	}

	.rapid {
		display: flex;
		gap: var(--sp-2);
		max-width: 760px;
	}

	.rapid input {
		height: 36px;
		padding: 0 var(--sp-3);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
	}

	/* campul de titlu n-are atribut type, deci ia tot spatiul ramas */
	.rapid input:not([type]) {
		flex: 1;
	}

	.rapid input[type='date'] {
		font-family: var(--font-mono);
		flex: none;
	}

	.rapid input::placeholder {
		color: var(--c-text-faint);
	}

	.rapid input:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.ajutor {
		margin: var(--sp-2) 0 var(--sp-5);
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
	}

	kbd {
		font-family: var(--font-mono);
		font-size: 10px;
		background: var(--c-surface-2);
		border: 1px solid var(--c-border);
		border-radius: var(--r-sm);
		padding: 1px 4px;
	}

	.grup {
		margin-bottom: var(--sp-5);
		max-width: 900px;
	}

	h2 {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		font-size: var(--fs-xs);
		font-weight: var(--fw-semibold);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--c-text-muted);
		margin-bottom: var(--sp-2);
	}

	h2.depasit {
		color: var(--c-danger);
	}

	h2.azi {
		color: var(--c-warn);
	}

	.cate {
		background: var(--c-surface-2);
		border-radius: var(--r-full);
		padding: 0 var(--sp-2);
		font-family: var(--font-mono);
		color: var(--c-text-muted);
	}

	.lista {
		list-style: none;
		margin: 0;
		padding: 0;
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		overflow: hidden;
	}

	.task {
		border-bottom: 1px solid var(--c-border);
	}

	.task:last-child {
		border-bottom: 0;
	}

	.task.desfasurat {
		background: var(--c-surface-2);
	}

	.rand {
		display: flex;
		align-items: center;
		gap: var(--sp-3);
		padding: var(--sp-2) var(--sp-3);
	}

	.rand:hover {
		background: var(--c-surface-hover);
	}

	.bifa {
		flex: none;
		width: 20px;
		height: 20px;
		border: 1.5px solid var(--c-border-strong);
		border-radius: var(--r-sm);
		background: var(--c-surface);
		cursor: pointer;
		color: var(--c-success);
		font-size: 12px;
		line-height: 1;
		display: grid;
		place-items: center;
		transition:
			border-color var(--t-fast),
			background var(--t-fast);
	}

	.bifa:hover {
		border-color: var(--c-success);
		background: var(--c-success-soft);
	}

	.bifa.bifat {
		border-color: var(--c-success);
		background: var(--c-success-soft);
	}

	.corp {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: baseline;
		gap: var(--sp-3);
		flex-wrap: wrap;
		border: 0;
		background: transparent;
		padding: var(--sp-1) 0;
		text-align: left;
		cursor: pointer;
		color: inherit;
		font: inherit;
	}

	.titlu {
		font-size: var(--fs-md);
	}

	.facut .titlu {
		color: var(--c-text-muted);
		text-decoration: line-through;
	}

	.insemne {
		display: inline-flex;
		align-items: center;
		gap: var(--sp-3);
		flex-wrap: wrap;
		font-size: var(--fs-xs);
	}

	/* Prioritatea are si semn, nu doar culoare: "!" si "!!" se citesc
	   si pe un monitor prost, sub neon. */
	.prio {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-weight: var(--fw-medium);
	}

	.prio.ridicata {
		color: var(--c-warn);
	}

	.prio.urgenta {
		color: var(--c-danger);
	}

	.repeta,
	.legat,
	.are-desc {
		color: var(--c-text-muted);
	}

	.mono {
		font-family: var(--font-mono);
	}

	.termen {
		flex: none;
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}

	.termen.depasit {
		color: var(--c-danger);
		font-weight: var(--fw-semibold);
	}

	.termen.azi {
		color: var(--c-warn);
		font-weight: var(--fw-medium);
	}

	.termen.fara {
		color: var(--c-text-faint);
	}

	.editor {
		padding: var(--sp-3) var(--sp-3) var(--sp-4) calc(20px + var(--sp-3) * 2);
		border-top: 1px solid var(--c-border);
	}

	.grila {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
		gap: var(--sp-3) var(--sp-4);
	}

	.camp {
		display: flex;
		flex-direction: column;
		gap: var(--sp-1);
		min-width: 0;
	}

	label {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		font-weight: var(--fw-medium);
	}

	select,
	.termen-randuri input {
		height: 32px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
		min-width: 0;
	}

	select {
		cursor: pointer;
		width: 100%;
	}

	.termen-randuri {
		display: flex;
		gap: var(--sp-2);
	}

	.termen-randuri input {
		font-family: var(--font-mono);
		flex: 1;
	}

	select:focus,
	.termen-randuri input:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.bifa-mica {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		font-weight: var(--fw-normal);
		cursor: pointer;
		margin-top: 2px;
	}

	.bifa-mica input {
		cursor: pointer;
	}

	.nota-rec {
		margin: var(--sp-3) 0 0;
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		max-width: 70ch;
		text-wrap: pretty;
	}

	.actiuni {
		display: flex;
		align-items: center;
		gap: var(--sp-3);
		margin-top: var(--sp-4);
		flex-wrap: wrap;
	}

	.spatiu {
		flex: 1;
	}

	.confirma {
		display: inline-flex;
		align-items: center;
		gap: var(--sp-2);
		font-size: var(--fs-xs);
		color: var(--c-danger);
		font-weight: var(--fw-medium);
	}

	.panou {
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		padding: var(--sp-4);
		max-width: 900px;
	}

	.alerta {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		padding: var(--sp-2) var(--sp-3);
		border-radius: var(--r-md);
		font-size: var(--fs-sm);
		margin-bottom: var(--sp-4);
		max-width: 900px;
	}

	.buna {
		background: var(--c-success-soft);
		border: 1px solid var(--c-success);
	}

	.rea {
		background: var(--c-danger-soft);
		border: 1px solid var(--c-danger);
	}

	.inchide {
		margin-left: auto;
		border: 0;
		background: transparent;
		color: inherit;
		cursor: pointer;
		padding: 0 var(--sp-1);
	}

	.stare {
		color: var(--c-text-muted);
	}
</style>
