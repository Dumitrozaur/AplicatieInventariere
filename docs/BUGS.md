# Bug-uri

Fiecare problemă găsită primește un număr care nu se refolosește niciodată, chiar
dacă bug-ul e rezolvat sau se dovedește că nu era un bug. Așa se poate spune „vezi
#3" peste un an și înseamnă tot ce însemna atunci.

**Stări:** `DESCHIS` · `ÎN LUCRU` · `REZOLVAT` · `NU E BUG`

| # | Titlu | Stare | Găsit | Reparat |
|---|---|---|---|---|
| [001](#001--cannot-start-a-transaction-within-a-transaction) | `cannot start a transaction within a transaction` la adăugarea de bucăți | **REZOLVAT** | 15.08.2026, v1.0.0 | v1.0.1 |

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
