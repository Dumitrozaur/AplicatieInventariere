<script lang="ts">
	import { onMount } from 'svelte';
	import Button from '../../components/Button.svelte';
	import { getSetting, setSetting } from '$lib/db';
	import {
		evalueaza,
		jurnalCale,
		jurnalCiteste,
		jurnalDeschide,
		ultimaVerificare,
		type Diagnostic
	} from '$lib/diagnostic';
	import { verificaAcum } from '$lib/alerte';
	import {
		categoryUsage,
		createCategory,
		listCategories,
		removeCategory,
		renameCategory
	} from '$lib/inventar';
	import type { Category } from '$lib/types';

	let categorii = $state<Category[]>([]);
	let utilizari = $state<Record<number, number>>({});
	let incarc = $state(true);
	let eroare = $state('');
	let mesaj = $state('');

	// adaugare
	let numeNou = $state('');
	let modNou = $state<'individual' | 'bulk'>('individual');
	let contorNou = $state<'' | 'pieces' | 'hours'>('');
	let adaug = $state(false);

	// redenumire in linie
	let editezId = $state<number | null>(null);
	let editezNume = $state('');

	let confirmSterg = $state<number | null>(null);

	let tema = $state<'sistem' | 'light' | 'dark'>('sistem');

	// avertizari
	const ZILE = [
		{ nr: '1', scurt: 'L' },
		{ nr: '2', scurt: 'Ma' },
		{ nr: '3', scurt: 'Mi' },
		{ nr: '4', scurt: 'J' },
		{ nr: '5', scurt: 'V' },
		{ nr: '6', scurt: 'S' },
		{ nr: '7', scurt: 'D' }
	];

	let promptActiv = $state(true);
	let oraPrompt = $state('15:00');
	let zileActive = $state<string[]>(['1', '2', '3', '4', '5']);
	let pragUzura = $state(80);
	let zileTask = $state(3);
	let intervalMin = $state(15);
	let autostartPornit = $state(false);
	let autostartMerge = $state(true);

	async function salveazaAvertizari() {
		await Promise.all([
			setSetting('productie_prompt_activ', promptActiv ? '1' : '0'),
			setSetting('productie_ora_prompt', oraPrompt),
			setSetting('productie_zile_active', zileActive.join(',')),
			setSetting('uzura_prag_avertizare', String(Math.min(100, Math.max(1, pragUzura)) / 100)),
			setSetting('task_avertizare_zile', String(Math.max(0, zileTask))),
			setSetting('alerte_interval_minute', String(Math.min(1440, Math.max(1, intervalMin))))
		]);
		anunta('Setările de avertizare au fost salvate.');
	}

	function comutaZi(nr: string) {
		zileActive = zileActive.includes(nr)
			? zileActive.filter((z) => z !== nr)
			: [...zileActive, nr].sort();
	}

	// backup
	// starea motorului de fundal (vezi bug 002)
	let diag = $state<Diagnostic | null>(null);
	let jurnal = $state<string[]>([]);
	let caleJurnal = $state('');
	let aratJurnal = $state(false);
	let verific = $state(false);

	async function incarcaDiagnostic() {
		try {
			const [moment, cale] = await Promise.all([ultimaVerificare(), jurnalCale()]);
			caleJurnal = cale;
			diag = evalueaza(moment, intervalMin);
			if (aratJurnal) jurnal = await jurnalCiteste(150);
		} catch {
			// diagnosticul nu are voie sa strice restul ecranului
		}
	}

	async function verificaMotorul() {
		verific = true;
		try {
			const n = await verificaAcum();
			anunta(n === 0 ? 'Verificat. Nimic de rezolvat.' : `Verificat. ${n} alerte active.`);
			await incarcaDiagnostic();
		} catch (e) {
			eroare = `Verificarea a eșuat: ${e instanceof Error ? e.message : String(e)}`;
		} finally {
			verific = false;
		}
	}

	async function comutaJurnal() {
		aratJurnal = !aratJurnal;
		if (aratJurnal) jurnal = await jurnalCiteste(150);
	}

	let copii = $state<{ nume: string; marime_kb: number }[]>([]);
	let caleBackup = $state('');
	let facBackup = $state(false);

	async function incarcaBackup() {
		try {
			const { invoke } = await import('@tauri-apps/api/core');
			copii = await invoke('listeaza_backupuri');
			caleBackup = await invoke('cale_backup');
		} catch {
			// in afara Tauri comenzile lipsesc
		}
	}

	async function backupAcum() {
		facBackup = true;
		try {
			const { invoke } = await import('@tauri-apps/api/core');
			const nume = await invoke<string>('backup_acum');
			anunta(`Copie creată: ${nume}`);
			await incarcaBackup();
		} catch (e) {
			eroare = `Backup-ul a eșuat: ${e instanceof Error ? e.message : String(e)}`;
		} finally {
			facBackup = false;
		}
	}

	async function deschideFolder() {
		try {
			const { invoke } = await import('@tauri-apps/api/core');
			await invoke('deschide_folder_backup');
		} catch (e) {
			eroare = `Nu am putut deschide folderul: ${e instanceof Error ? e.message : String(e)}`;
		}
	}

	async function comutaAutostart() {
		try {
			const { enable, disable, isEnabled } = await import('@tauri-apps/plugin-autostart');
			if (await isEnabled()) {
				await disable();
			} else {
				await enable();
			}
			autostartPornit = await isEnabled();
			anunta(
				autostartPornit
					? 'Aplicația va porni odată cu Windows, direct în bara de sistem.'
					: 'Pornirea automată a fost oprită.'
			);
		} catch (e) {
			eroare = `Nu am putut schimba pornirea automată: ${e instanceof Error ? e.message : String(e)}`;
		}
	}

	async function incarca() {
		try {
			categorii = await listCategories();
			const perechi = await Promise.all(
				categorii.map(async (c) => [c.id, await categoryUsage(c.id)] as const)
			);
			utilizari = Object.fromEntries(perechi);
		} catch (e) {
			eroare = e instanceof Error ? e.message : String(e);
		} finally {
			incarc = false;
		}
	}

	// `onMount` nu poate fi si `async`, si sa intoarca o functie de curatare:
	// treaba asincrona se face inauntru, iar curatarea se intoarce imediat.
	onMount(() => {
		(async () => {
			tema = (await getSetting('tema', 'sistem')) as typeof tema;

			promptActiv = (await getSetting('productie_prompt_activ', '1')) === '1';
			oraPrompt = (await getSetting('productie_ora_prompt', '15:00')).slice(0, 5);
			zileActive = (await getSetting('productie_zile_active', '1,2,3,4,5'))
				.split(',')
				.map((z) => z.trim())
				.filter(Boolean);
			pragUzura = Math.round(Number(await getSetting('uzura_prag_avertizare', '0.8')) * 100) || 80;
			zileTask = Number(await getSetting('task_avertizare_zile', '3')) || 3;
			intervalMin = Number(await getSetting('alerte_interval_minute', '15')) || 15;

			try {
				const { isEnabled } = await import('@tauri-apps/plugin-autostart');
				autostartPornit = await isEnabled();
			} catch {
				autostartMerge = false;
			}

			await incarca();
			await incarcaBackup();
			await incarcaDiagnostic();
		})();

		// cat timp ecranul e deschis, cifra trebuie sa fie vie: altfel n-ai cum
		// sa observi ca motorul tocmai s-a oprit
		const ceas = setInterval(incarcaDiagnostic, 30_000);
		return () => clearInterval(ceas);
	});

	function anunta(t: string) {
		mesaj = t;
		setTimeout(() => (mesaj = ''), 3000);
	}

	async function schimbaTema(t: typeof tema) {
		tema = t;
		await setSetting('tema', t);
		// 'sistem' inseamna: scoatem atributul si lasam prefers-color-scheme sa decida
		if (t === 'sistem') document.documentElement.removeAttribute('data-theme');
		else document.documentElement.setAttribute('data-theme', t);
	}

	async function adaugaCategorie(e: Event) {
		e.preventDefault();
		if (!numeNou.trim()) return;
		adaug = true;
		try {
			await createCategory({
				name: numeNou,
				tracking_mode: modNou,
				meter_kind: contorNou === '' ? null : contorNou
			});
			anunta(`Categoria „${numeNou.trim()}" a fost adăugată.`);
			numeNou = '';
			contorNou = '';
			modNou = 'individual';
			await incarca();
		} catch (err) {
			eroare =
				err instanceof Error && /UNIQUE/i.test(err.message)
					? 'Există deja o categorie cu acest nume.'
					: err instanceof Error
						? err.message
						: String(err);
		} finally {
			adaug = false;
		}
	}

	async function salveazaNume(c: Category) {
		if (!editezNume.trim() || editezNume.trim() === c.name) {
			editezId = null;
			return;
		}
		try {
			await renameCategory(c.id, editezNume);
			anunta('Redenumită.');
			editezId = null;
			await incarca();
		} catch (err) {
			eroare = err instanceof Error ? err.message : String(err);
		}
	}

	async function sterge(c: Category) {
		try {
			const rezultat = await removeCategory(c.id);
			anunta(
				rezultat === 'sters'
					? `„${c.name}" a fost ștearsă.`
					: `„${c.name}" a fost arhivată — are articole în ea, deci nu se poate șterge fără să strice istoricul.`
			);
			confirmSterg = null;
			await incarca();
		} catch (err) {
			eroare = err instanceof Error ? err.message : String(err);
		}
	}
