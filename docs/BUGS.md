# Bug-uri

Fiecare problemă găsită primește un număr care nu se refolosește niciodată, chiar
dacă bug-ul e rezolvat sau se dovedește că nu era un bug. Așa se poate spune „vezi
#3" peste un an și înseamnă tot ce însemna atunci.

**Stări:** `DESCHIS` · `ÎN LUCRU` · `REZOLVAT` · `NU E BUG`

| # | Titlu | Stare | Găsit | Reparat |
|---|---|---|---|---|
| [001](#001--cannot-start-a-transaction-within-a-transaction) | `cannot start a transaction within a transaction` la adăugarea de bucăți | **REZOLVAT** | 15.08.2026, v1.0.0 | v1.0.1 |
| [002](#002--motorul-de-alerte-se-oprește-tăcut) | Motorul de alerte se oprește tăcut după câteva ore | DESCHIS | 20.08.2026, v1.0.1 | — |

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

## 002 · Motorul de alerte se oprește tăcut

**Stare:** DESCHIS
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

### Ipoteze, neconfirmate încă

1. Bucla din `bucla_alerte` moare — o panică într-un task `tokio` omoară doar acel
   task, tăcut, fără să oprească aplicația.
2. `ruleaza_o_data` eșuează în mod repetat, iar eroarea se scrie pe `stderr`, care
   e invizibil când aplicația e pornită normal, nu dintr-un terminal.
3. Cele două bucle (intervalul și ora fixă) își deschid fiecare propriul pool și se
   blochează reciproc pe scriere.

### Defectul de fond, dincolo de cauză

**Un motor care rulează în fundal fără niciun jurnal vizibil nu poate fi
diagnosticat.** Acum, dacă se oprește, nu există nicio urmă: nici în interfață, nici
într-un fișier. Asta trebuie reparat odată cu bug-ul, altfel următoarea oprire va fi
la fel de greu de prins.

### Direcția de reparație

1. **Jurnal pe disc** pentru procesul de fundal, plus un rând în Setări cu „ultima
   verificare: acum X minute". Dacă valoarea aia îngheață, se vede imediat.
2. **Bucla nu trebuie să poată muri**: fiecare rulare izolată, cu prinderea panicilor,
   astfel încât o eroare să sară un ciclu, nu să oprească totul.
3. **Reevaluare imediată după o schimbare relevantă** — completarea unui stoc, bifarea
   unui task. Nu are sens să aștepți 15 minute ca aplicația să afle ce tocmai ai făcut.

### Ocolire până la reparație

Repornirea aplicației din bara de sistem repornește și motorul. Butonul
**Verifică acum** din ecranul Alerte forțează o rulare imediată.
