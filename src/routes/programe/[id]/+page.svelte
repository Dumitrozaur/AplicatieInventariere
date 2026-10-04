<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import { open } from '@tauri-apps/plugin-dialog';
	import Button from '../../../components/Button.svelte';
	import Field from '../../../components/Field.svelte';
	import TraseuGcode from '../../../components/TraseuGcode.svelte';
	import {
		capProgram,
		deleteProgram,
		deschideSursa,
		exportaProgram,
		getProgram,
		kb,
		sculaText,
		setStareProgram,
		STARE_LABEL,
		traseuProgram,
		type Traseu,
		atribuiePiesa,
		updateProgram,
		type ProgramRow,
		type StareProgram
	} from '$lib/programe';
	import { listParts, listUnitOptiuni, type PartRow, type UnitOptiune } from '$lib/productie';

	const id = Number($page.params.id);

	let p = $state<ProgramRow | null>(null);
	let cod = $state('');
	let traseu = $state<Traseu | null>(null);
	let traseuEroare = $state('');
	let citescTraseu = $state(false);
	let masini = $state<UnitOptiune[]>([]);
	let piese = $state<PartRow[]>([]);
	let incarc = $state(true);
	let eroare = $state('');
	let mesaj = $state('');
	let lucrez = $state(false);
	let confirmSterg = $state(false);

	// editare
	let editez = $state(false);
	let eNume = $state('');
	let eMasina = $state<number | null>(null);
	let ePiesa = $state<number | null>(null);
	let eNote = $state('');

	async function incarca() {
		try {
			const [prog, m, pz] = await Promise.all([
				getProgram(id),
				listUnitOptiuni('hours'),
				listParts()
			]);
			p = prog;
			masini = m;
			piese = pz;
			if (prog) {
				// Codul se citeste din MAGAZIE, nu de la calea originala: fisa trebuie
				// sa arate programul verificat, nu ce s-a intamplat sa fie pe disc azi.
				cod = await capProgram(prog.fisier, 80).catch(() => '');
				// Traseul se citeste separat si fara sa opreasca fisa: la 135.000 de
				// linii durata e de zeci de milisecunde, dar daca totusi esueaza,
				// restul paginii trebuie sa rămână folositor.
				citescTraseu = true;
				try {
					traseu = await traseuProgram(prog.fisier);
				} catch (e) {
					traseuEroare = e instanceof Error ? e.message : String(e);
				} finally {
					citescTraseu = false;
				}
			}
			eroare = '';
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			incarc = false;
		}
	}

	onMount(incarca);

	function anunta(t: string) {
		mesaj = t;
		setTimeout(() => (mesaj = ''), 4000);
	}

	function deschideEditare() {
		if (!p) return;
		eNume = p.name;
		eMasina = p.masina_unit_id;
		ePiesa = p.part_id;
		eNote = p.note ?? '';
		editez = true;
	}

	async function salveaza(ev: Event) {
		ev.preventDefault();
		if (!p || !eNume.trim()) return;
		lucrez = true;
		try {
			await updateProgram(p.id, {
				name: eNume,
				masina_unit_id: eMasina,
				note: eNote || null
			});
			// Piesa se scrie separat, prin aceeasi functie folosita la sortarea in
			// grup: un singur loc care decide ce inseamna „atribuit la o piesa".
			if (ePiesa !== p.part_id) await atribuiePiesa([p.id], ePiesa);
			editez = false;
			await incarca();
			anunta('Salvat.');
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			lucrez = false;
		}
	}

	async function schimbaStare(s: StareProgram) {
		if (!p) return;
		lucrez = true;
		try {
			await setStareProgram(p.id, s);
			await incarca();
			anunta(
				s === 'verificat'
					? 'Are undă verde. Apare în catalog.'
					: s === 'scos'
						? 'Scos din uz. Rămâne în istoric, dar nu mai apare în listă.'
						: 'Trecut în ciornă.'
			);
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			lucrez = false;
		}
	}

	async function peStick() {
		if (!p) return;
		const dir = await open({ directory: true, multiple: false, title: 'Unde să copiez programul' });
		if (typeof dir !== 'string') return;
		lucrez = true;
		try {
			const unde = await exportaProgram(p, dir);
			anunta(`Copiat: ${unde}`);
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			lucrez = false;
		}
	}

	async function laSursa() {
		if (!p?.cale_sursa) return;
		try {
			await deschideSursa(p.cale_sursa);
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		}
	}

	async function sterge() {
		if (!p) return;
		lucrez = true;
		try {
			await deleteProgram(p.id);
			await goto('/programe');
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
			lucrez = false;
		}
	}