</script>

<h1>Setări</h1>
<p class="sub">Categoriile de inventar și aspectul aplicației.</p>

{#if mesaj}<p class="alerta buna" role="status">{mesaj}</p>{/if}
{#if eroare}
	<p class="alerta rea" role="alert">
		{eroare}
		<button class="inchide" onclick={() => (eroare = '')} aria-label="Închide">✕</button>
	</p>
{/if}

<section class="panou">
	<h2>Aspect</h2>
	<div class="teme" role="radiogroup" aria-label="Tema aplicației">
		{#each [{ v: 'sistem', l: 'Ca sistemul' }, { v: 'light', l: 'Deschisă' }, { v: 'dark', l: 'Întunecată' }] as t (t.v)}
			<button
				role="radio"
				aria-checked={tema === t.v}
				class:activ={tema === t.v}
				onclick={() => schimbaTema(t.v as typeof tema)}
			>
				{t.l}
			</button>
		{/each}
	</div>
	<p class="nota">
		„Ca sistemul" urmează setarea din Windows și se schimbă singură seara, dacă ai programat asta.
	</p>
</section>

<section class="panou">
	<h2>Avertizări</h2>

	<div class="setare">
		<div class="et">
			<label for="autostart-btn">Pornește odată cu Windows</label>
			<p class="expl">
				Aplicația se ridică direct în bara de sistem, fără fereastră. Fără asta, nu te poate
				anunța decât dacă ai deschis-o tu.
			</p>
		</div>
		{#if autostartMerge}
			<button
				id="autostart-btn"
				class="comutator"
				class:pornit={autostartPornit}
				onclick={comutaAutostart}
				role="switch"
				aria-checked={autostartPornit}
				aria-label="Pornește odată cu Windows"
			>
				<span class="bila"></span>
			</button>
		{:else}
			<span class="indisponibil">indisponibil aici</span>
		{/if}
	</div>

	<div class="setare">
		<div class="et">
			<label for="prompt-activ">Întreabă-mă zilnic de producție</label>
			<p class="expl">O notificare la ora stabilită, dacă ziua nu a fost notată.</p>
		</div>
		<button
			id="prompt-activ"
			class="comutator"
			class:pornit={promptActiv}
			onclick={() => (promptActiv = !promptActiv)}
			role="switch"
			aria-checked={promptActiv}
			aria-label="Întreabă-mă zilnic de producție"
		>
			<span class="bila"></span>
		</button>
	</div>

	<div class="grila-setari" class:stins={!promptActiv}>
		<div class="camp">
			<label for="ora">La ora</label>
			<input id="ora" type="time" bind:value={oraPrompt} disabled={!promptActiv} />
		</div>

		<div class="camp lat">
			<span class="eticheta-grup">În zilele</span>
			<div class="zile" role="group" aria-label="Zile lucrătoare">
				{#each ZILE as z (z.nr)}
					<button
						class="zi"
						class:activa={zileActive.includes(z.nr)}
						onclick={() => comutaZi(z.nr)}
						disabled={!promptActiv}
						aria-pressed={zileActive.includes(z.nr)}
					>
						{z.scurt}
					</button>
				{/each}
			</div>
		</div>
	</div>

	<div class="grila-setari">
		<div class="camp">
			<label for="prag">Avertizare uzură la</label>
			<div class="cu-sufix">
				<input id="prag" type="number" bind:value={pragUzura} min="1" max="100" step="5" />
				<span>%</span>
			</div>
			<p class="expl mic">Din durata de viață a sculei.</p>
		</div>

		<div class="camp">
			<label for="zile-task">Anunță termenele cu</label>
			<div class="cu-sufix">
				<input id="zile-task" type="number" bind:value={zileTask} min="0" max="60" step="1" />
				<span>zile înainte</span>
			</div>
		</div>

		<div class="camp">
			<label for="interval">Verifică la fiecare</label>
			<div class="cu-sufix">
				<input id="interval" type="number" bind:value={intervalMin} min="1" max="1440" step="5" />
				<span>minute</span>
			</div>
			<p class="expl mic">Promptul de producție sună la ora fixă, indiferent de asta.</p>
		</div>
	</div>

	<div class="salveaza">
		<Button variant="primary" onclick={salveazaAvertizari}>Salvează avertizările</Button>
	</div>
</section>

<section class="panou">
	<h2>Starea motorului de fundal</h2>
	<p class="nota sus">
		Motorul verifică singur, la intervalul de mai sus, dacă a apărut ceva de rezolvat.
		Rândul de mai jos arată dacă chiar rulează — dacă îngheață, s-a oprit.
	</p>

	{#if diag}
		<div class="stare-motor {diag.stare}">
			<span class="sm-semn" aria-hidden="true">
				{diag.stare === 'oprit' ? '✕' : diag.stare === 'intarziat' ? '▲' : diag.stare === 'bine' ? '●' : '○'}
			</span>
			<span class="sm-text">{diag.text}</span>
			<span class="sm-butoane">
				<Button size="sm" onclick={verificaMotorul} loading={verific}>Verifică acum</Button>
			</span>
		</div>
	{/if}

	<div class="jurnal-cap">
		<Button size="sm" variant="ghost" onclick={comutaJurnal}>
			{aratJurnal ? 'Ascunde jurnalul' : 'Vezi jurnalul'}
		</Button>
		{#if caleJurnal}
			<Button size="sm" variant="ghost" onclick={jurnalDeschide}>Deschide fișierul</Button>
		{/if}
	</div>

	{#if aratJurnal}
		{#if jurnal.length === 0}
			<p class="gol">Jurnalul e gol.</p>
		{:else}
			<ul class="jurnal" data-selectable>
				{#each jurnal as linie, i (i)}
					<li class:panica={linie.includes('PANICA')}>{linie}</li>
				{/each}
			</ul>
		{/if}
		{#if caleJurnal}<p class="cale" data-selectable>{caleJurnal}</p>{/if}
	{/if}
</section>

<section class="panou">
	<h2>Copii de siguranță</h2>
	<p class="nota sus">
		Aplicația face automat o copie pe zi și păstrează ultimele 14. Fiecare copie e o arhivă
		<code>.zip</code> care conține <strong>baza de date și pozele articolelor</strong> — o copie
		care ar salva doar jumătate din date ți-ar da încredere exact în ziua în care ai nevoie de ea.
		Baza se extrage cu <code>VACUUM INTO</code>, nu prin copierea fișierului: altfel, făcută în
		timpul folosirii, ar putea ieși coruptă fără să-ți dai seama.
	</p>

	<div class="actiuni-backup">
		<Button variant="primary" onclick={backupAcum} loading={facBackup}>Fă o copie acum</Button>
		<Button onclick={deschideFolder}>Deschide folderul</Button>
	</div>

	{#if caleBackup}
		<p class="cale" data-selectable>{caleBackup}</p>
	{/if}

	{#if copii.length === 0}
		<p class="gol">Nicio copie încă. Prima se face la câteva secunde după pornirea aplicației.</p>
	{:else}
		<ul class="copii">
			{#each copii.slice(0, 8) as c (c.nume)}
				<li>
					<span class="c-nume">{c.nume}</span>
					<span class="c-marime num">{c.marime_kb} KB</span>
				</li>
			{/each}
		</ul>
		{#if copii.length > 8}
			<p class="nota">și încă {copii.length - 8}.</p>
		{/if}
	{/if}

	<p class="nota">
		<strong>Ca să revii la o copie:</strong> închide aplicația din bara de sistem, dezarhivează
		copia dorită, apoi pune <code>inventar.db</code> și folderul <code>imagini</code> peste cele
		din folderul de date. Nu există buton pentru asta — o restaurare pornită din greșeală ar
		șterge tot ce ai lucrat de la acea copie încoace.
	</p>
</section>

<section class="panou">
	<h2>Categorii de inventar</h2>
	<p class="nota sus">
		Categoria decide două lucruri: dacă urmărești <strong>bucăți individuale</strong> (fiecare cu
		contorul ei) sau doar o <strong>cantitate totală</strong>, și ce numără contorul.
	</p>

	{#if incarc}
		<p class="stare">Se încarcă…</p>
	{:else}
		<div class="tabel-wrap">
			<table>
				<thead>
					<tr>
						<th>Nume</th>
						<th>Urmărire</th>
						<th>Contor</th>
						<th class="c-nr">Articole</th>
						<th class="c-act"><span class="sr">Acțiuni</span></th>
					</tr>
				</thead>
				<tbody>
					{#each categorii as c (c.id)}
						<tr>
							<td>
								{#if editezId === c.id}
									<!-- svelte-ignore a11y_autofocus -->
									<input
										class="edit"
										bind:value={editezNume}
										autofocus
										onblur={() => salveazaNume(c)}
										onkeydown={(e) => {
											if (e.key === 'Enter') salveazaNume(c);
											if (e.key === 'Escape') editezId = null;
										}}
										aria-label="Nume categorie"
									/>
								{:else}
									<button
										class="nume-btn"
										onclick={() => {
											editezId = c.id;
											editezNume = c.name;
										}}
										title="Click pentru redenumire"
									>
										{c.name}
									</button>
								{/if}
							</td>
							<td class="moale">
								{c.tracking_mode === 'bulk' ? 'Cantitate totală' : 'Bucăți individuale'}
							</td>
							<td class="moale">
								{c.meter_kind === 'pieces' ? 'Piese' : c.meter_kind === 'hours' ? 'Ore' : '—'}
							</td>
							<td class="c-nr num">{utilizari[c.id] ?? 0}</td>
							<td class="c-act">
								{#if confirmSterg === c.id}
									<span class="confirma">
										{utilizari[c.id] > 0 ? 'Se arhivează. Sigur?' : 'Sigur?'}
										<Button size="sm" variant="danger" onclick={() => sterge(c)}>Da</Button>
										<Button size="sm" variant="ghost" onclick={() => (confirmSterg = null)}>Nu</Button>
									</span>
								{:else}
									<Button size="sm" variant="ghost" onclick={() => (confirmSterg = c.id)}>✕</Button>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		<form class="adauga" onsubmit={adaugaCategorie}>
			<input
				bind:value={numeNou}
				placeholder="Nume categorie nouă"
				aria-label="Nume categorie nouă"
				disabled={adaug}
			/>
			<select bind:value={modNou} aria-label="Mod de urmărire" disabled={adaug}>
				<option value="individual">Bucăți individuale</option>
				<option value="bulk">Cantitate totală</option>
			</select>
			<select bind:value={contorNou} aria-label="Contor" disabled={adaug || modNou === 'bulk'}>
				<option value="">Fără contor</option>
				<option value="pieces">Numără piese</option>
				<option value="hours">Numără ore</option>
			</select>
			<Button type="submit" variant="primary" loading={adaug} disabled={!numeNou.trim()}>
				Adaugă
			</Button>
		</form>
	{/if}
</section>

<style>
	h1 {
		margin-bottom: var(--sp-1);
	}

	.sub {
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		margin-bottom: var(--sp-5);
	}

	.panou {
		background: var(--c-surface);
		border: 1px solid var(--c-border);
		border-radius: var(--r-lg);
		padding: var(--sp-4);
		margin-bottom: var(--sp-4);
		max-width: 900px;
	}

	h2 {
		font-size: var(--fs-xs);
		font-weight: var(--fw-semibold);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--c-text-muted);
		margin-bottom: var(--sp-3);
	}

	.teme {
		display: inline-flex;
		gap: 2px;
		background: var(--c-surface-2);
		border-radius: var(--r-md);
		padding: 2px;
	}

	.teme button {
		border: 0;
		background: transparent;
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		padding: var(--sp-1) var(--sp-3);
		border-radius: var(--r-sm);
		cursor: pointer;
		transition:
			background var(--t-fast),
			color var(--t-fast);
	}

	.teme button:hover {
		color: var(--c-text);
	}

	.teme button.activ {
		background: var(--c-surface);
		color: var(--c-text);
		font-weight: var(--fw-medium);
		box-shadow: var(--shadow-sm);
	}

	.nota {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		margin-top: var(--sp-3);
		max-width: 70ch;
		text-wrap: pretty;
	}

	/* --- avertizari --- */

	.setare {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--sp-4);
		padding: var(--sp-3) 0;
		border-bottom: 1px solid var(--c-border);
	}

	.et {
		min-width: 0;
	}

	.et label {
		font-size: var(--fs-md);
		color: var(--c-text);
		font-weight: var(--fw-medium);
	}

	.expl {
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		margin-top: 2px;
		max-width: 60ch;
		text-wrap: pretty;
	}

	.expl.mic {
		margin-top: var(--sp-1);
	}

	.comutator {
		flex: none;
		width: 42px;
		height: 24px;
		border-radius: var(--r-full);
		border: 1px solid var(--c-border-strong);
		background: var(--c-surface-2);
		cursor: pointer;
		padding: 2px;
		display: flex;
		transition:
			background var(--t-base),
			border-color var(--t-base);
	}

	.comutator .bila {
		width: 18px;
		height: 18px;
		border-radius: var(--r-full);
		background: var(--c-text-faint);
		transition:
			transform var(--t-base),
			background var(--t-base);
	}

	.comutator.pornit {
		background: var(--c-accent);
		border-color: var(--c-accent);
	}

	.comutator.pornit .bila {
		background: #fff;
		transform: translateX(18px);
	}

	.indisponibil {
		font-size: var(--fs-xs);
		color: var(--c-text-faint);
	}

	.grila-setari {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
		gap: var(--sp-4);
		padding: var(--sp-4) 0;
		border-bottom: 1px solid var(--c-border);
	}

	.grila-setari.stins {
		opacity: 0.45;
	}

	.camp {
		display: flex;
		flex-direction: column;
		gap: var(--sp-1);
		min-width: 0;
	}

	.camp.lat {
		grid-column: span 2;
	}

	.camp label,
	.eticheta-grup {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		font-weight: var(--fw-medium);
	}

	.camp input {
		height: 32px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
		font-family: var(--font-mono);
		width: 100%;
	}

	.camp input:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.cu-sufix {
		display: flex;
		align-items: center;
		gap: var(--sp-2);
	}

	.cu-sufix input {
		width: 80px;
		text-align: right;
	}

	.cu-sufix span {
		font-size: var(--fs-sm);
		color: var(--c-text-muted);
		white-space: nowrap;
	}

	.zile {
		display: flex;
		gap: var(--sp-1);
		flex-wrap: wrap;
	}

	.zi {
		min-width: 34px;
		height: 32px;
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text-muted);
		font-size: var(--fs-sm);
		cursor: pointer;
		transition:
			background var(--t-fast),
			color var(--t-fast),
			border-color var(--t-fast);
	}

	.zi:hover:not(:disabled) {
		border-color: var(--c-accent);
	}

	.zi.activa {
		background: var(--c-accent);
		border-color: var(--c-accent);
		color: #fff;
		font-weight: var(--fw-medium);
	}

	.zi:disabled {
		cursor: not-allowed;
	}

	.salveaza {
		padding-top: var(--sp-4);
	}

	/* --- starea motorului --- */

	.stare-motor {
		display: flex;
		align-items: center;
		gap: var(--sp-3);
		padding: var(--sp-3);
		border: 1px solid var(--c-border);
		border-radius: var(--r-md);
		background: var(--c-surface-2);
	}

	.sm-semn {
		font-size: 11px;
		flex: none;
	}

	.bine .sm-semn {
		color: var(--c-success);
	}
	.intarziat .sm-semn {
		color: var(--c-warn);
	}
	.oprit .sm-semn {
		color: var(--c-danger);
	}
	.necunoscuta .sm-semn {
		color: var(--c-text-faint);
	}

	.sm-text {
		flex: 1;
		font-size: var(--fs-sm);
	}

	.oprit .sm-text {
		color: var(--c-danger);
		font-weight: var(--fw-medium);
	}

	.intarziat .sm-text {
		color: var(--c-warn);
	}

	.sm-butoane {
		flex: none;
	}

	.jurnal-cap {
		display: flex;
		gap: var(--sp-2);
		margin-top: var(--sp-3);
	}

	.jurnal {
		list-style: none;
		margin: var(--sp-3) 0 0;
		padding: var(--sp-2);
		border: 1px solid var(--c-border);
		border-radius: var(--r-md);
		background: var(--c-bg);
		max-height: 320px;
		overflow-y: auto;
		font-family: var(--font-mono);
		font-size: 11px;
		line-height: 1.7;
		color: var(--c-text-muted);
	}

	.jurnal li.panica {
		color: var(--c-danger);
		font-weight: var(--fw-semibold);
	}

	/* --- copii de siguranta --- */

	.actiuni-backup {
		display: flex;
		gap: var(--sp-3);
		flex-wrap: wrap;
		margin-bottom: var(--sp-3);
	}

	.cale {
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		color: var(--c-text-muted);
		background: var(--c-surface-2);
		border-radius: var(--r-sm);
		padding: var(--sp-2);
		word-break: break-all;
		margin-bottom: var(--sp-3);
	}

	.copii {
		list-style: none;
		margin: 0;
		padding: 0;
		border: 1px solid var(--c-border);
		border-radius: var(--r-md);
		overflow: hidden;
	}

	.copii li {
		display: flex;
		justify-content: space-between;
		gap: var(--sp-3);
		padding: var(--sp-2) var(--sp-3);
		font-size: var(--fs-sm);
		border-bottom: 1px solid var(--c-border);
	}

	.copii li:last-child {
		border-bottom: 0;
	}

	.c-nume {
		font-family: var(--font-mono);
	}

	.c-marime {
		color: var(--c-text-muted);
	}

	code {
		font-family: var(--font-mono);
		font-size: 0.92em;
		background: var(--c-surface-2);
		border-radius: var(--r-sm);
		padding: 1px 4px;
	}

	.nota.sus {
		margin-top: 0;
		margin-bottom: var(--sp-3);
	}

	.tabel-wrap {
		border: 1px solid var(--c-border);
		border-radius: var(--r-md);
		overflow-x: auto;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--fs-sm);
	}

	thead th {
		background: var(--c-surface-2);
		text-align: left;
		font-weight: var(--fw-medium);
		font-size: var(--fs-xs);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--c-text-muted);
		padding: var(--sp-2) var(--sp-3);
		white-space: nowrap;
		border-bottom: 1px solid var(--c-border);
	}

	tbody td {
		padding: var(--sp-1) var(--sp-3);
		border-bottom: 1px solid var(--c-border);
		vertical-align: middle;
		height: 38px;
	}

	tbody tr:last-child td {
		border-bottom: 0;
	}

	.moale {
		color: var(--c-text-muted);
	}

	.c-nr {
		width: 1%;
		text-align: right;
	}

	.c-act {
		width: 1%;
		text-align: right;
		white-space: nowrap;
	}

	.nume-btn {
		border: 0;
		background: transparent;
		color: var(--c-text);
		font: inherit;
		padding: var(--sp-1) var(--sp-2);
		margin-left: calc(-1 * var(--sp-2));
		border-radius: var(--r-sm);
		cursor: text;
		text-align: left;
	}

	.nume-btn:hover {
		background: var(--c-surface-2);
	}

	.edit,
	.adauga input,
	.adauga select {
		height: 30px;
		padding: 0 var(--sp-2);
		border: 1px solid var(--c-border-strong);
		border-radius: var(--r-md);
		background: var(--c-surface);
		color: var(--c-text);
		font-size: var(--fs-md);
	}

	.edit {
		width: 100%;
	}

	.edit:focus,
	.adauga input:focus,
	.adauga select:focus {
		outline: none;
		border-color: var(--c-accent);
		box-shadow: 0 0 0 3px var(--c-accent-soft);
	}

	.adauga {
		display: flex;
		flex-wrap: wrap;
		gap: var(--sp-2);
		margin-top: var(--sp-3);
	}

	.adauga input {
		flex: 1 1 200px;
		min-width: 160px;
	}

	.confirma {
		display: inline-flex;
		align-items: center;
		gap: var(--sp-2);
		font-size: var(--fs-xs);
		color: var(--c-danger);
		font-weight: var(--fw-medium);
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

	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
