# Luthar's Inventory

Aplicație desktop pentru atelier CNC: inventar de scule, mentenanța mașinilor,
task-uri cu termen și jurnal zilnic de producție — cu avertizări care te caută ele
pe tine, din bara de sistem.

Windows · ~30 MB memorie în repaus · installer de 2 MB · datele rămân la tine, într-un
singur fișier.

---

## Ce face

**Inventar.** Scule așchietoare, mașini CNC, portscule și coleți, instrumente de
măsură, consumabile. Fiecare categorie are câmpurile ei: o freză are diametru și
număr de dinți, un șubler are domeniu de măsurare. Distinge între *tipul* de sculă
și *bucata fizică* — ai cinci freze de 6 mm identice, dar fiecare cu contorul ei de
uzură. Căutare care ignoră diacriticele.

**Avertizări.** Un motor rulează în fundal, independent de fereastră, și te anunță
când o sculă și-a atins durata de viață, când o mentenanță e scadentă, când un
consumabil a scăzut sub prag sau când un termen a fost depășit. O alertă se ridică
o singură dată și se închide singură când motivul dispare.

**Producție.** Jurnal zilnic pe categorii și piese definite de tine, din aplicație.
La ora stabilită (implicit 15:00) primești o notificare dacă ziua n-a fost notată.
Dacă spui cu ce sculă ai lucrat, contorul ei de uzură crește singur — nu introduci
aceleași cifre de două ori.

**Task-uri.** Termen, prioritate, repetare (zilnic / săptămânal / lunar / la N zile)
și legătură opțională cu o sculă sau o mașină. Un task repetat bifat generează
imediat următoarea apariție, păstrându-l pe cel vechi în istoric.

**Rapoarte.** Cât s-a produs, când, ce anume și cu ce scule. Grafice pe zi,
săptămână sau lună, defalcări pe categorie și pe piesă, export CSV pregătit pentru
Excel românesc.

---

## Instalare

Descarcă installer-ul din pagina de [Releases](../../releases) și rulează-l.

Se instalează pentru utilizatorul curent, **fără drepturi de administrator**.
Nu are nevoie de nimic preinstalat: Windows 11 include deja WebView2, motorul pe
care îl folosește interfața.

Din **Setări → Avertizări** poți porni lansarea automată odată cu Windows — atunci
aplicația se ridică direct în bara de sistem, fără fereastră.

---

## Unde stau datele

Totul, într-un singur fișier SQLite:

```
%APPDATA%\ro.atelier.inventar\inventar.db
```

Pozele articolelor stau alături, în `imagini/`.

Aplicația face automat **o copie de siguranță pe zi** și păstrează ultimele 14, în
subfolderul `backup`. Fiecare copie e o arhivă `.zip` cu **baza de date și pozele**.
Baza se extrage cu `VACUUM INTO`, nu prin copierea fișierului: rulează în mod WAL,
iar o copiere simplă în timpul folosirii ar putea produce un backup tăcut corupt.

Ca să revii la o copie: închide aplicația din bara de sistem, dezarhivează copia și
pune `inventar.db` și folderul `imagini` peste cele existente. Nu există buton pentru
asta — o restaurare pornită din greșeală ar șterge tot ce ai lucrat de la acea copie
încoace.

---

## Construire din surse

Ai nevoie de [Node.js](https://nodejs.org/) 20+, [Rust](https://rustup.rs/) și,
pe Windows, de Visual Studio Build Tools cu componenta „Desktop development with C++".

```bash
npm install
npm run tauri dev      # pornește cu reîncărcare automată la salvare
npm run tauri build    # produce installer-ul în src-tauri/target/release/bundle/nsis
```

Prima compilare Rust durează câteva minute; următoarele sunt rapide.

```bash
npm run check          # tipuri TypeScript și componente Svelte
npm test               # 158 de teste pe mecanica bazei de date
```

---

## Cum e făcută

[Tauri 2](https://tauri.app/) (Rust) + [SvelteKit](https://svelte.dev/) în mod SPA
+ SQLite.

Aplicația e împărțită în două: un proces Rust care stă permanent în bara de sistem
și rulează motorul de alerte, și o fereastră care se construiește la cerere. **La
închiderea ferestrei, aceasta se distruge complet** — nu se ascunde. Diferența e
între ~390 MB și ~30 MB pentru o aplicație care stă pornită toată ziua.

Câteva convenții care contează dacă modifici codul:

- **`src/styles/tokens.css` e singura sursă de culori și spațieri.** Nicio culoare
  scrisă direct într-o componentă.
- **Culorile graficelor (`--seria-1…8`) nu se schimbă după gust.** Ordinea lor e
  mecanismul care ține perechile alăturate distincte pentru daltonism, verificată
  cu un validator pe ambele teme.
- **Momentele de timp se scriu explicit de aplicație, în ora locală.**
  `datetime('now')` din SQLite întoarce UTC; amestecate, comparațiile de scadență
  ies decalate cu diferența de fus.
- **Tipurile din `src/lib/types.ts` trebuie ținute la zi cu schema SQL** — nu există
  verificare automată între ele.

Bug-urile cunoscute, numerotate și documentate, sunt în [`docs/BUGS.md`](docs/BUGS.md).

Planul complet pe faze, cu deciziile și motivele lor, e în [`docs/PLAN.md`](docs/PLAN.md).
Contextul de produs — cine o folosește și după ce principii e proiectată — e în
[`PRODUCT.md`](PRODUCT.md).

---

## Licență

[MIT](LICENSE)
