<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { open } from '@tauri-apps/plugin-dialog';
	import Button from '../../../components/Button.svelte';
	import {
		amprenteCunoscute,
		importaProgram,
		kb,
		scaneazaFolder,
		sculaTextAntet,
		semneCandidat,
		type Candidat,
		type Semn,
		type StareProgram
	} from '$lib/programe';
	import { listUnitOptiuni, type UnitOptiune } from '$lib/productie';
	import { norm } from '$lib/inventar';

	let candidati = $state<Candidat[]>([]);
	let folderAles = $state('');
	let scanez = $state(false);
	let importez = $state(false);
	let eroare = $state('');
	let mesaj = $state('');
	let plafonAtins = $state(false);

	let masini = $state<UnitOptiune[]>([]);
	let cunoscute = $state<Map<string, string>>(new Map());

	/** calea fiecărui candidat bifat */
	let alese = $state<Set<string>>(new Set());

	// filtre
	let caut = $state('');
	let doarSemn = $state<Semn | 'toate'>('toate');
	let ascundeDuplicate = $state(true);
	let ascundeCunoscute = $state(true);

	// ce se aplică la import
	let stareLaImport = $state<StareProgram>('verificat');
	let masinaLaImport = $state<number | null>(null);

	onMount(async () => {
		[masini, cunoscute] = await Promise.all([listUnitOptiuni('hours'), amprenteCunoscute()]);
	});

	async function alegeFolder() {
		eroare = '';
		mesaj = '';
		const ales = await open({ directory: true, multiple: false, title: 'Alege folderul cu programe' });
		if (typeof ales !== 'string') return;
		folderAles = ales;
		scanez = true;
		candidati = [];
		alese = new Set();
		try {
			const s = await scaneazaFolder(ales);
			candidati = s.candidati;
			plafonAtins = s.plafon_atins;
			cunoscute = await amprenteCunoscute();
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			scanez = false;
		}
	}

	/**
	 * Amprentele care apar de mai multe ori în folderul scanat.
	 *
	 * Din 880 de fișiere măsurate, 125 erau copii identice bit cu bit. Strânse,
	 * lista scade fără să pierzi nimic: rămâne prima apariție a fiecărui conținut.
	 */
	const primaCopie = $derived.by(() => {
		const vazut = new Map<string, string>();
		for (const c of candidati) if (!vazut.has(c.amprenta)) vazut.set(c.amprenta, c.cale);
		return vazut;
	});

	const nrDuplicate = $derived(candidati.length - primaCopie.size);
	const nrCunoscute = $derived(candidati.filter((c) => cunoscute.has(c.amprenta)).length);

	const afisati = $derived.by(() => {
		const q = norm(caut.trim());
		return candidati.filter((c) => {
			if (ascundeDuplicate && primaCopie.get(c.amprenta) !== c.cale) return false;
			if (ascundeCunoscute && cunoscute.has(c.amprenta)) return false;
			if (doarSemn !== 'toate' && !semneCandidat(c).includes(doarSemn)) return false;
			if (!q) return true;
			const fan = norm(
				[c.nume_fisier, c.folder, c.antet.nume ?? '', sculaTextAntet(c.antet), c.folder_cale].join(' ')
			);
			return q.split(/\s+/).every((b) => fan.includes(b));
		});
	});

	/** Grupate pe folder — numele folderului spune de obicei mai mult decât al fișierului. */
	const grupuri = $derived.by(() => {
		const m = new Map<string, Candidat[]>();
		for (const c of afisati) {
			const g = m.get(c.folder_cale);
			if (g) g.push(c);
			else m.set(c.folder_cale, [c]);
		}
		return [...m.entries()];
	});

	function scurt(cale: string): string {
		// păstrăm ultimele trei niveluri: un drum are până la 11, iar întregul
		// n-ar încăpea pe ecran și n-ar ajuta la nimic
		const p = cale.split(/[/\\]+/).filter(Boolean);
		return p.length <= 3 ? cale : '…' + p.slice(-3).map((x) => '\\' + x).join('');
	}

	function comuta(c: Candidat) {
		const s = new Set(alese);
		if (s.has(c.cale)) s.delete(c.cale);
		else s.add(c.cale);
		alese = s;
	}

	function comutaGrup(lista: Candidat[]) {
		const toate = lista.every((c) => alese.has(c.cale));
		const s = new Set(alese);
		for (const c of lista) {
			if (toate) s.delete(c.cale);
			else s.add(c.cale);
		}
		alese = s;
	}

	async function importa() {
		const lista = candidati.filter((c) => alese.has(c.cale));
		if (lista.length === 0) return;
		importez = true;
		eroare = '';
		let reusite = 0;
		try {
			for (const c of lista) {
				// numele programului: cel declarat în cod, altfel numele fișierului
				// fără extensie — nu-l lăsăm gol niciodată
				const nume =
					c.antet.nume?.trim() || c.nume_fisier.replace(/\.[^.]+$/, '') || c.nume_fisier;
				await importaProgram(c, {
					name: nume,
					stare: stareLaImport,
					masina_unit_id: masinaLaImport
				});
				reusite++;
			}
			await goto('/programe');
		} catch (e) {
			eroare = `${e instanceof Error ? e.message : String(e)} (${reusite} din ${lista.length} au intrat)`;
			cunoscute = await amprenteCunoscute();
		} finally {
			importez = false;
		}
	}

	const SEMNE: { v: Semn | 'toate'; t: string }[] = [
		{ v: 'toate', t: 'Toate' },
		{ v: 'bun', t: 'Par bune' },
		{ v: 'test', t: 'Par teste' },
		{ v: 'versiune', t: 'V2, V3…' },
		{ v: 'vechi', t: 'Vechi' }
	];
