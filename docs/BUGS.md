# Bug-uri

Fiecare problemă găsită primește un număr care nu se refolosește niciodată, chiar
dacă bug-ul e rezolvat sau se dovedește că nu era un bug. Așa se poate spune „vezi
#3" peste un an și înseamnă tot ce însemna atunci.

**Stări:** `DESCHIS` · `ÎN LUCRU` · `REZOLVAT` · `NU E BUG`

| # | Titlu | Stare | Găsit | Reparat |
|---|---|---|---|---|
| [001](#001--cannot-start-a-transaction-within-a-transaction) | `cannot start a transaction within a transaction` la adăugarea de bucăți | **REZOLVAT** | 15.08.2026, v1.0.0 | v1.0.1 |
| [002](#002--motorul-de-alerte-rămâne-mult-în-urmă-după-ce-calculatorul-doarme) | Motorul de alerte rămâne mult în urmă după ce calculatorul doarme | **REZOLVAT** | 20.08.2026, v1.0.1 | v1.1.0 |
| [003](#003--aplicația-se-oprește-brusc-cannot-move-state-from-destroyed) | Aplicația se oprește brusc: `cannot move state from Destroyed` | **DESCHIS** | 04.10.2026, v1.1.0 | — |

---

## 001 · `cannot start a transaction within a transaction`

**Stare:** REZOLVAT în v1.0.1
**Găsit:** 15 august 2026, versiunea 1.0.0
**Unde:** fișa articolului → **Adaugă bucăți**
**Severitate:** mare — blochează o operație obișnuită și poate lăsa baza într-o
stare din care următoarele scrieri eșuează până la repornire

### Ce se vede

La apăsarea butonului **Adaugă bucăți** pe fișa unui articol (observat pe un colet
ER, cu 4 bucăți deja existente), apare bara roșie:

```
error returned from database: (code: 1) cannot start a transaction within a transaction
```

Butonul rămâne blocat cu rotița de încărcare. Bucățile nu se adaugă.

### De ce se întâmplă

Cauza nu e în ecran, ci în `src/lib/db.ts`, funcția `transaction()`:

```ts
export async function transaction(fn) {
    await execute('BEGIN');
    try   { await fn(); await execute('COMMIT'); }
    catch { await execute('ROLLBACK'); throw err; }
}
```

`tauri-plugin-sql` lucrează printr-un **pool de conexiuni**. Fiecare apel de
`execute()` cere pool-ului o conexiune și o eliberează după. Nimic nu garantează
că `BEGIN`, instrucțiunile din interior și `COMMIT` ajung pe **aceeași** conexiune.

De aici, două moduri de eșec:

1. `BEGIN` pleacă pe o conexiune, iar `INSERT`-urile pe alta. Tranzacția nu
   înfășoară nimic, iar conexiunea cu `BEGIN` se întoarce în pool **rămasă în
   tranzacție**. Prima operație ulterioară care primește acea conexiune și încearcă
   `BEGIN` primește exact eroarea de mai sus.
2. Două operații care se suprapun în timp emit fiecare câte un `BEGIN`. A doua
   eșuează.

**O tranzacție nu se poate construi din apeluri separate peste un pool.** Asta e
greșeala de fond; eroarea văzută e doar simptomul ei.

### Ce mai e afectat

Aceeași funcție e folosită în cinci locuri:

| Fișier | Funcție | Ce ar trebui să fie atomic |
|---|---|---|
| `lib/inventar.ts` | `createItemType` | articolul + bucățile lui inițiale |
| `lib/inventar.ts` | `addUnits` | bucățile adăugate |
| `lib/productie.ts` | `addProduction` | producția + utilizarea sculei + ziua |
| `lib/productie.ts` | `deleteProduction` | ștergerea producției + a utilizării |
| `lib/productie.ts` | `updateProductionQty` | cantitatea + utilizarea corespondentă |

Ultimele trei sunt cele periculoase: acolo **contorul de uzură al sculei poate
rămâne desincronizat** de producția notată, dacă o parte trece și alta nu. E genul
de eroare care nu se vede imediat, ci peste săptămâni, ca o freză „consumată" pe
hârtie și bună în realitate.

### Cum a fost reparat

Nu prin cârpirea funcției `transaction()`. Abordarea în sine nu funcționează peste
un pool, deci funcția a fost **ștearsă**, iar fiecare loc care o folosea a primit
soluția potrivită mizei lui:

**1. `addUnits` — o singură instrucțiune.**
Un `INSERT` cu mai multe rânduri de valori. O instrucțiune e atomică prin
definiție, deci tranzacția nu mai e necesară deloc. Peste 200 de bucăți deodată se
împarte în mai multe instrucțiuni (limita de parametri din SQLite); fiecare rămâne
atomică, iar un eșec parțial lasă doar bucăți create în plus — vizibile în listă și
corectabile.

**2. `createItemType` — două instrucțiuni, cu eșec benign.**
Articolul, apoi bucățile. Nu e atomic, dar dacă a doua eșuează rămâne un articol
fără bucăți — stare pe care interfața o arată explicit („Nicio bucată înregistrată")
și pe care utilizatorul o corectează dintr-un buton. *Un eșec benign e preferabil
unei tranzacții care doar pare să existe.*

**3. Operațiile de producție — mutate în Rust.**
`productie_adauga`, `productie_sterge`, `productie_cantitate` sunt acum comenzi în
`src-tauri/src/productie.rs`, fiecare cu o tranzacție `sqlx` adevărată: o conexiune
anume, ținută pe toată durata operației, cu ROLLBACK automat dacă ceva eșuează.
Aici atomicitatea chiar contează — producția notată și contorul de uzură al sculei
trebuie să se schimbe împreună.

`db.ts` păstrează în locul funcției un comentariu care explică de ce a fost scoasă
și ce se face în loc, ca să nu fie rescrisă din reflex peste șase luni.

### Verificat

- `npm run check`: 179 fișiere, 0 erori, 0 avertismente
- `npm test`: 158 de teste, toate trecute
- `cargo check`: curat
- adăugare repetată de bucăți pe același articol, de mai multe ori la rând
- adăugare de bucăți imediat după crearea articolului

### Ocolire, pentru versiunile ≤ 1.0.0

Dacă apare eroarea, **repornește aplicația** din bara de sistem (Ieșire, apoi
redeschide). Conexiunile se închid și pool-ul pornește curat. Datele deja salvate
nu sunt afectate.

### Ce se învață din el

Un ajutor scris „ca la carte" poate fi complet greșit dacă ignoră cum funcționează
stratul de dedesubt. `BEGIN` / `COMMIT` sunt corecte în SQL — dar un pool de
conexiuni schimbă înțelesul lui „următoarea instrucțiune". Bug-ul n-a fost o
greșeală de sintaxă, ci o presupunere nescrisă: *că toate apelurile merg pe același
fir*. Presupunerile de felul ăsta nu apar în teste, fiindcă testele foloseau o
singură conexiune directă, nu pool-ul.


---

## 002 · Motorul de alerte rămâne mult în urmă după ce calculatorul doarme

**Stare:** REZOLVAT în v1.1.0
**Găsit:** 20 august 2026, versiunea 1.0.1
**Unde:** procesul de fundal (`src-tauri/src/scheduler.rs`)
**Severitate:** critică — anulează în tăcere funcția principală a aplicației

### Ce se vede

Un consumabil rămas sub pragul minim a fost completat (2 → 3 bucăți, prag 2), dar
alerta „sub pragul minim" a rămas afișată ore în șir, ca și cum aplicația n-ar ști
că stocul e acum peste prag.

### Măsurători

| | |
|---|---|
| Procesul aplicației | pornit de **22 h 10 min**, rulează |
| Ultima acțiune a motorului | **07:42:03** |
| Mișcarea de stoc care rezolvă alerta | **10:00:45** |
| Momentul observării | **13:08** |
| Rulări așteptate în interval | ~12 (interval configurat: 15 min) |
| Rulări efective | **0** |

### Ce NU e cauza

Regula de stoc a fost rulată separat, cu interogarea exactă din `alerts.rs`, pe baza
de date reală: întoarce **zero articole** sub prag. Tipurile sunt `real`, nu text,
deci nu e o comparație de șiruri. Cu lista de candidați goală, `rezolva_disparutele`
ar închide alerta la prima rulare.

**Logica e corectă. Problema e că nu se mai execută.**

### Cauza reală — și de ce toate cele trei ipoteze inițiale au fost greșite

Bănuisem o buclă moartă, o eroare repetată sau o blocare între cele două bucle.
**Niciuna nu era.** Bucla n-a murit niciodată.

Două observații au dus la răspuns:

1. Alerta a fost până la urmă închisă — la **13:14:55**, adică la șase minute după
   ce constatasem că „motorul nu mai rulează". Deci rula, dar **cu întârziere de
   ore**, nu deloc.
2. Jurnalul de sistem al Windows arată că mașina a intrat în **somn modern** de
   șase ori în aceeași zi: 07:50→09:16, 10:10→10:33, 11:09→11:11, 11:38→11:38,
   12:04→12:56.

Ultima acțiune a motorului fusese la 07:42 — cu opt minute înainte de primul somn.

**`tokio::time::sleep` măsoară timpul cât calculatorul e TREAZ.** Când Windows intră
în somn modern, cronometrul se oprește odată cu el. Un „somn de 15 minute" pornit la
07:42, pe un calculator care a dormit aproape toată dimineața, s-a terminat abia la
13:14.

Dovada indirectă era la vedere de la început și mi-a scăpat: **promptul de la ora
15:00 a funcționat corect** în tot acest timp. Acolo scrisesem bucla să compare
**ora reală** cu o țintă, nu să numere pe cronometru. Aceeași aplicație, două bucle,
una corectă și una nu — diferența era exact metoda de măsurare a timpului.

### Defectul de fond, dincolo de cauză

**Un motor care rulează în fundal fără niciun jurnal vizibil nu poate fi
diagnosticat.** Cauza reală s-a găsit abia după ce am pus cap la cap ora unei
rezolvări cu jurnalul de somn al Windows-ului — o reconstituire care n-ar fi fost
necesară dacă aplicația și-ar fi scris singură ce face. De aceea jurnalul s-a
construit **înaintea** reparației, nu după.

### Cum a fost reparat

**1. Bucla se orientează după ceasul de perete, nu după cronometru.**
Se trezește la fiecare 30 de secunde și compară ora reală cu o țintă. După trezirea
calculatorului, primul pas observă că ținta a trecut și rulează imediat. Când
detectează o pauză mai mare de două minute, o notează în jurnal — altfel un gol ar
părea o oprire.

**2. Jurnal pe disc pentru tot ce se întâmplă în fundal**, plus un rând în Setări cu
starea motorului și ultima verificare. Nu mai există niciun mesaj scris pe un canal
invizibil: alerte, prompt, backup, notificări, panici — toate lasă urmă.

**3. Bucla nu mai poate muri.** Fiecare rulare pleacă într-un task copil, iar bucla
îi așteaptă rezultatul: o panică e prinsă, scrisă în jurnal, și ciclul următor se
execută normal. Plus un cârlig global care scrie orice panică din aplicație.

**4. Reevaluare imediată după o schimbare relevantă** — completare de stoc, bifare de
task, marcare ca reascuțită, notarea producției. Chiar și cu motorul sănătos, nu are
sens să aștepți un sfert de oră ca aplicația să afle ce ai făcut sub ochii ei.

### Ocolire până la reparație

Repornirea aplicației din bara de sistem repornește și motorul. Butonul
**Verifică acum** din ecranul Alerte forțează o rulare imediată.

---

## 003 · Aplicația se oprește brusc: `cannot move state from Destroyed`

**Stare:** DESCHIS
**Găsit:** 4 octombrie 2026, în jurnal, versiunea 1.1.0 (întâmplat pe 10 și 14 septembrie)
**Unde:** bucla de evenimente a sistemului de ferestre (`tao`), declanșată probabil de
felul în care închidem fereastra (`src-tauri/src/lib.rs`)
**Severitate:** mare — procesul moare, deci alertele tac până la repornire

### Ce se vede

Nimic, în momentul respectiv. Aplicația dispare din tray fără mesaj. S-a descoperit
abia la citirea jurnalului, pentru care mulțumim cârligului de panică adăugat în 1.1.0.

### Dovada din jurnal

    2026-09-10 02:30:20  [PANICA]  panicked at tao-0.35.3 .../event_loop/runner.rs:371:25:
    cannot move state from Destroyed
    2026-09-10 02:34:18  [aplicatie]  pornita, versiunea 1.1.0
    2026-09-10 02:34:27  [alerte]  ciclul 1 incheiat; urmatorul la 02:49

    2026-09-14 15:22:55  [PANICA]  panicked at tao-0.35.3 .../event_loop/runner.rs:371:25:
    cannot move state from Destroyed
    2026-09-14 15:24:23  [aplicatie]  pornita, versiunea 1.1.0
    2026-09-14 15:24:32  [alerte]  ciclul 1 incheiat; urmatorul la 15:39

Că procesul a murit de tot, și nu doar un fir de execuție, se vede din **contorul de
cicluri care repornește de la 1**. Buclele de fundal numără de la pornirea aplicației;
dacă ar fi supraviețuit, ciclul ar fi continuat de la 174, respectiv 55.

### Măsurători

| | |
|---|---|
| Apariții în 45 de zile de folosire | **2** |
| Timp pierdut până la repornire | 3 min 58 s, respectiv 1 min 28 s |
| Ciclul atins înainte de prima cădere | 173 |
| Ciclul atins înainte de a doua | 54 |
| A doua cădere, față de promptul de la 15:00 | **22 de minute după** |
| Ambele, față de o trezire din somn | sub 30 de minute |

### Ipoteza

Tocmai tiparul care ține memoria la 30 MB: la închiderea ferestrei o **distrugem**
în loc să o ascundem, iar apoi împiedicăm aplicația să iasă, ca să rămână în tray.
Rezultatul e o buclă de evenimente fără nicio fereastră. Când îi mai ajunge un
eveniment — din tray, de la o notificare, de la trezirea din somn sau de la o
schimbare de ecran — `tao` încearcă o tranziție de stare pornind din `Destroyed`,
ceea ce codul lui tratează ca pe o situație imposibilă.

Momentele susțin ipoteza: a doua cădere vine la 22 de minute după ce s-a afișat
notificarea de la ora 15:00, iar ambele cad la mai puțin de o jumătate de oră după
o trezire din somn.

### Ce nu știm încă

Dacă un eveniment anume o declanșează sau e o cursa între distrugerea ferestrei
și bucla de evenimente. Două apariții în 45 de zile înseamnă că nu se poate
reproduce la cerere, deci nu se poate confirma reparația printr-un test.

### Plan de atac

1. versiunile de `tauri` și `tao`, și dacă una mai nouă rezolvă exact acest mesaj
2. încercare de reproducere, cu fereastra distrusă: eveniment din tray, clic pe
   notificare, suspendare și trezire, deconectare de monitor
3. reparație, în ordinea preferinței:
   1. ~~urcat `tauri` și `tao`~~ — **eliminată pe 4 octombrie 2026.** La lucrul pe
      1.2.0 a fost nevoie oricum de urcarea pachetelor, deci s-a ajuns de la
      `tauri` 2.11.5 la 2.12.1 și de la `tao` **0.35.3 la 0.37.1**. Panica e
      neatinsă: același mesaj, la aceeași linie 371 din același fișier. Verificat
      direct în sursa din registru, nu presupus.

      Ce s-a aflat însă citind codul nou: tranziția `(Destroyed, Destroyed)` e
      permisă, și doar `(Destroyed, _)` către orice altă stare crapă. Iar starea
      `Destroyed` se atinge chiar în ramura care trimite `Event::LoopDestroyed`.
      Deci întrebarea exactă devine: **de ce ajunge bucla să trimită
      `LoopDestroyed`, deși noi oprim ieșirea cu `prevent_exit`?** De acolo se reia.
   2. împiedicarea ieșirii devine selectivă — ținem minte dacă noi am distrus
      fereastra intenționat, în loc să blocăm orice cerere de ieșire
   3. o fereastră ascunsă ținută în viață, ca bucla să nu ajungă niciodată în
      `Destroyed`; doar dacă măsurăm costul în memorie, fiindcă 30 MB era toată miza

### De reținut

Bugul ăsta ar fi rămas invizibil fără jurnalul pe disc. A fost adăugat ca unealtă
de diagnostic pentru bugul 002 și a prins altceva, la șase săptămâni distanță. Merită
amintit când pare că instrumentarea nu-și merită efortul.