</script>

<svelte:head><title>{p?.name ?? 'Program'} · Luthar's Inventory</title></svelte:head>

{#if eroare}<div class="eroare" role="alert">{eroare}</div>{/if}
{#if mesaj}<div class="ok" role="status">{mesaj}</div>{/if}

{#if incarc}
	<p class="gol">Se încarcă…</p>
{:else if !p}
	<p class="gol">Programul nu există. <a href="/programe">Înapoi la catalog</a></p>
{:else}
	<nav class="firimituri"><a href="/programe">Programe</a> <span>/</span> {p.name}</nav>

	<div class="head">
		<div>
			<h1>{p.name}</h1>
			<p class="sub mono">{p.nume_original}</p>
		</div>
		<span class="pastila s-{p.stare}">{STARE_LABEL[p.stare]}</span>
	</div>

	<div class="actiuni">
		<Button variant="primary" onclick={peStick} disabled={lucrez}>Copiază pe stick</Button>
		{#if p.cale_sursa}
			<Button onclick={laSursa} disabled={lucrez}>Deschide folderul de unde a venit</Button>
		{/if}
		{#if p.stare !== 'verificat'}
			<Button onclick={() => schimbaStare('verificat')} disabled={lucrez}>Dă undă verde</Button>
		{/if}
		{#if p.stare === 'verificat'}
			<Button onclick={() => schimbaStare('scos')} disabled={lucrez}>Scoate din uz</Button>
		{/if}
		{#if !editez}
			<Button onclick={deschideEditare} disabled={lucrez}>Editează</Button>
		{/if}
	</div>

	{#if editez}
		<form class="editare" onsubmit={salveaza}>
			<div class="grila">
				<Field label="Nume" bind:value={eNume} required disabled={lucrez} />
				<div class="camp">
					<label for="piesa">Piesă</label>
					<select id="piesa" bind:value={ePiesa} disabled={lucrez}>
						<option value={null}>— fără piesă —</option>
						{#each piese as pz (pz.id)}
							<option value={pz.id}>{pz.category_name} · {pz.name}</option>
						{/each}
					</select>
				</div>
				<div class="camp">
					<label for="masina">Mașină</label>
					<select id="masina" bind:value={eMasina} disabled={lucrez}>
						<option value={null}>—</option>
						{#each masini as m (m.id)}<option value={m.id}>{m.label}</option>{/each}
					</select>
				</div>
				<Field label="Observații" type="textarea" bind:value={eNote} wide disabled={lucrez} />
			</div>
			<div class="actiuni">
				<Button type="submit" variant="primary" loading={lucrez}>Salvează</Button>
				<Button onclick={() => (editez = false)} disabled={lucrez}>Renunță</Button>
			</div>
		</form>
	{/if}

	<section class="panou">
		<h2>Traseul sculei</h2>
		{#if citescTraseu}
			<p class="nota">Se citește programul…</p>
		{:else if traseu && traseu.puncte > 1}
			<TraseuGcode {traseu} scula={p.citit ? sculaText(p) : null} />
		{:else if traseuEroare}
			<p class="nota">Nu am putut citi traseul: {traseuEroare}</p>
		{:else}
			<p class="nota">
				Programul n-are mișcări pe care să le desenez. Dacă e un fișier binar, codul nu poate fi
				citit deloc.
			</p>
		{/if}
	</section>

	<div class="panouri">
		<section class="panou">
			<h2>Ce spune codul</h2>
			{#if p.citit}
				<dl>
					<dt>Sculă</dt>
					<dd>
						{sculaText(p)}
						{#if p.scula_nr}<span class="mono faint">{p.scula_nr}</span>{/if}
					</dd>
					{#if p.scula_raza !== null}
						<dt>Rază la colț</dt>
						<dd>{p.scula_raza} mm</dd>
					{/if}
					{#if p.z_min !== null}
						<dt>Adâncime maximă</dt>
						<dd>{p.z_min} mm</dd>
					{/if}
					{#if p.turatie !== null}
						<dt>Turație</dt>
						<dd>{p.turatie} rot/min</dd>
					{/if}
					{#if p.operatii}
						<dt>Operații</dt>
						<dd>{p.operatii}</dd>
					{/if}
				</dl>
				{#if p.item_type_id === null && p.scula_diam !== null}
					<p class="nota">
						Scula nu e încă legată de un articol din inventar. Asta se face la faza următoare, iar
						atunci fișa va putea spune dacă ai cu ce rula programul.
					</p>
				{/if}
			{:else}
				<p class="nota">
					Antetul nu s-a putut citi din acest fișier — din 880 măsurate, 7 sunt așa. Programul e
					păstrat întreg, doar câmpurile de mai sus lipsesc.
				</p>
			{/if}
		</section>

		<section class="panou">
			<h2>Fișierul</h2>
			<dl>
				<dt>Piesă</dt>
				<dd>
					{#if p.part_name}
						{#if p.category_name}<span class="moale">{p.category_name} ·</span> {/if}{p.part_name}
						<span class="faint">pasul {p.ordine + 1}</span>
					{:else}
						<span class="atentie">fără piesă</span>
					{/if}
				</dd>
				<dt>Mașină</dt>
				<dd>{p.masina_label ?? '—'}</dd>
				<dt>Dialect</dt>
				<dd class="mono">{p.dialect ?? '—'}</dd>
				<dt>Mărime</dt>
				<dd>{kb(p.octeti)}</dd>
				{#if traseu}
					<dt>Linii de cod</dt>
					<dd>{traseu.linii.toLocaleString('ro-RO')}</dd>
					<dt>Mișcări de tăiere</dt>
					<dd>{traseu.taieri.toLocaleString('ro-RO')}</dd>
					<dt>Întindere</dt>
					<dd>
						{(traseu.limite.x_max - traseu.limite.x_min).toFixed(0)} ×
						{(traseu.limite.y_max - traseu.limite.y_min).toFixed(0)} ×
						{(traseu.limite.z_max - traseu.limite.z_min).toFixed(1)} mm
					</dd>
					{#if traseu.ignorate.length > 0}
						<dt>Coduri trecute cu vederea</dt>
						<dd class="mono faint" title="Coduri ale controlerului, nu ale standardului. Nu se interpretează, dar nici nu opresc citirea.">
							{traseu.ignorate.join(' ')}
						</dd>
					{/if}
				{/if}
				<dt>Amprentă</dt>
				<dd class="mono faint" title={p.amprenta}>{p.amprenta.slice(0, 16)}…</dd>
				{#if p.verificat_la}
					<dt>Undă verde</dt>
					<dd>{p.verificat_la.slice(0, 16)}</dd>
				{/if}
				{#if p.cale_sursa}
					<dt>A venit din</dt>
					<dd class="mono faint rupe" title={p.cale_sursa}>{p.cale_sursa}</dd>
				{/if}
			</dl>
			{#if p.note}
				<p class="obs">{p.note}</p>
			{/if}
		</section>
	</div>

	{#if cod}
		<section class="panou">
			<h2>Începutul codului</h2>
			<pre>{cod}</pre>
			<p class="nota">
				Primele linii din copia păstrată de aplicație. Corectura se face în CAM — un catalog nu e
				editor.
			</p>
		</section>
	{/if}

	<div class="jos">
		{#if confirmSterg}
			<span class="confirma">
				Se șterge din catalog și din magazie. Fișierul original rămâne pe disc.
				<Button size="sm" variant="danger" onclick={sterge} disabled={lucrez}>Șterge</Button>
				<Button size="sm" variant="ghost" onclick={() => (confirmSterg = false)}>Nu</Button>
			</span>
		{:else}
			<Button variant="ghost" onclick={() => (confirmSterg = true)} disabled={lucrez}>
				Scoate din catalog
			</Button>
		{/if}
	</div>
{/if}

<style>
	.firimituri {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		margin-bottom: var(--sp-2);
	}

	.firimituri a {
		color: var(--c-accent);
	}

	.firimituri span {
		margin: 0 4px;
		color: var(--c-text-faint);
	}

	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--sp-4);
		flex-wrap: wrap;
	}

	h1 {
		margin: 0;
	}

	.sub {
		margin: var(--sp-1) 0 0;
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
	}

	.actiuni {
		display: flex;
		gap: var(--sp-2);
		flex-wrap: wrap;
		margin: var(--sp-4) 0;
	}

	.panouri {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
		gap: var(--sp-4);
	}

	.panou {
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		padding: var(--sp-4);
		margin-bottom: var(--sp-4);
		min-width: 0;
	}

	h2 {
		font-size: var(--fs-xs);
		font-weight: var(--fw-semibold);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--c-text-muted);
		margin: 0 0 var(--sp-3);
	}

	dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: var(--sp-2) var(--sp-4);
		margin: 0;
		font-size: var(--fs-sm);
	}

	dt {
		color: var(--c-text-muted);
		white-space: nowrap;
	}

	dd {
		margin: 0;
		min-width: 0;
	}

	.rupe {
		overflow-wrap: anywhere;
	}

	.moale {
		color: var(--c-text-muted);
	}

	.atentie {
		color: var(--c-warn);
	}

	.faint {
		color: var(--c-text-faint);
		font-size: var(--fs-xs);
	}

	.nota,
	.gol {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		margin: var(--sp-3) 0 0;
		max-width: 70ch;
	}

	.gol {
		font-size: var(--fs-sm);
	}

	.obs {
		margin: var(--sp-3) 0 0;
		font-size: var(--fs-sm);
		white-space: pre-wrap;
	}

	pre {
		margin: 0;
		padding: var(--sp-3);
		background: var(--c-surface-2);
		border-radius: var(--r-md);
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		line-height: 1.45;
		overflow-x: auto;
		max-height: 340px;
		user-select: text;
	}

	.pastila {
		display: inline-block;
		padding: 2px 10px;
		border-radius: 999px;
		font-size: var(--fs-xs);
		font-weight: var(--fw-medium);
	}

	.s-verificat {
		background: var(--c-success-soft);
		color: var(--c-success);
	}

	.s-ciorna {
		background: var(--c-surface-2);
		color: var(--c-text-muted);
	}

	.s-scos {
		background: var(--c-danger-soft);
		color: var(--c-danger);
	}

	.editare {
		background: var(--c-surface);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-lg);
		padding: var(--sp-4);
		margin-bottom: var(--sp-4);
	}

	.grila {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: var(--sp-4);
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

	select {
		height: 32px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
		cursor: pointer;
	}

	.jos {
		margin-top: var(--sp-5);
		padding-top: var(--sp-4);
		border-top: 1px solid var(--c-border);
	}

	.confirma {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
		flex-wrap: wrap;
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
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
		overflow-wrap: anywhere;
	}

	.mono {
		font-family: var(--font-mono);
	}
</style>