</script>

<svelte:head><title>Importă programe · Luthar's Inventory</title></svelte:head>

<div class="head">
	<div>
		<h1>Importă programe</h1>
		<p class="sub">
			Citirea nu schimbă nimic pe disc. Bifează doar programele care au undă verde.
		</p>
	</div>
	<Button href="/programe" disabled={importez}>Înapoi la catalog</Button>
</div>

{#if eroare}<div class="eroare" role="alert">{eroare}</div>{/if}
{#if mesaj}<div class="ok" role="status">{mesaj}</div>{/if}

<div class="alegere">
	<Button variant="primary" onclick={alegeFolder} loading={scanez} disabled={importez}>
		{folderAles ? 'Alege alt folder' : 'Alege folderul'}
	</Button>
	{#if folderAles}
		<span class="cale mono" title={folderAles}>{folderAles}</span>
	{/if}
</div>

{#if scanez}
	<p class="gol">Se citește folderul…</p>
{:else if candidati.length > 0}
	<p class="rezumat">
		<strong>{candidati.length}</strong> programe găsite, din care
		<strong>{candidati.filter((c) => c.antet.citit).length}</strong> cu antet citit din cod.
		{#if nrDuplicate > 0}<span class="n">{nrDuplicate} copii identice.</span>{/if}
		{#if nrCunoscute > 0}<span class="n">{nrCunoscute} sunt deja în catalog.</span>{/if}
	</p>
	{#if plafonAtins}
		<p class="avert">
			S-a atins plafonul de fișiere citite. Alege un folder mai precis dacă lipsește ceva.
		</p>
	{/if}

	<div class="bara">
		<input
			class="cauta"
			type="search"
			bind:value={caut}
			placeholder="Caută după nume, folder, sculă…"
			aria-label="Caută printre programele găsite"
		/>
		<div class="filtre" role="group" aria-label="Filtrează">
			{#each SEMNE as s (s.v)}
				<button class:activ={doarSemn === s.v} onclick={() => (doarSemn = s.v)}>{s.t}</button>
			{/each}
		</div>
	</div>

	<div class="comutatoare">
		<label><input type="checkbox" bind:checked={ascundeDuplicate} /> Ascunde copiile identice</label>
		<label><input type="checkbox" bind:checked={ascundeCunoscute} /> Ascunde ce am deja</label>
	</div>

	<p class="nota">
		Semnele „par bune” și „par teste” sunt citite din numele fișierelor și al folderelor — de aia
		sunt doar filtre, nu bife puse de mine. Te ajută să găsești ce cauți; alegerea rămâne a ta.
	</p>

	{#if afisati.length === 0}
		<p class="gol">Nimic nu trece de filtrele alese.</p>
	{:else}
		<div class="liste">
			{#each grupuri as [folder, lista] (folder)}
				<section class="grup">
					<header>
						<button class="tot" onclick={() => comutaGrup(lista)} disabled={importez}>
							{lista.every((c) => alese.has(c.cale)) ? 'Scoate tot' : 'Bifează tot'}
						</button>
						<span class="folder mono" title={folder}>{scurt(folder)}</span>
						<span class="cate">{lista.length}</span>
					</header>
					<ul>
						{#each lista as c (c.cale)}
							{@const semne = semneCandidat(c)}
							<li class:bifat={alese.has(c.cale)}>
								<label>
									<input
										type="checkbox"
										checked={alese.has(c.cale)}
										onchange={() => comuta(c)}
										disabled={importez}
									/>
									<span class="fis mono">{c.nume_fisier}</span>
								</label>
								<span class="prog">{c.antet.nume ?? '—'}</span>
								<span class="scula">
									{#if c.antet.citit}
										{sculaTextAntet(c.antet)}
									{:else}
										<span class="necitit" title={c.antet.motiv ?? ''}>
											{c.antet.binar ? 'fișier binar' : 'fără antet'}
										</span>
									{/if}
								</span>
								<span class="adanc num">{c.antet.z_min !== null ? `${c.antet.z_min} mm` : ''}</span>
								<span class="semne">
									{#each semne as s (s)}<span class="semn s-{s}">{s}</span>{/each}
									{#if cunoscute.has(c.amprenta)}<span class="semn s-avem">în catalog</span>{/if}
								</span>
								<span class="meta">{c.modificat} · {kb(c.octeti)}</span>
							</li>
						{/each}
					</ul>
				</section>
			{/each}
		</div>
	{/if}

	<div class="final" class:activ={alese.size > 0}>
		<div class="setari">
			<label class="camp">
				<span>Stare la import</span>
				<select bind:value={stareLaImport} disabled={importez}>
					<option value="verificat">Verificat — are undă verde</option>
					<option value="ciorna">Ciornă — încă nu</option>
				</select>
			</label>
			<label class="camp">
				<span>Mașină</span>
				<select bind:value={masinaLaImport} disabled={importez}>
					<option value={null}>—</option>
					{#each masini as m (m.id)}<option value={m.id}>{m.label}</option>{/each}
				</select>
			</label>
		</div>
		<Button
			variant="primary"
			onclick={importa}
			loading={importez}
			disabled={alese.size === 0 || importez}
		>
			{alese.size === 0
				? 'Bifează ce vrei să intre'
				: `Adaugă ${alese.size} ${alese.size === 1 ? 'program' : 'programe'}`}
		</Button>
	</div>
{/if}

<style>
	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--sp-4);
		flex-wrap: wrap;
		margin-bottom: var(--sp-4);
	}

	h1 {
		margin: 0;
	}

	.sub,
	.nota,
	.gol {
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		margin: var(--sp-1) 0 0;
	}

	.nota {
		font-size: var(--fs-xs);
		margin: var(--sp-2) 0 var(--sp-3);
		max-width: 70ch;
	}

	.alegere {
		display: flex;
		align-items: center;
		gap: var(--sp-3);
		flex-wrap: wrap;
		margin-bottom: var(--sp-4);
	}

	.cale {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 60ch;
	}

	.rezumat {
		margin: 0 0 var(--sp-3);
		font-size: var(--fs-sm);
	}

	.rezumat .n {
		color: var(--c-text-muted);
		margin-left: var(--sp-2);
	}

	.avert {
		background: var(--c-warn-soft);
		border: 1px solid var(--c-warn);
		border-radius: var(--r-md);
		padding: var(--sp-2) var(--sp-3);
		font-size: var(--fs-sm);
		margin: 0 0 var(--sp-3);
	}

	.bara {
		display: flex;
		gap: var(--sp-3);
		flex-wrap: wrap;
		align-items: center;
	}

	.cauta {
		flex: 1 1 260px;
		min-width: 0;
		height: 34px;
		padding: 0 var(--sp-3);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
	}

	.cauta:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.filtre {
		display: flex;
		gap: 4px;
		flex-wrap: wrap;
	}

	.filtre button {
		height: 34px;
		padding: 0 var(--sp-3);
		border: 1px solid var(--c-border);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		cursor: pointer;
	}

	.filtre button.activ {
		border-color: var(--c-accent);
		background: var(--c-accent-soft);
		color: var(--c-accent);
		font-weight: var(--fw-medium);
	}

	.comutatoare {
		display: flex;
		gap: var(--sp-4);
		flex-wrap: wrap;
		margin-top: var(--sp-3);
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
	}

	.comutatoare label {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		cursor: pointer;
	}

	.liste {
		display: flex;
		flex-direction: column;
		gap: var(--sp-3);
	}

	.grup {
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		overflow: hidden;
	}

	.grup header {
		display: flex;
		align-items: center;
		gap: var(--sp-3);
		padding: var(--sp-2) var(--sp-3);
		background: var(--c-surface-2);
		border-bottom: 1px solid var(--c-border);
	}

	.tot {
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-xs);
		padding: 3px var(--sp-2);
		cursor: pointer;
		white-space: nowrap;
	}

	.folder {
		flex: 1;
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cate {
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
		font-variant-numeric: tabular-nums;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li {
		display: grid;
		grid-template-columns: minmax(170px, 1.3fr) minmax(90px, 1fr) minmax(150px, 1.2fr) 70px auto auto;
		gap: var(--sp-3);
		align-items: center;
		padding: var(--sp-2) var(--sp-3);
		border-top: 1px solid var(--c-border);
		font-size: var(--fs-sm);
	}

	li:first-child {
		border-top: none;
	}

	li.bifat {
		background: var(--c-accent-soft);
	}

	li label {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		min-width: 0;
		cursor: pointer;
	}

	.fis {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.prog,
	.scula,
	.meta {
		color: var(--c-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.meta {
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
		text-align: right;
	}

	.adanc {
		text-align: right;
		color: var(--c-text-muted);
		font-variant-numeric: tabular-nums;
		font-size: var(--fs-xs);
	}

	.necitit {
		color: var(--c-warn);
	}

	.semne {
		display: flex;
		gap: 3px;
		flex-wrap: wrap;
	}

	.semn {
		font-size: 10px;
		padding: 1px 5px;
		border-radius: 999px;
		white-space: nowrap;
		text-transform: uppercase;
		letter-spacing: 0.03em;
	}

	.s-bun {
		background: var(--c-success-soft);
		color: var(--c-success);
	}

	.s-test {
		background: var(--c-warn-soft);
		color: var(--c-warn);
	}

	.s-versiune {
		background: var(--c-info-soft);
		color: var(--c-info);
	}

	.s-vechi,
	.s-avem {
		background: var(--c-surface-2);
		color: var(--c-text-muted);
	}

	.final {
		position: sticky;
		bottom: 0;
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: var(--sp-4);
		flex-wrap: wrap;
		margin-top: var(--sp-4);
		padding: var(--sp-3);
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
	}

	.final.activ {
		border-color: var(--c-accent);
	}

	.setari {
		display: flex;
		gap: var(--sp-4);
		flex-wrap: wrap;
	}

	.camp {
		display: flex;
		flex-direction: column;
		gap: var(--sp-1);
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
	}

	select {
		height: 32px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-sm);
		cursor: pointer;
	}

	.eroare,
	.ok {
		border-radius: var(--r-lg);
		padding: var(--sp-3);
		margin-bottom: var(--sp-4);
		font-size: var(--fs-sm);
	}

	.eroare {
		background: var(--c-danger-soft);
		border: 1px solid var(--c-danger);
	}

	.ok {
		background: var(--c-success-soft);
		border: 1px solid var(--c-success);
	}

	.mono {
		font-family: var(--font-mono);
	}

	@media (max-width: 1000px) {
		li {
			grid-template-columns: 1fr 1fr;
		}
		.meta,
		.adanc {
			text-align: left;
		}
	}
</style>
