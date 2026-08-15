# Bug-uri

Fiecare problemă găsită primește un număr care nu se refolosește niciodată, chiar
dacă bug-ul e rezolvat sau se dovedește că nu era un bug. Așa se poate spune „vezi
#3" peste un an și înseamnă tot ce însemna atunci.

**Stări:** `DESCHIS` · `ÎN LUCRU` · `REZOLVAT` · `NU E BUG`

| # | Titlu | Stare | Găsit |
|---|---|---|---|
| [001](#001--cannot-start-a-transaction-within-a-transaction) | `cannot start a transaction within a transaction` la adăugarea de bucăți | DESCHIS | 15.08.2026, v1.0.0 |

---

## 001 · `cannot start a transaction within a transaction`

**Stare:** DESCHIS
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

### Cum se repară

Nu prin cârpirea funcției `transaction()` — problema e că abordarea în sine nu
funcționează peste un pool. Trei măsuri, în ordinea efortului:

1. **`addUnits`: un singur `INSERT` cu mai multe rânduri.** O instrucțiune e atomică
   prin definiție, deci tranzacția dispare cu totul. Rezolvă bug-ul raportat.
2. **`createItemType`: două instrucțiuni,** articolul apoi un `INSERT` multiplu
   pentru bucăți. Nu e atomic, dar eșecul e benign — rămâne un articol fără bucăți,
   caz pe care interfața îl tratează deja și pe care utilizatorul îl poate corecta.
3. **Operațiile de producție se mută în Rust,** ca o comandă cu tranzacție
   adevărată (`pool.begin()`), unde conexiunea e sub control. Acolo atomicitatea
   chiar contează.

După aceea, `transaction()` se scoate din `db.ts`, ca să nu mai fie folosită din
reflex.

### Cum se verifică reparația

- adăugarea repetată de bucăți pe același articol, de mai multe ori la rând
- adăugarea de bucăți imediat după crearea articolului
- notarea unei producții cu scula completată, apoi ștergerea ei — contorul sculei
  trebuie să revină exact de unde a plecat (deja acoperit de `npm run test:productie`)

### Ocolire până la reparație

Dacă apare eroarea, **repornește aplicația** din bara de sistem (Ieșire, apoi
redeschide). Conexiunile se închid și pool-ul pornește curat. Datele deja salvate
nu sunt afectate.
