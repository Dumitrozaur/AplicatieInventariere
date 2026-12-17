# Plan — Aplicație inventariere atelier CNC

## Context

Ai un atelier CNC și în momentul de față evidența sculelor, a mentenanței și a lucrurilor de făcut nu există într-o formă structurată (începi de la zero, nu ai Excel de importat). Problema reală nu e „lista de scule" — e că **nu afli la timp** că o freză și-a atins durata de viață, că mașina are gresarea scadentă, că un șubler trebuie recalibrat sau că s-a terminat emulsia. În plus, vrei o evidență a **pieselor produse**, notată zilnic, ca să știi ce a ieșit din atelier.

Aplicația face deci trei lucruri:

1. **Evidența** — ce scule/mașini/instrumente ai, câte, unde, în ce stare
2. **Avertizarea** — te caută ea pe tine când o scadență se apropie, fără să stai cu aplicația deschisă
3. **Producția** — te întreabă zilnic la ora 15:00 ce s-a produs, pe categorii și piese definite de tine

Punctele 2 și 3 dictează arhitectura: aplicația stă permanent pornită în tray, deci trebuie să consume aproape nimic în repaus.

**Constrângeri stabilite:**

| Aspect | Decizie |
|---|---|
| Utilizatori | Un singur om, un singur PC → SQLite local, zero server |
| Identificare scule | Căutare manuală în listă (fără QR/barcode) |
| Bază de uzură scule | Număr de piese prelucrate |
| Categorii urmărite | Scule așchietoare, mașini CNC + mentenanță, portscule/coleți/mandrine, instrumente de măsură + consumabile |
| Producție | Jurnal zilnic, prompt la 15:00, categorii și piese **definite de tine din aplicație** |
| Notificare | Toast Windows + iconiță în tray cu număr de alerte |
| Nivel programare | Începător — planul e fazat ca să fie ceva funcțional devreme |
| Design UI | Vine de la tine la final → pregătim terenul din faza 0 (vezi *Design tokens*) |

---

## Stack recomandat: Tauri v2

**Frontend:** Svelte 5 + TypeScript + Vite
**Backend:** Rust (minim — majoritar plugin-uri oficiale)
**Bază de date:** SQLite

### De ce Tauri și nu altceva

| Criteriu | Tauri v2 | Electron | C# / WPF |
|---|---|---|---|
| RAM în tray (repaus) | **~30 MB** *(măsurat)* | ~180 MB | ~30–45 MB |
| RAM cu fereastra deschisă | ~390 MB *(măsurat, cu tot arborele WebView2)* | ~250–400 MB | ~60–90 MB |
| Dimensiune binar | **4,9 MB** *(măsurat)* | ~85 MB | ~65 MB (self-contained) |
| Design custom fidel | **HTML/CSS — 1:1 cu mockup-ul** | HTML/CSS | XAML — retemplating dureros |
| Dificultate pt. începător | Medie (toolchain) | Mică | Medie (XAML + MVVM) |

Cele două motive care decid:

- **Memoria.** Tauri folosește WebView2, care e deja instalat în Windows 11 — nu împachetezi un browser întreg ca Electron. Iar în repaus procesul Rust e practic gol. Contează, fiindcă aplicația stă pornită tot timpul.
- **Design-ul tău.** Ai spus că vii cu un design la final. HTML/CSS e singura tehnologie unde un mockup se traduce direct, fără să rescrii `ControlTemplate`-uri ca în WPF. Asta face faza de design ieftină în loc de dureroasă.

**Rust-ul nu e o problemă la nivelul tău** — nu scrii Rust „de mână" decât în ~250 de linii (scheduler + tray). Restul vine din plugin-uri oficiale: `tauri-plugin-sql`, `tauri-plugin-notification`, `tauri-plugin-autostart`, `tauri-plugin-single-instance`. Ziua de zi cu zi o petreci în TypeScript + HTML + CSS.

**De ce Svelte și nu React:** mult mai puțin boilerplate, se citește aproape ca HTML curat, bundle mai mic. Contează când înveți pe parcurs. Decizie revizuibilă în faza 0 dacă nu-ți place.

---

## Cheia consumului mic de memorie

Ăsta e trucul central al întregii arhitecturi, de implementat din faza 0:

**Când apeși X pe fereastră, fereastra se DISTRUGE, nu se ascunde.**

- `window.hide()` → WebView2 rămâne în RAM: câteva sute de MB permanent. ❌
- `window.close()` + recreare la click pe tray → rămâne doar procesul Rust. ✅

**Măsurat în F5, pe build de release:** 388 MB cu fereastra deschisă (7 procese) →
**30 MB** în bara de sistem (1 proces). Estimarea inițială de ~10 MB era optimistă;
raportul de 13:1 se confirmă însă pe deplin.

Costul: la redeschidere ai ~200–400 ms de pornire și se pierde starea UI (ce tab erai, ce filtru). Rezolvare: starea UI se salvează în `settings` la închidere și se reia la deschidere. Nu se simte diferența.

**Consecință importantă:** motorul de alerte și promptul zilnic de producție trebuie să ruleze în **Rust**, nu în JavaScript. JS-ul trăiește în WebView2, care e distrus. Un thread Rust verifică baza de date independent de fereastră.

```
┌──────────────────────────────────────┐
│ Proces Rust (mereu pornit, ~10 MB)   │
│  • tray icon + badge numeric         │
│  • timer 15 min → motor alerte       │
│  • timer ora fixă → prompt producție │
│  • toast Windows                     │
│  • SQLite                            │
└──────────────┬───────────────────────┘
               │ creată/distrusă la cerere
               ▼
┌──────────────────────────────────────┐
│ Fereastra WebView2 (~110 MB)         │
│  • Svelte UI                         │
└──────────────────────────────────────┘
```

---

## Model de date

Observația care simplifică inventarul: cele 4 categorii pe care le-ai cerut au aceleași proprietăți de bază și diferă **doar prin ce declanșează avertizarea**. Deci nu facem 4 module separate, ci un model unificat cu un contor polimorf.

| Categorie | Mod urmărire | Contor | Declanșator alertă |
|---|---|---|---|
| Scule așchietoare | exemplare individuale | piese prelucrate | contor ≥ limită |
| Mașini CNC | exemplare individuale | ore funcționare | ore sau calendaristic |
| Portscule / coleți | exemplare individuale | — | doar inventar |
| Instrumente măsură | exemplare individuale | — | calendaristic (calibrare) |
| Consumabile | cantitate (bulk) | — | stoc sub prag minim |

### Tabele — inventar (9)

```sql
categories(id, name, tracking_mode, meter_kind, icon, sort_order)
-- tracking_mode: 'individual' | 'bulk'   meter_kind: 'pieces' | 'hours' | NULL

item_types(id, category_id, code UNIQUE, name, manufacturer, mpn, supplier,
           attributes_json, qty_on_hand, min_qty, unit, default_life,
           notes, archived, created_at)
-- attributes_json: diametru, nr_dinti, material, acoperire, raza_colt,
--   con_prindere, domeniu_masurare... — evită 40 de coloane goale

item_units(id, item_type_id, label, status, location, meter_value, meter_limit,
           regrind_count, acquired_at, last_service_at, notes)
-- status: 'nou' | 'in_uz' | 'uzat' | 'la_reascutit' | 'in_reparatie' | 'casat'

usage_log(id, unit_id, at, amount, source, source_id, job_ref, note)
-- piese SAU ore; 'source' = 'manual' | 'production' (vezi mai jos)

stock_moves(id, item_type_id, delta, reason, at, note)

maintenance_plans(id, scope_type, scope_id, title, trigger_kind, threshold,
                  warn_before, last_done_at, last_done_meter, recurring, active)
-- trigger_kind: 'pieces' | 'hours' | 'calendar' | 'stock_min'

tasks(id, title, description, due_at, priority, status,
      link_type, link_id, recurrence, completed_at, created_at)

alerts(id, source_type, source_id, severity, title, body, due_at, status,
       snooze_until, first_raised_at, last_notified_at, resolved_at)

settings(key, value)
```

**De ce `item_types` + `item_units` separate:** ai 5 freze de 6mm identice, dar fiecare cu contorul ei de piese. Fără separare n-ai cum să știi *care* dintre ele e uzată. `item_types` = „ce fel de sculă", `item_units` = bucata fizică. UI-ul ascunde complexitatea.

### Tabele — producție (3)

```sql
part_categories(id, name, color, sort_order, archived, created_at)
-- COMPLET editabile din UI: adaugi/redenumești/ștergi categorii fără cod

parts(id, category_id, code UNIQUE, name, description, unit,
      cycle_time_min, material, client, notes, archived, created_at)
-- piesele pe care le produci — tot definite de tine din aplicație

production_log(id, prod_date, part_id, qty, machine_unit_id, tool_unit_id,
               operator, note, created_at)
-- machine_unit_id / tool_unit_id → item_units, ambele OPȚIONALE
```

**Legătura cu uzura sculelor — motivul pentru care e o economie reală:**

Contorul de uzură al sculelor e „număr de piese prelucrate". Dacă în jurnalul de producție completezi și câmpul opțional *sculă folosită*, atunci înregistrarea generează automat o intrare în `usage_log` cu `source='production'`, care incrementează contorul sculei. Nu introduci aceleași cifre de două ori.

- Completezi scula → contorul crește singur, iar alerta de uzură apare fără efort suplimentar
- Nu completezi scula → notezi doar producția, contoarele le actualizezi manual din ecranul de utilizare

`usage_log` rămâne **sursa unică de adevăr** pentru contoare; `production_log` e sursa pentru ce ai fabricat. Dacă ștergi o înregistrare de producție, se șterge și intrarea de utilizare generată de ea (prin `source_id`), iar contorul se recalculează.

---

## Motorul de alerte

O singură funcție Rust `evaluate_alerts()`, rulată la pornire + la fiecare 15 minute:

1. **Uzură sculă/mașină** — `meter_value >= meter_limit * warn_ratio` (implicit 80%) → *avertisment*; la 100% → *critic*
2. **Mentenanță calendaristică** — `last_done_at + threshold_days - warn_before <= now`
3. **Stoc** — `qty_on_hand <= min_qty` pentru categoriile `bulk`
4. **Deadline apropiat** — `due_at - warn_days <= now`, task nefinalizat
5. **Termen depășit** — `due_at < now`, task nefinalizat → *critic*
6. **Producție nenotată** — vezi secțiunea următoare

**Idempotență — regula care previne spam-ul:** fiecare alertă face UPSERT pe `(source_type, source_id)`. Dacă există deja una activă pentru aceeași sursă, nu se creează alta și **nu se retrimite toast**. Toast se trimite doar pentru alerte nou-create sau al căror `snooze_until` a expirat.

**Închidere automată:** când marchezi scula ca reascuțită (contor resetat) sau bifezi task-ul, alerta trece în `rezolvata` la următoarea evaluare. Nu ștergi alerte manual.

**Badge în tray:** `COUNT(*) WHERE status IN ('noua','vazuta')`. Windows nu are badge nativ pe iconița din tray → generăm iconițe PNG pre-făcute pentru 1–9 și „9+" și schimbăm iconița dinamic.

---

## Promptul zilnic de producție

Cerința: **în fiecare zi la 15:00, o notificare care îți amintește să notezi ce s-a produs.**

**Timer dedicat, nu tick-ul de 15 minute.** Scheduler-ul calculează exact următorul moment de declanșare și doarme până atunci. Altfel notificarea ar apărea „undeva între 15:00 și 15:15", ceea ce e neglijent pentru o cerință cu oră fixă.

**Reguli:**

- Ora e **configurabilă** din Setări (default 15:00), la fel și **zilele active** (default luni–vineri) — dacă lucrezi și sâmbăta, o bifezi
- Se declanșează doar dacă ziua curentă **nu are deja înregistrări** în `production_log`
- **Dacă PC-ul era oprit la 15:00:** la pornire, dacă e trecut de oră și ziua e nenotată → notifică imediat. Nu pierzi ziua.
- **Snooze:** „Amână 1 oră" din toast
- **Zile restante:** dacă există zile active din ultimele 7 fără înregistrări, o alertă separată „Ai 3 zile nenotate" cu link către formular
- Click pe toast → deschide fereastra **direct pe formularul de producție**, cu data completată

**Formularul de notare rapidă** (optimizat pentru introducere în serie, nu pentru frumusețe):

- Data preselectată = azi
- Rânduri repetabile: *categorie → piesă → cantitate*, cu Enter care adaugă rândul următor
- Câmpuri opționale per rând: mașină, sculă folosită, observații
- Buton „Nimic produs azi" — marchează ziua ca notată fără înregistrări, ca să nu te bată la cap

---

## Administrarea categoriilor și pieselor (din aplicație, nu din cod)

Cerință explicită. În ecranul **Producție → Administrare**:

- Adaugi / redenumești / reordonezi / arhivezi **categorii de produs**, cu o culoare pentru identificare vizuală
- Adaugi / editezi / arhivezi **piese** în cadrul unei categorii, cu cod, denumire, material, client, timp de ciclu
- **Arhivare, nu ștergere**, când există istoric de producție — altfel ai strica rapoartele. Ștergerea reală e permisă doar pentru intrări nefolosite.
- Categoriile de inventar (scule, mașini, etc.) vin cu valori inițiale din migrare, dar sunt editabile din Setări prin același mecanism

---

## Design tokens — pregătire pentru faza de design

Ca aplicarea design-ului tău să fie ieftină, din **faza 0**:

- Toate culorile, spațierile, fonturile, razele de colț, umbrele trăiesc în `src/styles/tokens.css` ca variabile CSS
- **Zero culori hardcodate** în componente — doar `var(--color-surface)`, `var(--space-3)` etc.
- Suport light/dark din start, prin redefinirea acelorași tokens

Astfel faza de design = rescrii un fișier de tokens + ajustezi câteva layouturi, nu rescrii UI-ul.

---

## Fazare

| Fază | Conținut | Rezultat vizibil |
|---|---|---|
| **F0** | Toolchain (Rust + Node + VS Build Tools), schelet Tauri, SQLite + migrări, `tokens.css`, copierea acestui plan în `docs/PLAN.md` | Pornește pe PC-ul tău și afișează o listă goală |
| **F1** | CRUD categorii, `item_types`, `item_units`. Formular dinamic pe `attributes_json`. Căutare + filtrare | Poți introduce tot inventarul real |
| **F2** | Log utilizare (piese/ore), contoare, mișcări de stoc, resetare la reascuțire | Vezi uzura acumulându-se |
| **F3** | **Producție:** administrare categorii + piese, formular de notare rapidă, jurnal zilnic, legătura opțională cu contorul sculelor | Notezi producția zilnică |
| **F4** | Task-uri cu deadline, prioritate, recurență, legare opțională de sculă | Lista de lucruri de făcut |
| **F5** | Motor alerte + tray + badge + toast + **prompt zilnic 15:00** + autostart + distrugerea ferestrei | **Aplicația te caută ea pe tine** |
| **F6** | Rapoarte producție: totaluri pe zi/săptămână/lună, pe categorie, top piese, grafice, export CSV | Vezi ce a ieșit din atelier |
| **F7** | Aplicarea design-ului tău | Arată cum vrei |
| **F8** | Installer NSIS, backup automat al bazei | Instalabil ca aplicație reală |

Sfârșitul lui F5 = aplicație complet funcțională. F6–F8 sunt valoare adăugată și finisaj.

---

## Fișiere principale

```
d:\AplicatieInventariere\
├── src\                          # frontend Svelte
│   ├── lib\db.ts                 # acces SQLite (query helpers)
│   ├── lib\types.ts              # tipuri TS oglindind schema
│   ├── routes\
│   │   ├── inventar\             # scule, mașini, portscule, instrumente, consumabile
│   │   ├── productie\            # jurnal zilnic + administrare categorii/piese
│   │   ├── taskuri\
│   │   ├── rapoarte\
│   │   ├── alerte\
│   │   └── setari\               # oră prompt, zile active, praguri, temă
│   ├── components\               # ItemTable, ItemForm, AlertBadge, ProductionRow...
│   └── styles\tokens.css         # ⚠ singura sursă de culori/spațieri
├── src-tauri\
│   ├── src\main.rs               # bootstrap, plugin-uri, tray
│   ├── src\alerts.rs             # evaluate_alerts() — motorul
│   ├── src\scheduler.rs          # timer 15 min + timer oră fixă
│   ├── src\tray.rs               # iconiță + badge dinamic
│   ├── migrations\               # 001_init.sql, 002_production.sql, ...
│   └── tauri.conf.json
├── docs\PLAN.md                  # copia acestui plan
└── README.md                     # instrucțiuni de rulare
```

---

## Riscuri

1. **Toolchain-ul (cel mai probabil punct de blocaj).** Rust + Node + Visual Studio Build Tools = ~3–4 GB și 30–60 min de instalare, cu pași care pot eșua obscur. **Mitigare:** F0 se ocupă exclusiv de asta; nu trecem mai departe până nu pornește un „hello world" pe PC-ul tău.
2. **Toast-urile cu butoane de acțiune** (Amână / Notează acum) necesită un AUMID înregistrat și un shortcut în Start Menu — funcționează abia după instalarea reală, **nu în `npm run tauri dev`**. Mitigare: în F5 testăm pe build instalat, nu în dev.
3. **Promptul zilnic devine zgomot dacă e prost calibrat.** Dacă te sună zilnic la 15:00 și tu notezi seara la 18:00, îl vei ignora. Mitigare: ora și zilele sunt configurabile din prima, plus butonul „Nimic produs azi".
4. **Scule vs. exemplare poate părea complicat la introducere.** Mitigare: în F1, dacă introduci o sculă cu cantitate 3, se generează automat 3 exemplare cu etichete secvențiale.

---

## Verificare

**F0:** `npm run tauri dev` deschide fereastra; `sqlite3 app.db ".tables"` arată cele 12 tabele.

**F1–F2:** introduci 10–15 scule reale, o mașină, 2 instrumente de măsură, 3 consumabile. Închizi și redeschizi — datele persistă.

**F3 — producție:**
1. Creezi din UI 3 categorii de produs și 5 piese, **fără să atingi codul**
2. Notezi producția pentru azi: 2 categorii, 40 + 15 bucăți
3. La un rând completezi și scula folosită → verifici că `meter_value` al sculei a crescut cu cantitatea
4. Ștergi rândul → contorul sculei scade înapoi
5. Redenumești o categorie → înregistrările existente rămân legate corect

**F5 — testul central al aplicației:**
1. Setezi ora promptului la „peste 2 minute" → la ora fixă apare toast „Notează producția de azi"; click pe el deschide direct formularul cu data de azi
2. Notezi ceva → a doua zi promptul reapare, dar **nu și în aceeași zi** (idempotență)
3. Setezi o freză cu `meter_limit = 100` și îi loghezi 85 de piese → în ≤15 min apare toast „80% din durata de viață" + badge `1` în tray
4. Aștepți o a doua evaluare → **nu apare al doilea toast**
5. Marchezi scula ca reascuțită → alerta dispare singură, badge scade
6. **Testul de memorie:** închizi fereastra cu X → în Task Manager procesul rămâne sub ~15 MB; click pe tray → fereastra revine cu datele intacte
7. Închizi aplicația înainte de ora promptului, o pornești după → notificarea apare imediat (zi nenotată)
8. Repornești Windows → aplicația pornește singură în tray

**F6:** cu 2 săptămâni de date introduse, raportul lunar arată totaluri corecte pe categorie; exportul CSV se deschide corect în Excel.

**F8:** instalezi installer-ul pe curat, verifici că toast-urile au butoane funcționale și că backup-ul bazei se creează.

---

# Jurnal de implementare

## F0 — încheiată

**Instalat pe acest calculator:** MSVC Build Tools 2022 17.14 (doar `VC.Tools.x86.x64`
+ Windows SDK, nu workload-ul C++ complet), Rust 1.97.1 pe target `x86_64-pc-windows-msvc`.
Node 24.17, npm 11.13, git și WebView2 Runtime 151 existau deja.

**Stack confirmat:** SvelteKit cu `adapter-static` în mod SPA (`ssr = false`) + Tauri v2.

## Abateri față de plan, cu motivele lor

**1. 13 tabele, nu 12 — s-a adăugat `production_days`.**
Planul spunea că promptul zilnic se declanșează dacă ziua nu are înregistrări în
`production_log`. Dar asta face imposibil butonul „Nimic produs azi": o zi în care
chiar nu s-a produs nimic e identică, pentru bază, cu o zi nenotată — deci ai fi
întrebat la nesfârșit. `production_days` marchează ziua ca închisă, cu status
`notat` sau `nimic_produs`.

**2. Contoarele se întrețin prin trigger-e SQL, nu prin cod de aplicație.**
`usage_log` și `stock_moves` au trigger-e AFTER INSERT/UPDATE/DELETE care actualizează
`item_units.meter_value`, respectiv `item_types.qty_on_hand`. Astfel cerința
„ștergi înregistrarea → contorul scade înapoi" funcționează din bază, nu depinde de
a nu uita o linie de cod într-un ecran.

**3. `alerts.source_id` e TEXT, nu INTEGER.**
Trebuie să țină și id-uri numerice (scule, task-uri), și date calendaristice
(`'2026-08-13'`) pentru alertele de producție zilnică.

## De reținut pentru fazele următoare

- **Ștergerea unei înregistrări de producție** trebuie să șteargă explicit, în aceeași
  tranzacție, și rândul generat în `usage_log` (`source = 'productie'`, `source_id = id`).
  SQLite declanșează trigger-ele pe ștergeri în cascadă doar cu `recursive_triggers`
  activat, iar noi nu ne bazăm pe asta.
- **Toast-urile cu butoane** cer AUMID înregistrat și scurtătură în Start Menu →
  se testează pe build instalat, nu în `npm run tauri dev`.
- **`tauri.conf.json`** are `targets: ["nsis"]`, iar profilul de release e optimizat
  pentru dimensiune (`lto`, `opt-level = "s"`, `strip`).

## F1 — încheiată

Inventar complet funcțional pentru toate cele cinci categorii.

**Ecrane:** `/inventar` (listă cu căutare și filtrare), `/inventar/nou`,
`/inventar/[id]` (fișa cu bucățile fizice), `/inventar/[id]/editare`,
`/setari` (categorii + temă). Rutele viitoare au pagini care explică ce urmează,
ca meniul să nu ducă în 404.

**Componente reutilizabile** în `src/components/`: `Button`, `Field`, `StatusBadge`,
`WearBar`, `EmptyState`, `ItemTypeForm`, `Placeholder`. Toate folosesc exclusiv
tokens — zero culori scrise direct.

### Decizii luate pe parcurs

**Câmpurile specifice fiecărei categorii stau în `src/lib/attributes.ts`, cheia fiind
ID-ul categoriei.** O freză are diametru și dinți, un șubler are domeniu de măsurare.
Cheia e ID-ul, nu numele, ca redenumirea unei categorii să nu rupă definițiile.
O categorie nouă, adăugată de utilizator, primește doar câmpurile comune — nu se strică.

**Căutarea ignoră diacriticele și rulează în memorie, nu prin SQL.** `LIKE` din SQLite
nu poate ignora diacriticele, iar în atelier nimeni nu scrie „carbură" cu diacritice
când caută în grabă. Rândurile se pregătesc o singură dată la încărcare
(`pregateste()`), cu atributele parsate și textul de căutare deja normalizat — altfel
JSON-ul s-ar parsa de mii de ori pe secundă la fiecare literă tastată.
**Limită cunoscută:** peste ~10 000 de articole asta trebuie mutat în SQL, cu o
coloană normalizată și index.

**Editarea se face pe rute proprii, nu în ferestre modale.** Se potrivește cu
introducerea de la tastatură și permite Înapoi, reîmprospătare și deschidere în filă nouă.

**Ștergerile sunt protejate de istoric.** O bucată cu utilizare înregistrată nu se
poate șterge — se marchează „Casat". O categorie cu articole se arhivează, nu se șterge.
Altfel s-ar rupe rândurile care le referă.

**S-a adăugat `PRODUCT.md`** la rădăcină: contextul de produs (utilizator, scop,
principii de design, cerințe de accesibilitate) care ghidează deciziile de interfață.

### Verificat

- `npm run check`: 164 fișiere, 0 erori, 0 avertismente
- 26 de teste automate pe schema SQL, toate trecute: triggerele de contor
  (adăugare, corecție, ștergere), resetarea la reascuțire, triggerele de stoc,
  indexul anti-spam al alertelor, legătura producție→uzură, constrângerile CHECK
  (`scripts/test-schema.mjs`)

---

# Unde am rămas

**Fazele F0 și F1 sunt încheiate și verificate.** Aplicația pornește, inventarul
funcționează cap-coadă pentru toate cele cinci categorii.

## Decizie de luat la începutul sesiunii următoare

**Propunere: se comasează restul fazei F2 cu faza F3.**

Din F2 au intrat deja în F1, în mod natural: mișcările de stoc (`addStockMove` +
triggerele din baza de date) și resetarea contorului la reascuțire (`markReground`).
Mai rămâne un singur lucru: jurnalul de utilizare — „am făcut 40 de piese cu freza asta".

Dar exact asta face și formularul de producție din F3, când completezi câmpul
opțional *sculă folosită*: scrie în `production_log` și generează rândul din
`usage_log` care mișcă contorul. Construite separat, ar fi două ecrane care fac
același lucru.

**Ce ar cuprinde faza comasată:**

1. Administrare categorii de produs și piese, din aplicație
2. Formularul de notare a producției, optimizat pentru introducere în serie
3. Butonul „Nimic produs azi" (scrie în `production_days`)
4. Legătura producție → `usage_log` → contor de uzură, cu ștergere care se anulează corect
5. Un ecran simplu de înregistrare a utilizării fără producție — pentru orele de
   funcționare ale mașinilor, unde nu se produc piese identificabile

**Atenție la implementare:** ștergerea unei înregistrări de producție trebuie să
șteargă explicit, în aceeași tranzacție, și rândul generat în `usage_log`
(`source = 'productie'`, `source_id = id`). SQLite declanșează triggerele pe ștergeri
în cascadă doar cu `recursive_triggers` activat, iar noi nu ne bazăm pe asta.
Mecanismul e deja acoperit de testele din `npm run test:schema`.

## De verificat manual (nu s-a putut automat)

Interfața nu a fost testată prin click — merită parcursă o dată:

- adăugarea unui articol cu mai multe bucăți, numerotarea automată `COD #1…#n`
- căutarea fără diacritice („carbura 8")
- schimbarea stării unei bucăți și butonul **Reascuțită**
- adăugarea unei categorii proprii din Setări
- comutarea temei deschisă / întunecată

## Comenzi utile

```bash
npm run tauri dev     # pornește aplicația
npm run check         # tipuri TypeScript și Svelte
npm run test:schema   # 26 de teste pe schema SQL
```

## F3 — încheiată (include și restul fazei F2)

Producție completă plus jurnalul de utilizare. F2 s-a comasat aici, cum era propus:
notarea producției cu scula completată *este* jurnalul de utilizare, iar fără orele
de mașină alertele de mentenanță din F5 n-ar avea pe ce să se declanșeze.

**Ecrane noi:** `/productie` (notare pe zi + istoric), `/productie/administrare`
(categorii de produs și piese). Panoul de pornire `/` a înlocuit ecranul de depanare
din F0. Jurnalul de utilizare s-a adăugat în fișa articolului, desfășurabil pe rând.

### Decizii luate pe parcurs

**Piesa se alege scriind codul, cu `<datalist>`, nu dintr-o listă derulantă.**
Fluxul e: cod → Enter → cantitate → Enter → rând adăugat. Cu zeci de piese definite,
o listă derulantă ar cere mouse-ul la fiecare rând.

**Mașina și scula rămân selectate după adăugarea unui rând.** Într-o serie lucrezi pe
aceeași mașină cu aceeași sculă; se golesc doar piesa și cantitatea. Principiul 3 din
`PRODUCT.md`: ce se poate deduce se completează singur.

**Ștergerea unei zile golite o redeschide.** Dacă ștergi ultimul rând al unei zile,
rândul din `production_days` cu status `notat` dispare — altfel promptul de la ora
fixă ar considera ziua rezolvată și n-ar mai întreba niciodată de ea.

**Corecția cantității actualizează și rândul din `usage_log`.** Altfel contorul de
uzură ar rămâne pe valoarea veche, tăcut.

**Rândurile de utilizare venite din producție nu se pot șterge din fișa sculei** —
apar cu lacăt. Se șterg din ecranul de producție, ca să dispară amândouă odată.

**Panoul de pornire e o listă de lucruri de rezolvat, nu un tablou de metrici.**
`PRODUCT.md` respinge explicit șablonul „număr uriaș + etichetă mică + statistici de
sprijin": într-un atelier informația utilă e o listă, nu un scor.

### Verificat

- `npm run check`: 167 fișiere, 0 erori, 0 avertismente
- `npm test`: **50 de teste, toate trecute** (26 pe schemă + 24 pe mecanica producției)
- Testele acoperă exact secvențele SQL ale funcțiilor: generarea rândului de utilizare,
  corecția cantității în ambele sensuri, ștergerea cu readucerea contorului,
  redeschiderea zilei golite, suprascrierea lui „nimic produs", orele zecimale de
  mașină, protecția rândurilor din producție

### Rămâne pentru F5

Legătura e gata în baza de date, dar **nimic nu rulează încă în fundal**: promptul de
la 15:00, alertele de uzură și iconița din bara de sistem vin în faza 5. Deocamdată
panoul se actualizează doar când îl deschizi.

## F4 — încheiată

Task-uri cu termen, prioritate, recurență și legătură opțională către o sculă,
o mașină sau o piesă.

**Ecran:** `/taskuri` — adăugare rapidă sus, listă grupată pe urgență
(Termen depășit / Azi / Săptămâna asta / Mai târziu / Fără termen), editare
desfășurată în linie. Panoul de pornire arată acum și task-urile depășite și pe
cele scadente azi.

### Decizii luate pe parcurs

**Termenele se stochează mereu ca `YYYY-MM-DD HH:MM:SS`, iar când alegi doar o zi
ora devine 23:59.** Altfel un task pus pe azi ar apărea depășit de la miezul nopții
— fals, și suficient ca avertizările să-și piardă credibilitatea. Ora exactă se
poate pune manual, când contează.

**Un task recurent bifat creează un rând nou, nu îl mută pe cel vechi.** Într-un
atelier contează să poți răspunde la „când am gresat ultima dată mașina", nu doar
la „când urmează".

**Următorul termen se calculează din termenul precedent, nu din ziua de azi.** O
mentenanță lunară bifată cu trei zile întârziere rămâne pe aceeași zi din lună;
altfel data ar aluneca la fiecare repetare. Dacă termenul precedent e mult în urmă,
se sare înainte până se trece de momentul curent — un task zilnic neatins două
săptămâni nu trebuie să producă paisprezece apariții deja depășite.

**Logica de termene a fost extrasă în `src/lib/recurenta.ts`, fără niciun import.**
Așa poate fi rulată direct de Node în teste, fără să pornească aplicația. Sunt
regulile cel mai ușor de greșit din tot proiectul.

### Verificat

- `npm run check`: 169 fișiere, 0 erori, 0 avertismente
- `npm test`: **89 de teste** (26 schemă + 24 producție + 39 termene și recurență)
- Recurența lunară e testată pe cazurile care rup implementările naive:
  31 ianuarie → 28 februarie → **31** martie (ziua nu alunecă), 31 ianuarie →
  29 februarie în an bisect, 31 mai → 30 iunie

> Un test a picat la prima rulare, dar greșită era **expectația din test**, nu codul:
> un task lunar din 15 ianuarie, verificat pe 14 august, are următoarea apariție pe
> 15 august, nu pe 15 septembrie. Testul a fost corectat și completat cu perechea
> lui (referință după ziua 15 → sare în septembrie).

## F5 — încheiată

Aplicația nu mai așteaptă să fie deschisă: stă în bara de sistem, verifică singură
și te caută ea pe tine.

**Rust nou:** `db.rs` (conexiune proprie la aceeași bază), `alerts.rs` (motorul cu
cele cinci reguli), `scheduler.rs` (două bucle), `tray.rs` (iconiță cu numărul
desenat pixel cu pixel). **Interfață nouă:** `/alerte`, plus panoul de avertizări
din Setări.

### Corectură la o cifră din plan

Planul spunea **~10 MB** în repaus. Măsurat pe build de release: **~30 MB**.
Estimarea inițială a fost optimistă. Raportul rămâne bun — 388 MB cu fereastra
deschisă față de 30 MB în bara de sistem, adică o scădere de 13 ori, și sub o
șesime din ce ar consuma un Electron — dar cifra corectă e 30, nu 10.
Binarul de release: **4,9 MB**.

### Un bug prins doar la rulare

Prima încercare de a închide fereastra a **oprit aplicația de tot**. Tauri iese
implicit când dispare ultima fereastră — exact ce facem noi la apăsarea pe X.
Nu se vede în teste, doar rulând.

Rezolvat prin interceptarea evenimentului de ieșire: `RunEvent::ExitRequested` cu
`code: None` (au ieșit ferestrele) e blocat, iar `code: Some(_)` (meniul „Ieșire")
trece. Fără distincția asta, aplicația n-ar mai fi putut fi închisă deloc.

### Decizii luate pe parcurs

**Toate momentele de timp se scriu explicit, în ora locală.** `datetime('now')` din
SQLite întoarce **UTC**, iar termenele scrise din interfață sunt locale. Comparate
între ele, alertele ar fi sunat cu 3 ore decalaj vara, iar jurnalul de utilizare
afișa deja ore greșite. Regula e documentată în `src/lib/recurenta.ts`; valorile
implicite din schemă rămân doar ca plasă de siguranță.

**Fereastra nu mai e declarată în `tauri.conf.json`,** ci construită din Rust. O
fereastră din configurare s-ar crea singură la fiecare pornire — inclusiv la
pornirea automată cu Windows, unde tocmai asta vrem să evităm.

**Agravarea reanunță.** Când o sculă trece de la 80% la 100%, `last_notified_at` se
golește și primești a doua notificare. O alertă care se înrăutățește merită o a doua
vorbă; una care stagnează, nu.

**Cel mult 3 notificări deodată,** apoi una de rezumat. Zece ferestre una peste alta
nu sunt de zece ori mai utile — sunt de zece ori mai ușor de ignorat, și atunci se
pierde și prima.

**Cifrele de pe iconiță sunt o hartă de pixeli 3×5 desenată de mână**, nu o fontă:
la 16×16 pixeli orice rasterizator produce o pată gri.

**Amânarea e singurul mod de a face o alertă să tacă.** Nu poți „rezolva" din ecran
o freză care chiar e uzată — motivul nu dispare, deci alerta ar reveni imediat.
Se închid singure când motivul dispare: marchezi scula reascuțită, bifezi task-ul,
completezi stocul.

### Verificat

- `npm run check`: 173 fișiere, 0 erori, 0 avertismente
- `npm test`: **119 teste** (26 schemă + 24 producție + 39 termene + 30 alerte)
- Testele de alerte acoperă tocmai ce nu se vede ușor: idempotența (a doua rulare
  tace), reanunțarea la agravare, închiderea automată, reapariția după rezolvare,
  amânarea și expirarea ei, imposibilitatea a două alerte active pe aceeași sursă
- Verificat la rulare: aplicația supraviețuiește închiderii ferestrei, memoria scade
  de la 388 MB la 30 MB, iar fereastra se reconstruiește corect

> **Patru teste au picat la prima rulare din vina testului, nu a motorului:**
> helper-ul număra alerte de orice fel, iar consumabilul „Emulsie" (prag 20, stoc 0)
> ridica o alertă de stoc încă de la prima evaluare. Verificările au fost țintite
> pe tipul sursei.

### Rămâne pentru F8

**Toast-urile cu butoane de acțiune** („Amână", „Notează acum") cer un AUMID
înregistrat și o scurtătură în Start Menu — funcționează abia după instalarea
propriu-zisă, nu din `npm run tauri dev`. Notificările simple funcționează acum.

---

# Unde am rămas — sfârșitul sesiunii 3

*(Secțiunea „Unde am rămas" de mai sus, dinaintea fazelor F3–F5, e istorică.
Aceasta o înlocuiește.)*

**F0–F5 sunt încheiate.** Aplicația e funcțională cap-coadă: inventar, producție,
task-uri, și motorul de alerte care rulează în fundal, în bara de sistem.

## Starea la închiderea sesiunii

- `npm run check`: 173 fișiere, 0 erori, 0 avertismente
- `cargo check`: curat
- `npm test`: 119 teste, toate trecute
- Aplicația rula din `src-tauri/target/release/inventar-atelier.exe`, în bara de
  sistem. Se oprește din meniul iconiței → **Ieșire**.

## Ce urmează — trei variante

**F7 — design-ul tău.** Cel mai valoros, dacă ai mockup-ul pregătit. Tokens-urile
din `src/styles/tokens.css` sunt singura sursă de culori și spațieri din tot
proiectul; aplicarea unui design înseamnă rescrierea acelui fișier plus ajustări
de layout, nu rescrierea ecranelor.

**F6 — rapoarte de producție.** Totaluri pe zi/săptămână/lună, defalcare pe
categorie și piesă, consum de scule raportat la producție, export CSV. Are nevoie
de câteva săptămâni de date notate ca să spună ceva util — deci merită după ce
folosești aplicația o vreme.

**F8 — installer și backup.** Installer NSIS, backup automat al bazei, plus
**toast-urile cu butoane de acțiune** („Amână", „Notează acum"), care cer AUMID
înregistrat și scurtătură în Start Menu — funcționează abia pe build instalat.

**Recomandarea mea:** F8 înaintea lui F6. Motivul e practic — până nu e instalată
ca aplicație reală, cu pornire automată și backup, nu o poți folosi zilnic în
atelier; iar fără folosire zilnică, F6 n-are date pe care să raporteze.

## De verificat manual, când ai timp

Nimic din interfață n-a fost testat prin click în nicio sesiune — n-am cum să văd
ecranul. Merită parcurs o dată:

- **F5:** Setări → Avertizări → pune ora promptului peste două minute, lasă
  aplicația și așteaptă notificarea. Tot acolo, pornirea automată cu Windows.
- **F3:** notarea producției de la tastatură — cod piesă, Enter, cantitate, Enter
- **F4:** un task recurent bifat trebuie să genereze imediat următoarea apariție
- **F1:** căutarea fără diacritice („carbura 8"), butonul „Reascuțită"

## Comenzi

```bash
npm run tauri dev     # dezvoltare, cu reîncărcare la salvare
npm test              # 119 teste pe mecanica bazei de date
npm run check         # tipuri TypeScript și Svelte
cd src-tauri && cargo check    # verifică Rust-ul
```

## F8 — încheiată

Aplicația se instalează ca program adevărat, își face singură copii de siguranță,
iar notificările au butoane de acțiune.

### Ce s-a construit

**`backup.rs`** — o copie pe zi, cu păstrarea ultimelor 14. Folosește `VACUUM INTO`,
nu copierea fișierului: baza rulează în mod WAL, iar o copiere simplă în timpul
folosirii ar putea prinde fișierul fără modificările din jurnal — adică un backup
tăcut corupt, cel mai rău fel de eșec. `VACUUM INTO` produce un instantaneu
consistent și compactat.

**`notify.rs`** — notificări prin API-ul WinRT direct, fiindcă
`tauri-plugin-notification` nu expune butoanele de acțiune pe Windows. O alertă
primește „Amână o oră" și „Deschide"; promptul de producție primește „Notează acum"
și „Nimic produs". Butoanele lucrează direct în baza de date, fără să deschidă
fereastra.

**Installer NSIS** — per-utilizator (fără UAC), în limba română, 2,08 MB.

### Decizii luate pe parcurs

**Instalare per-utilizator, nu pentru tot calculatorul.** Fără UAC, fără drepturi de
administrator. Aplicația e a unui singur om pe calculatorul lui; instalarea pentru
toți utilizatorii ar cere elevare la fiecare actualizare, degeaba.

**Fără buton de restaurare.** Se poate face o copie din Setări, dar revenirea la o
copie se face manual, cu pașii explicați în interfață. O restaurare pornită din
greșeală ar șterge tot ce s-a lucrat de la acea copie încoace — un buton acolo ar
fi o capcană, nu o facilitate.

**Notificările au un identificator de rezervă.** Windows leagă notificările de
`AppUserModelID`, care trebuie să existe ca scurtătură în Meniul Start. Dacă
aplicația rulează neinstalată (din `npm run tauri dev`), Windows refuză toast-ul;
codul reîncearcă atunci cu identificatorul PowerShell, care e mereu înregistrat.
Rezultatul: în dezvoltare notificările apar sub numele „PowerShell", după instalare
sub numele aplicației. Fără asta, notificările pur și simplu n-ar apărea în dezvoltare
și ar părea că nu funcționează.

### Verificat pe build-ul instalat

- Instalare silențioasă, cod de ieșire 0, fără UAC
- Instalat în `%LOCALAPPDATA%\Inventar Atelier\` (5,08 MB) + scurtătură în Meniul Start
- **Backup automat creat la ~25 s după pornire**, iar copia a fost deschisă și
  verificată separat: 13 tabele, 5 categorii, 10 setări, `PRAGMA integrity_check` = ok
- `npm run check`: 173 fișiere, 0 erori, 0 avertismente
- `npm test`: 119 teste, toate trecute
- `cargo check`: curat

### Rămâne de finisat

**Installer-ul e româno-englez amestecat.** Textele standard NSIS (Înainte, Instalare,
Anulare) sunt în română, dar mesajele proprii ale Tauri rămân în engleză — Tauri nu
are traducere română pentru ele. Se rezolvă cu un fișier de limbă propriu, declarat
în `bundle > windows > nsis > custom_language_files`. Nu afectează funcționarea.

**Butoanele notificărilor n-au fost testate prin apăsare** — necesită click uman pe
o notificare reală.

## F6 — încheiată

Rapoarte de producție: cât s-a produs, când, ce anume și cu ce scule.

**Ecran nou:** `/rapoarte` — un singur rând de filtre deasupra, cifra mare cu
totalul, grafic pe zi/săptămână/lună, defalcări pe categorie și pe piesă, tabel
cu sculele folosite, vedere de tabel și export CSV.

### Paleta a trebuit refăcută

Culorile pe care le alesesem pentru categoriile de produs în F3 **au picat
validarea de daltonism**, și nu marginal:

- roșu `#c02626` și chihlimbar `#b45309` aveau ΔE **3,1** pentru deutan — practic
  aceeași culoare pentru cine nu distinge roșu de verde
- aceeași pereche avea ΔE **8,3** la vedere normală, sub pragul de 15 — greu de
  deosebit **chiar și cu vedere bună**
- teal-ul și griul cădeau sub pragul de saturație: se citeau ca gri

Au fost înlocuite cu o paletă de opt nuanțe verificată cu validatorul, **pe
fundalurile reale ale aplicației** (`#ffffff` și `#1d2025`), în ambele teme.
Ordinea sloturilor nu e decorativă — ea ține perechile alăturate distincte.
Nu reordona și nu adăuga o a 9-a culoare fără să revalidezi.

**Culoarea se stochează acum ca număr de slot ('1'…'8'), nu ca cod hexazecimal**,
fiindcă fiecare slot are altă nuanță în temă deschisă față de cea întunecată. Un
hex fix ar fi arătat prost pe una dintre ele.

### Decizii de grafic

**Granularitatea se alege singură, nu de utilizator.** 90 de bare zilnice într-un
grafic de 600px produc bare de 4px, adică o pată. Peste 45 de zile se trece la
săptămâni, peste 240 la luni.

**Zilele fără producție apar cu zero, nu lipsesc.** Un gol pe axă e informație
(„atunci nu s-a produs"); omiterea lor ar face distanțele mincinoase.

**O singură etichetă directă pe grafic — vârful.** Un număr pe fiecare bară nu se
citește, doar aglomerează.

**Toate barele graficului pe zi au aceeași culoare.** Colorarea mai-închis-unde-e-mai-mare
ar dubla informația pe care lungimea barei o dă deja, și ar consuma singurul canal liber.

**Media se raportează la zilele lucrate, nu la toate zilele din interval** — altfel
o vacanță ar face media să pară proastă.

**CSV-ul folosește punct-virgulă și pornește cu BOM.** La noi virgula e separator
zecimal, deci un CSV cu virgule ar ajunge tot pe o coloană; fără BOM, diacriticele
apar stricate în Excel.

### Verificat

- `npm run check`: 178 fișiere, 0 erori, 0 avertismente
- `npm test`: **158 de teste** (26 schemă + 24 producție + 39 termene + 30 alerte
  + 39 rapoarte)
- Paleta validată cu scriptul, în ambele teme, pe suprafețele reale
- Aplicația pornește curat, fără erori

> **Un test a intrat în buclă infinită și a epuizat memoria** — din aceeași capcană
> UTC/local reparată în F5. Ajutorul scris în grabă în test folosea `toISOString()`,
> care convertește la UTC: miezul nopții local devine ziua precedentă la un fus
> estic, deci ziua nu avansa. Codul aplicației era corect; testul a fost trecut pe
> `adunaZile` din `perioade.ts`.

### Nu s-a putut verifica

**Graficele n-au fost văzute randate** — baza nu are producție notată, deci ecranul
arată starea goală. Logica e testată, aspectul nu.

---

# Unde am rămas — sfârșitul sesiunii 5

*(Secțiunile „Unde am rămas" de mai sus sunt istorice. Aceasta le înlocuiește.)*

**F0–F6 și F8 sunt încheiate.** Mai rămâne **F7 — design-ul**, plus pregătirea
pentru publicare pe GitHub și marcarea versiunii 1.0.

## Starea la închiderea sesiunii

- `npm run check`: 178 fișiere, 0 erori, 0 avertismente
- `cargo check`: curat
- `npm test`: 158 de teste, toate trecute
- Aplicația **instalată** (`%LOCALAPPDATA%\Inventar Atelier\`) e dinaintea lui F6 —
  n-are ecranul de rapoarte. Se reface la build-ul final de mâine, după design.

## Mâine — F7 și lansarea 1.0

### 1. Design-ul (F7)

Utilizatorul aduce mockup / captură / exemplu. Tokens-urile din
`src/styles/tokens.css` sunt singura sursă de culori și spațieri; se rescrie acel
fișier plus ajustări de layout, nu ecranele.

**Atenție la culorile graficelor:** `--seria-1…8` NU se schimbă după gust. Ordinea
lor e mecanismul care ține perechile alăturate distincte pentru daltonism, iar
paleta actuală a trecut validatorul pe ambele teme. Dacă design-ul cere alte culori
de serie, ele trebuie **revalidate**:

```bash
node <skill>/scripts/validate_palette.js "<8 hexuri>" --mode light --surface "#ffffff"
node <skill>/scripts/validate_palette.js "<8 hexuri>" --mode dark  --surface "<noul fundal>"
```

Restul tokens-urilor (accent, suprafețe, text, severități) se pot schimba liber.

### 2. Pregătirea pentru GitHub

Nimic din astea nu există încă:

- **`git init`** — proiectul nu e încă un repository
- **`LICENSE`** — lipsește. Trebuie ales tipul (MIT e cel obișnuit; `package.json`
  declară deja `"license": "MIT"`, deci fișierul doar confirmă ce e deja scris)
- **Versiunea 1.0.0** — acum e `0.1.0` în **trei** locuri care trebuie ținute
  sincronizate: `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`
- **README pentru străini** — cel actual e scris pentru proprietar („dacă muți
  proiectul pe alt calculator…"). Un repo public are nevoie de: ce face aplicația,
  o captură de ecran, cum se instalează pentru cineva care doar vrea s-o folosească,
  și abia apoi cum se construiește din surse
- **Verificat că `.gitignore` acoperă tot** — rădăcina ignoră `node_modules`,
  `/build`, `/.svelte-kit`; `src-tauri/.gitignore` trebuie să ignore `target/`
- **Installer-ul ca Release pe GitHub**, nu în repo (2 MB binar în istoric e inutil)

### 3. Build final și instalare

După design: `npm run tauri build`, reinstalare, verificare rapidă.

## De verificat manual (rămas din toate sesiunile)

Interfața n-a fost testată prin click în nicio sesiune — nu am acces vizual.

- **Rapoarte (F6):** baza n-are producție notată, deci graficele n-au fost văzute
  randate. *Se poate genera producție de probă la cerere.*
- **Notificări (F8):** butoanele „Amână" / „Nimic produs" n-au fost apăsate
- **F5:** Setări → Avertizări → oră peste două minute → așteaptă notificarea
- **F3:** notarea producției de la tastatură (cod, Enter, cantitate, Enter)
- **F4:** un task recurent bifat generează imediat următoarea apariție
- **F1:** căutarea fără diacritice, butonul „Reascuțită"

## Comenzi

```bash
npm run tauri dev     # dezvoltare
npm test              # 158 de teste
npm run check         # tipuri TypeScript și Svelte
npm run tauri build   # installer NSIS
```

## F7 si versiunea 1.0.0 — incheiate

Tema „Luthar's Inventory" aplicata, logo-ul de brand pus ca iconita, proiectul
pregatit pentru publicare.

### Tema

Pergament cald pe deschis, navy adanc pe inchis, accent auriu in ambele. Titluri cu
serifa (Georgia), corp sans, date monospatiate. Bara de sus cu cautare globala
(tasta / de oriunde), bara laterala cu marca, patratele de stare si insigne cu
numarul de alerte si task-uri scadente. Panoul de alerte e inversat pe inchis in
tema deschisa — singurul element caruia i se permite sa strige.

**Auriul a trebuit despartit in doua valori.** Tonul luminos din design e potrivit
ca FUNDAL de buton, dar ca TEXT pe crem da 2,92:1 — sub prag. Acum `--c-accent` e
tonul de text (5,33:1) si `--c-accent-fill` cel de fundal. Pe tema inchisa sunt
aceeasi nuanta, fiindca acolo raportul se inverseaza.

**S-a renuntat la chipul de utilizator** din bara de sus: aplicatia n-are conturi,
iar un avatar ar promite o functie inexistenta. In locul lui, comutatorul de tema.

Toate cele 24 de perechi text/fundal au fost verificate calculat, in ambele teme.

### Iconita

Logo-ul brandului generat in toate dimensiunile. Sursa era 242x259 px si nepatrata —
centrata pe panza patrata cu 6% aer, ridicata la 1024 intr-un singur pas de
interpolare. **Daca apare originalul vectorial, merita regenerat de acolo.**

Iconitele Android/iOS produse de `tauri icon` sunt excluse din repo: aplicatia e
doar pentru Windows si `tauri.conf.json` nu le refera.

### Pregatirea pentru publicare

- `LICENSE` (MIT). **Titularul e „Luthar M." — de inlocuit daca numele legal difera.**
- Versiunea **1.0.0** in cele trei fisiere care trebuie tinute sincronizate
- `README.md` rescris pentru un cititor din afara
- `.gitattributes` pentru sfarsituri de linie normalizate
- Repository initializat pe ramura `main`, patru commit-uri

### Doua greseli facute si reparate pe parcurs

**BOM in fisierele de configurare.** `Set-Content -Encoding utf8` din PowerShell 5.1
scrie UTF-8 CU BOM, iar parserele JSON il resping: `package.json` si
`tauri.conf.json` au devenit necitibile, oprind si verificarea de tipuri, si
compilarea Rust. Reparat scriind prin `UTF8Encoding` fara BOM.

**Apostroful ASCII a rupt installer-ul.** NSIS trateaza `'` drept caracter de
citare, deci numele se spargea in argumente:
`macro requires 4 parameter(s), passed 7`. Rezolvat cu apostroful tipografic,
care e oricum caracterul corect.

### Numele si datele

Aplicatia se numeste acum **Luthar's Inventory** peste tot.

**Identificatorul `ro.atelier.inventar` a ramas neschimbat, intentionat.** De el
depinde locul bazei de date; schimbandu-l, datele ar fi ramas orfane intr-un folder
vechi. Verificat dupa instalare: baza si copiile de siguranta au supravietuit.

### Verificat

- `npm run check`: 179 fisiere, 0 erori, 0 avertismente
- `npm test`: 158 de teste, toate trecute
- `cargo check`: curat
- Installer **2,11 MB**, instalat pe curat, aplicatia porneste (32 MB), datele intacte

### Ramas de facut

- **Dezinstalarea vechii versiuni „Inventar Atelier"** — a ramas separat, fiind alt
  nume de produs. Datele nu sunt afectate.
- **Installer romano-englez amestecat**: mesajele proprii ale Tauri n-au traducere
  romana. Se rezolva cu `bundle > windows > nsis > custom_language_files`.
- **Captura de ecran in README** — un repo public are nevoie de una.
- **Structura meniului** difera de mockup. Decizie amanata, nu uitata.
---

# Dupa 1.0 — directia pentru 1.1

*Notat la lansarea 1.0. Aplicatia intra intr-o perioada de folosire si calibrare
inainte de a incepe lucrul la 1.1.*

## Ce s-a cerut

**Versiune de telefon**, cu drepturi diferite fata de desktop:

- inventarul **doar de citit** — se vede tot, nu se modifica nimic
- **task-urile se pot modifica**: adaugare si stergere

In paralel, utilizatorul monteaza un calculator care va gazdui site-ul de
prezentare al brandului si aplicatia de inventar.

## Consecinta pe care merita s-o stie inainte de a configura gazda

**Asta nu e o adaugare peste 1.0, e o schimbare de arhitectura.** Versiunea
1.0 a fost proiectata deliberat ca aplicatie locala: SQLite pe disc, zero
infrastructura, fara retea, fara conturi. A fost alegerea corecta pentru un om si
un calculator, si de aceea aplicatia e rapida si nu se strica niciodata.

Un telefon care vede acelasi inventar cere ca datele sa stea undeva accesibil
amandurora. Adica:

1. **Baza se muta pe gazda**, iar aplicatia de desktop devine si ea un client.
   Alternativa — sincronizare intre doua baze — e mult mai grea decat pare
   (conflicte, ordine, ceasuri diferite) si nu merita pentru un singur utilizator.
2. **Apare un strat de acces**: un serviciu mic care sta intre baza si clienti.
3. **Apare autentificarea**, fie si minima. Din clipa in care ceva e accesibil din
   afara atelierului, „oricine stie adresa poate sterge task-uri" nu mai e acceptabil.
4. **Motorul de alerte se muta pe gazda** — altfel notificarile ar depinde de un
   calculator din atelier care poate fi oprit.

**Ce NU se schimba:** modelul de date. Cele 13 tabele, regulile de alertare,
contoarele, recurenta — toate raman. Se schimba doar cine tine baza si cum se
ajunge la ea. Asta inseamna ca cele 158 de teste raman valabile.

## O recomandare pentru partea de telefon

**Aplicatie web (PWA), nu aplicatie nativa.** Se deschide in browserul telefonului,
se poate pune pe ecranul principal ca o iconita si arata ca o aplicatie obisnuita.
Motivele:

- **fara magazine de aplicatii** — fara cont de dezvoltator, fara taxe anuale, fara
  asteptat aprobari la fiecare corectura
- **acelasi cod** de interfata ca desktopul: aceleasi tokens, aceleasi componente,
  aceeasi tema
- merge si pe Android, si pe iPhone

Compromisul real: notificarile pe iPhone sunt limitate pentru aplicatiile web.
Daca notificarile pe telefon devin importante, se revine la discutie.

## De observat in perioada de calibrare

Lucrurile astea se vad doar folosind aplicatia, si vor face 1.1 mai bun:

- **Ora promptului de productie** — 15:00 e potrivita, sau notezi de fapt la alta ora?
- **Pragul de uzura de 80%** — te avertizeaza prea devreme sau prea tarziu?
- **Ce cauti cel mai des pe telefon**, cand esti in atelier si nu la calculator.
  Asta decide ce se pune primul pe ecranul mic.
- **Cate alerte primesti pe zi.** Daca sunt prea multe, se ignora si toata faza 5
  devine inutila. Pragurile sunt reglabile din Setari.
- **Ce campuri de scula ramân mereu goale** — pot fi scoase din formular.

## Ramas neterminat din 1.0

- Installer romano-englez amestecat (`custom_language_files`)
- Captura de ecran in README
- Structura meniului fata de mockup
- Originalul vectorial al logo-ului, pentru iconite mai curate la dimensiuni mari

---

# Planul pentru 1.1.0

*Scris pe 20 august 2026, după trei săptămâni de folosire reală. Prioritățile nu vin
dintr-o listă de dorințe, ci din ce arată baza de date: 24 de tipuri, 270 de bucăți
fizice, 20 de articole cu linkuri înghesuite în „Observații", zero planuri de
mentenanță, zero locații completate.*

## 0. Bug 002 — motorul de alerte se oprește tăcut ✅ GATA

**Intră primul, înaintea oricărei funcții noi.** Vezi fișa completă în `BUGS.md`.

Simptomul raportat — „am completat uleiul, dar alerta a rămas" — nu e o problemă a
regulii de stoc. Regula, rulată separat pe datele reale, întoarce corect zero
articole sub prag. Problema e că motorul nu mai rulează: aplicația era pornită de 22
de ore, iar ultima lui acțiune fusese cu cinci ore înainte.

Trei lucruri, în ordine:

1. **Jurnal pe disc pentru procesul de fundal**, plus un rând în Setări: „ultima
   verificare: acum X minute". Fără asta, următoarea oprire va fi la fel de invizibilă.
   *Se face primul — altfel reparăm pe întuneric.*
2. **Bucla nu trebuie să poată muri.** Fiecare ciclu izolat, cu prinderea panicilor,
   ca o eroare să sară o rulare, nu să oprească tot.
3. **Reevaluare imediată după o schimbare relevantă** — completare de stoc, bifare de
   task, marcare ca reascuțit. N-are sens să aștepți 15 minute ca aplicația să afle
   ce tocmai ai făcut sub ochii ei. Asta rezolvă și nemulțumirea de fond, dincolo de bug.

## 1. Linkuri către produs

**Dovada:** 20 din 24 de articole au un URL în „Observații", în medie 453 de
caractere. Din cele 708 ale celui mai lung, **618 sunt balast de urmărire** — partea
utilă e `aliexpress.com/item/1005003309212187.html`.

- coloană nouă `link` pe `item_types`
- la salvare, URL-ul se curăță de parametrii de urmărire
- afișat scurt și clicabil, se deschide în browser
- **migrarea mută automat linkurile existente** din `notes` în câmpul nou; nu
  reintroduci nimic

## 2. Mai multe scule pentru o piesă

**Cerut direct:** unele piese se prelucrează cu mai multe scule, deci toate ar trebui
să-și miște contorul când notezi producția.

- tabelă nouă `part_tools`: rețeta piesei — ce **tipuri** de sculă îi trebuie
- formularul de producție arată un rând pentru fiecare sculă din rețetă; alegi bucata
  fizică folosită
- se creează câte un rând de utilizare pentru fiecare, nu unul singur

**Nu e nevoie de o tabelă pentru partea de producție:** `usage_log` leagă deja mai
multe rânduri de aceeași înregistrare prin `source_id`. Ștergerea și corecția
cantității funcționează deja pentru N scule — filtrează după înregistrare, nu după sculă.

## 3. Poze pentru articole și piese ✅ GATA (articole din inventar)

- fișierele se copiază în `%APPDATA%/ro.atelier.inventar/imagini/`, cu nume generat;
  în baza de date se ține doar numele
- **se redimensionează la import** (max ~1200 px). O poză de telefon are 4 MB; 200 de
  poze nereduse ar însemna aproape un gigabyte
- coloană `image` pe `item_types` și pe `parts`

**Decis: copia de siguranță devine o arhivă.** Backup-ul de acum folosește
`VACUUM INTO`, care salvează **doar baza de date** — pozele, fiind fișiere separate,
ar rămâne pe dinafară. O copie care acoperă jumătate din date e mai periculoasă decât
lipsa ei, fiindcă îți dă încredere nejustificată.

Deci: baza se exportă în continuare cu `VACUUM INTO` (instantaneu consistent), apoi
ea împreună cu folderul de imagini intră într-o singură arhivă `.zip` datată.
Rotația rămâne la 14 copii. Restaurarea redevine o singură operație.

*Consecință de urmărit:* copiile cresc odată cu numărul de poze. Dacă ajung
supărător de mari, se poate trece la „arhivă completă săptămânal, doar baza zilnic"
— dar nu complicăm până nu e cazul.

## 4. Finisaje alese

- **modulul de producție se poate opri din Setări** — ai o singură înregistrare și
  deja o alertă „4 zile nenotate". Dacă nu-l folosești, să nu devină zgomot.
- **installer complet în română** (fișier de limbă propriu pentru mesajele Tauri)
- **captură de ecran în README**

## Ce am observat și NU intră, dacă nu ceri

- **Locația: 0 din 270 de bucăți.** Bănuiesc că motivul e că locația stă pe *bucată*,
  iar tu ai 59 de freze identice în același sertar — ar însemna 59 de completări
  pentru o informație. Ar avea mai mult sens pe *tip*.
- **Ecran de mentenanță.** `maintenance_plans` n-are interfață, deci regula de alertă
  calendaristică din motor nu se poate declanșa niciodată. Explică cele trei task-uri
  aproape identice despre axa a 4-a de la AMAN.
- **Fișa unei scule cu 59 de bucăți** afișează toate cele 59 de rânduri deodată.
- **Pornirea automată e oprită**, deci motorul rulează doar cât ții fereastra deschisă.

## Numărul versiunii — decis

**Această actualizare devine 1.1.0**, fiindcă adaugă funcții, nu doar repară.
**Versiunea de telefon devine 2.0.0**: schimbă arhitectura din aplicație locală în
client-server, ceea ce e o schimbare majoră în orice accepțiune.

Regula, pe scurt, ca să nu mai fie nevoie de discuție data viitoare:

| Se schimbă | Exemplu din proiectul ăsta | Versiune |
|---|---|---|
| Doar reparații | bug 001, tranzacțiile | 1.0.0 → 1.0.1 |
| Funcții noi, compatibile | linkuri, poze, mai multe scule | 1.0.1 → **1.1.0** |
| Schimbare de fond | baza mutată pe server, clienți multipli | 1.1.0 → **2.0.0** |


---

## Stadiul lui 1.1.0, la 20 august

**Gata și instalat:**

- **Bug 002** — bucla ancorată pe ceasul de perete, jurnal pe disc, stare vizibilă
  în Setări, reevaluare imediată după o schimbare. Cauza reală: `tokio::time::sleep`
  numără doar timpul cât calculatorul e treaz, iar mașina intrase în somn de șase ori.
- **Poze pentru articolele din inventar** — rotite după EXIF, salvate în două mărimi,
  miniatură în listă și poză mare în fișă.
- **Backup ca arhivă** — `.zip` cu baza și pozele, cum s-a decis.

**Rămas din plan:**

| Ce | De ce contează |
|---|---|
| **Câmp de link + curățarea URL-urilor** | 20 din 24 de articole au un link înghesuit în „Observații", în medie 453 de caractere, din care ~87% e balast de urmărire |

| **Poze și pentru piesele produse** | acum sunt doar la inventar |
| **Modulul de producție, oprit din Setări** | ales, încă nefăcut |
| **Installer complet în română** | mesajele proprii ale Tauri rămân în engleză |
| **Captură de ecran în README** | repo public fără nicio imagine |

**Observate și amânate, nu uitate:** locația pe tip în loc de bucată (0 din 284
completate), ecranul de mentenanță (`maintenance_plans` n-are interfață, deci regula
calendaristică din motor nu se poate declanșa), lista de bucăți care afișează toate
cele 59 de rânduri deodată.

---

## Mai multe scule pentru o piesă — livrat pe 20 august

**Problema.** O înregistrare de producție putea pomeni o singură sculă, deci doar
aceea își mișca contorul de uzură. Un gât de vioară se degroșează cu o freză și se
finisează cu alta — a doua se consuma nevăzută, iar alerta ei nu apărea niciodată.

**Rețeta stă pe tipul de sculă, nu pe bucata fizică.** O bucată se uzează, se
reascute, se casează și e înlocuită. Dacă rețeta ar arăta spre bucata #3, la
casarea ei ar rămâne să arate spre o sculă moartă și ar trebui rescrisă la fiecare
schimbare. Tipul nu se schimbă: piesa se prelucrează în continuare cu „Flat 4Dx42L",
indiferent care exemplar e montat azi. Bucata concretă se alege la notare, iar
formularul o propune singur.

**Care bucată se propune.** Întâi cea aflată `in_uz` — aia e montată acum — apoi
`nou`, apoi restul. Casatele și cele în reparație nu intră în discuție.

**Fiecare sculă primește cantitatea întreagă.** 40 de piese făcute cu două freze
înseamnă 40 pentru fiecare freză, nu 20. Împărțirea ar subestima uzura amândurora.

**Ce se schimbă în baza de date:** tabelul `part_tools(part_id, item_type_id, ordine)`,
migrarea 003. `ON DELETE CASCADE` în ambele direcții: ștergi piesa, dispare rețeta;
ștergi scula din inventar, iese și din rețete — verificat prin test.

`production_log.tool_unit_id` rămâne, completat cu prima sculă, ca înregistrările
vechi și cele noi să arate la fel dacă cineva se uită direct în baza de date.
Afișarea și corecțiile citesc însă din `usage_log`, unde stau toate sculele — de
aceea înregistrările făcute înainte de 1.1.0 se văd în continuare corect.

**Ce a rămas neverificat prin cod:** o piesă fără rețetă păstrează sculele alese la
rândul precedent, ca înainte. Într-o serie e util; dacă se dovedește derutant, se
poate schimba să golească selecția.


---
---

# Versiunea 1.3.0 — planul (scris ca 1.2.0, amânat)

*Scris pe 4 octombrie 2026, după șase săptămâni de folosire reală a lui 1.1.0.*

> **Amânat în aceeași zi.** Planul de mai jos rămâne valabil cuvânt cu cuvânt, dar
> a fost depășit de o cerință mai apăsătoare: catalogul programelor verificate de
> CNC, care devine 1.2.0 (vezi secțiunea următoare). Măsurătorile din capitolul ăsta
> rămân însă de referință, iar **F1 — alerta de stoc utilizabil** se mută în
> catalog, la faza P3, unde devine mai folositoare: acolo poate spune nu doar „n-ai
> coleți", ci „nu poți rula programul ăsta".
>
> Bugul 003 nu ține de niciunul din cele două planuri și se repară independent.

## Ce au arătat măsurătorile

Planul ăsta nu vine din idei, ci din baza de date de pe calculatorul din atelier,
din jurnalul aplicației și din cele 14 arhive de siguranță.

**Inventarul a prins viață.** 36 tipuri active, 591 bucăți, 29 cu poză (76%).
Portsculele sunt fotografiate integral — 15 din 15. Tot ce s-a introdus a fost în
august; de atunci aplicația e consultată, nu completată.

**Motorul e sănătos.** 159 de reluări după somnul calculatorului, una după 23 de
ore, și de fiecare dată a revenit singur. Reparația bugului 002 se confirmă în
folosire reală, nu doar în teste.

**Contorul de uzură n-a pornit niciodată.** Durata de viață e definită la 18 din 18
tipuri de sculă, limita la 411 din 417 bucăți — pregătirea e completă. Dar
`usage_log` are zero rânduri, deci nicio bucată n-are contor diferit de zero, deci
regula de uzură n-a avut ce să evalueze în șase săptămâni.

**Uzura se întâmplă totuși, și se vede în stări.** 28 de bucăți sunt marcate
„uzat", de mână. Iar ele nu sunt freze, cum presupuneam — sunt **coleți**:

| Tip | noi | în uz | uzate | din |
|---|---|---|---|---|
| ER20 8-7mm | 9 | 1 | 7 | 17 |
| ER20 6-5mm | 13 | 4 | 5 | 22 |
| ER20 4-3mm | 12 | 0 | 4 | 16 |
| FlatAsc 6Dx70L | 6 | 0 | 4 | 10 |
| FlatASCL 4Dx50L | 7 | 0 | 3 | 10 |
| **ER20 3-2mm** | **0** | **0** | **1** | **1** |

Coleții stau în „Portscule și coleți", categorie cu `meter_kind` nedefinit. Regula
de uzură cere contor mai mare sau egal cu limita, deci pentru coleți **nu poate**
să se declanșeze, oricât s-ar uza. Nu e o setare greșită, e o lipsă de structură.

Rezultatul concret: **nu mai există niciun colet ER20 3-2mm funcțional, iar
aplicația n-a spus nimic.**

**Aplicația a murit de două ori.** Vezi bugul 003 din `docs/BUGS.md`.

**Restul, pe scurt:**

| Măsurătoare | Ce înseamnă |
|---|---|
| Producție: 4 înregistrări, ultima 25 august, 19 prompturi ignorate | modulul e în pauză |
| `part_tools` = 0 | rețetele livrate în august n-au fost folosite |
| `autostart` = 0 | motorul rulează doar cât e aplicația deschisă |
| 3 alerte critice, 2 nevăzute din 2 septembrie | oboseală de alerte |
| Locație: 0 din 591 bucăți | al doilea măsurat identic |
| 20 tipuri cu link în „Observații", media 544 caractere | același link AliExpress la 4 tipuri de colet |
| Liste de până la 88 de bucăți, un meniu derulant pe rând | marcarea ca „uzat" costă prea mult |

Ultimele două se leagă între ele și de restul: dacă marcarea unei bucăți ca uzată e
obositoare, n-o faci, și atunci nici alerta care se bazează pe starea bucăților nu
are de unde să pornească.

## Deciziile luate înainte de a scrie planul

| Întrebare | Decizie |
|---|---|
| Modulul de producție | **În pauză.** Rămâne cum e: nu-l dezvoltăm, nu-l ascundem. |
| Pragul alertei de stoc | **Pe tip, pus de mână**, cu o valoare implicită ca să nu completezi 36 de câmpuri. |
| Contorul de piese prelucrate | **Rămâne, dar nu-l mai dezvoltăm.** Ne bazăm pe stări. |

Numerotare: funcții noi, deci **1.2.0**. Versiunea de telefon rămâne 2.0.0.

---

## F1. Alertă de stoc utilizabil

**Problema.** Aplicația știe că 7 din 17 coleți ER20 8-7mm sunt uzați. Nu face
nimic cu informația asta. Regula de stoc existentă se uită doar la categoriile
`bulk`, unde cantitatea e un număr întreținut de mișcările de stoc.

**Ideea.** Pentru articolele urmărite pe bucăți, „stocul" nu e un număr pe care îl
scrii — e **câte bucăți bune ai**, adică cele cu starea `nou` sau `în uz`. Asta se
poate număra, și se schimbă singură de fiecare dată când marchezi ceva ca uzat.

**Ce nu cere.** Nicio migrare. Coloana `min_qty` există deja pe `item_types` și e
nefolosită la articolele individuale — îi dăm al doilea sens: *minimul de bucăți
utilizabile*. Iar felul alertei rămâne `stoc`, cel care există deja, pentru că un
tip e sau `bulk`, sau individual, deci nu se pot ciocni pe același `source_id`.
Închiderea automată a alertei când stocul revine merge deja, prin
`rezolva_disparutele`.

**Regula nouă în motor** numără bucățile cu starea `nou` sau `in_uz` pentru fiecare
tip urmărit individual și o compară cu pragul tipului, iar unde pragul lipsește
folosește valoarea implicită din setări.

Gravitatea: **critic** la zero bucăți bune, **avertisment** mai sus de zero.

**Pragul implicit propus: 0** — adică „te anunț când nu mai ai niciuna".

Motivul e măsurat: există mai multe tipuri de colet cu o singură bucată (ER20 1mm,
2-1mm, 5-4mm, 7-6mm, 9-8mm). Un prag implicit de 2 ar țipa imediat la toate,
degeaba. Cu 0, singura alertă care apare acum e ER20 3-2mm — exact problema reală,
zero zgomot. Pragurile mai mari se pun unde chiar contează: la frezele de 0,9 mm,
unde sunt 88 de bucăți și vrei să știi din vreme.

**În interfață:**

- câmpul de prag apare și la articolele individuale, nu doar la consumabile,
  formulat ca „Prag minim de bucăți utilizabile"
- fișa articolului arată „utilizabile: 9 din 17" lângă prag
- pragul implicit e o setare, ca să poată fi ridicat global dacă 0 se dovedește
  prea târziu

**Verificare.** Pui pragul 10 la ER20 8-7mm, care are exact 10 utilizabile → alertă
în cel mult un ciclu. Marchezi una ca nouă → alerta se închide singură. ER20 3-2mm
dă alertă critică fără să-i pui nimic.

---

## F2. Marcare în grup și liste care se pot citi

**Problema.** Fișa unei freze de 0,9 mm are 88 de rânduri, fiecare cu propriul
meniu derulant. Ca să marchezi cinci bucăți ca uzate faci cinci drumuri prin listă.
F1 depinde de marcarea asta, deci dacă rămâne costisitoare, F1 rămâne teoretic.

**Ce facem:**

- lista se grupează pe stări, cu numărul pe fiecare grup: „Noi (55)", „În uz (4)",
  „Uzate (0)". Grupurile pline se pot strânge.
- bifă pe fiecare rând, plus „selectează tot grupul"
- o bară de acțiune: *5 bucăți selectate → schimbă starea în [uzat]*

**Atenție tehnică.** Schimbarea în grup se face cu o singură instrucțiune de
actualizare pe mai multe id-uri, împărțită în tranșe ca la `addUnits` — SQLite are
o limită de parametri pe instrucțiune, iar 88 de bucăți trec ușor de ea dacă lista
crește.

**Verificare.** Selectezi 7 bucăți din 88 și le treci în „uzat" dintr-o mișcare;
contoarele din capul grupurilor se schimbă odată; alerta din F1 se reevaluează
imediat, nu la următorul ciclu.

---

## F3. Bugul 003 — panica din `tao`

**Dovada.** Două opriri în șase săptămâni, ambele fatale:

    2026-09-10 02:30:20  [PANICA]  cannot move state from Destroyed  (tao runner.rs:371)
    2026-09-14 15:22:55  [PANICA]  cannot move state from Destroyed

Că procesul a murit se vede din contorul de cicluri, care repornește de la 1, și
din repornirea de la 02:34:18, respectiv 15:24:23. A doua a venit 22 de minute după
promptul de la 15:00.

**Ipoteza.** Chiar tiparul care ne dă memoria mică: distrugem fereastra la
închidere și împiedicăm ieșirea aplicației. Când un eveniment ajunge la bucla de
evenimente *după* ce ultima fereastră a dispărut, `tao` încearcă o tranziție din
starea `Destroyed` și se oprește brusc.

**Nu dau un remediu neverificat.** Ordinea investigației:

1. versiunile de `tauri` și `tao`, și dacă una mai nouă rezolvă exact mesajul ăsta
2. încercare de reproducere: fereastra distrusă, apoi eveniment din tray, clic pe
   notificare, trezire din somn, schimbare de ecran
3. variante de reparație, în ordinea preferinței:
   1. urcat `tauri` și `tao`
   2. ieșirea împiedicată selectiv — ținem minte dacă noi am distrus fereastra
      intenționat, în loc să blocăm orice cerere de ieșire
   3. o fereastră ascunsă păstrată în viață, ca bucla să nu ajungă în starea
      `Destroyed` — doar dacă măsurăm cât costă în memorie, fiindcă asta era toată
      miza

**Verificare, cinstit.** O panică apărută de două ori în șase săptămâni nu se
confirmă reparată printr-un test. Rămâne instrumentarea din jurnal și urmărirea pe
săptămâni. Spun clar ce am reparat și ce doar presupun.

---

## F4. Autostart și avertismentul care lipsește

**Dovada.** `autostart` = 0. Aplicația nu pornește cu Windows, deci motorul rulează
doar cât ții fereastra sau tray-ul deschise. Peste asta se adaugă cele 159 de
perioade de somn. Două alerte critice au statutul `noua` din 2 septembrie — nici
măcar deschise.

O aplicație care „te caută ea pe tine" nu poate funcționa dacă nu rulează.

**Ce facem:**

- un avertisment vizibil cât timp autostart e oprit, pe panou și în Setări, cu
  pornire dintr-un singur clic
- textul spune consecința, nu setarea: *„Alertele nu te vor găsi — aplicația nu
  pornește odată cu Windows."*

**Verificare.** Repornești calculatorul; aplicația apare în tray; jurnalul arată
„pornita" fără ca tu să fi deschis nimic.

---

## F5. Câmp de link, cu curățarea parametrilor

**Dovada.** 20 de tipuri au un link înghesuit în „Observații", media 544 de
caractere, maximul 708. Același link AliExpress apare la cel puțin patru tipuri de
colet. Din 708 de caractere, în jur de 87% sunt parametri de urmărire.

Se leagă direct de F1: când alerta spune că n-au mai rămas coleți, linkul e exact
ce îți trebuie în clipa aceea.

**Ce facem:**

- coloană nouă `url` pe `item_types`, migrarea 004
- migrarea mută primul link din „Observații" în câmpul nou și lasă restul textului
  neatins — nu se pierde nicio notă
- la mutare se taie parametrii de urmărire (`spm`, `utm_*`, `aff_*`, `algo_*`,
  `pdp_*` și rudele lor)
- în fișă apare ca link care se deschide în browserul tău; plugin-ul `opener` e
  deja în dependențe și în permisiuni

**Verificare.** După migrare, cele 20 de linkuri sunt în câmpul nou, scurtate;
„Observații" păstrează textul care nu era link; un link lipit cu parametri se
curăță la salvare.

---

## F6. Locația pe tip, nu pe bucată

**Dovada.** 0 din 591 de bucăți au locație. Măsurat în august, măsurat din nou
acum: același zero. Nu e lene — e un câmp pus la nivelul greșit. Nimeni nu
completează 591 de câmpuri; 36 e o treabă de o seară.

**Ce facem:** locație pe `item_types`, în aceeași migrare 004, devenită locul
principal — „unde stă genul ăsta de sculă". Câmpul de pe bucată rămâne, dar ca
excepție, vizibil în editorul bucății pentru cazul în care o anumită bucată stă
altundeva.

**Verificare.** Completezi locația la 5 tipuri; apare în listă și în fișă; cele 591
de câmpuri de pe bucăți rămân goale și nu deranjează pe nimeni.

---

## Ordinea și de ce

1. **F1** — problema reală, măsurată, și nu cere migrare
2. **F2** — fără ea, F1 rămâne pe hârtie
3. **F3** — singura cădere a aplicației; investigație, nu promisiune
4. **F4** — ieftină, și fără ea alertele ajung târziu sau niciodată
5. **F5** — cel mai vechi element din listă, legat de F1
6. **F6** — mic, dar al doilea zero măsurat identic

F1 și F2 merg împreună într-o singură sesiune. Restul, câte una.

## Ce lăsăm deoparte, și de ce

| Lucru | Motiv |
|---|---|
| Regândirea producției | hotărât: în pauză, lăsat cum e |
| Dezvoltarea contorului de piese | hotărât: rămâne, nu-l mai dezvoltăm |
| Rețetele de scule (`part_tools`) | nefolosite doar pentru că producția e în pauză; codul rămâne gata |
| Ecran pentru planuri de mentenanță | `maintenance_plans` are 0 rânduri și n-are interfață, deci regula calendaristică din motor nu se poate declanșa. Deocamdată e folosit un task („MENTENANȚĂ TOTALĂ", scadent 1 februarie 2027) pe post de plan. Merită discutat separat. |
| Instrumente de măsură | categoria există, 0 tipuri |
| Poze la piesele produse | are sens după ce producția repornește |
| Installer complet în română | cosmetic |
| Captură de ecran în README | cosmetic |
| Versiunea de telefon | 2.0.0, după ce stă calculatorul-gazdă |


---
---

# Versiunea 1.2.0 — catalogul programelor verificate

*Scris pe 4 octombrie 2026, după măsurarea celor 859 de fișiere de pe disc.*

## Problema, în cuvintele tale

> „Să contorizez programele verificate și care au undă verde să fie puse pe CNC,
> deoarece fiind multe programe este greu să le caut și să le găsesc în multitudinea
> de foldere și proiecte. Doar programele și proiectele ce au fost deja verificate și
> corectate, deci practic cele care sunt final."

## Ce s-a măsurat

**859 de fișiere G-code, 362 MB, 122 de foldere.** După amprentă SHA-256, doar **734
sunt distincte** — 125 sunt copii identice bit cu bit.

Marcajele de stare sunt deja acolo, dar scrise de mână, în două limbi și inconsecvent:

| În numele fișierului | | În calea folderului | |
|---|---|---|---|
| `GATA` | 104 | `reciclat` | 179 |
| `TEST` | 80 | `final` | 78 |
| `V2` | 47 | `Coduri Bune` | 66 |
| `FINAL` | 33 | `test` | 65 |
| `V3` | 28 | `BACKUP` | 48 |
| `BUN` | 21 | `vechi` | 18 |

Cel mai limpede argument pentru funcția asta e un singur drum de folder, real:

    D:\Munca\Lucru\PRODUCTIE\gauriCordar\testFinal\masinucid\maOmorrr\
        moarteFinala\thistime\finalTEst\cordarFinalV2\cordarFinalV3

Unsprezece niveluri, în care numele încearcă să țină minte ce e bun. Iar folderul
`Coduri Bune` arată că soluția a fost deja încercată manual, cu 66 de fișiere în el.

**Dar numărul care contează cel mai mult nu e pe disc, e de la tine: din cele 734 de
programe distincte, cel mult 20 sunt concrete și bune.**

Asta schimbă totul. Catalogul nu e o problemă de volum, e o problemă de triere:
2,7% din ce ai pe disc merită undă verde.

## Ce poate citi aplicația fără să scrii nimic

Fișierele sunt post-procesate din Fusion și declară scula în antet:

    (c1pe2GATA)
    (T1 D=2.8 CR=0.75 - ZMIN=-21.5 - bullnose end mill)

**754 din 859 (88%) au antetul ăsta citibil.** Din el ies: numele programului,
numărul sculei, diametrul, raza la colț, adâncimea maximă și felul sculei.

**Descoperirea care dă forma modelului de date: toate cele 754 folosesc exact o
singură sculă.** Un program = o sculă = o operație. O piesă cere deci o *succesiune*
de programe — exact ce se vede în `Coduri Bune\1PE2calus\`, unde stau împreună
`c1pe2GATA.cnc` și `i1pe2GATA.cnc`.

Mai mult, se pot calcula din cod: întinderea pe X și Y (deci dimensiunea
semifabricatului), adâncimea cea mai mare, turația, numele operațiilor.

**Două dialecte, deci două mașini.** Fișierele `.cnc` încep cu `G990 M48 G96 G805`,
cele `.nc` cu `(POST V1.4)` și `G21`. Numerotarea sculelor diferă: `T1` la unele,
`T19` la altele. Mașina se poate deduce din dialect.

**53 din cele 150 de fișiere `.tap` nu sunt text**, ci octeți binari. Ori sunt alt
format, ori s-au corupt. Se păstrează, dar fără citire automată — iar aplicația spune
limpede că n-a putut citi, în loc să tacă.

**Programele cer scule care nu sunt în inventar.** Codul vrea bullnose de 2,8, 2, 4
și 14 mm; inventarul are doar `Bullnose D10` și `Bullnose D12`. Frezele de 0,9 mm sunt
trecute ca „Flat", deși codul le declară „bullnose". Deci potrivirea automată **va**
greși, și de aceea nu se face automat: se *propune*, o confirmi o dată, iar aplicația
o ține minte pentru totdeauna.

## Deciziile luate

| Întrebare | Decizie | Consecința |
|---|---|---|
| Copie sau cale? | **Copie în magazia aplicației** | Codul verificat rămâne înghețat. Repostezi din Fusion peste original → unda verde rămâne pe ce ai verificat, iar aplicația te anunță că sursa s-a schimbat. La 20 de programe × ~150 KB sunt vreo 3 MB, deci arhiva de siguranță crește de la 4,4 la vreo 7,5 MB. Neglijabil. |
| Cum intră în catalog? | **Import pe folder** | Citește recursiv, arată un tabel, bifezi. |
| Ce e un proiect? | **Piesa produsă** | Se leagă de tabelul `parts`, și prin el de producție și de scule. |

### O abatere de la preselecție, și de ce

Aleseseși „import pe folder, **cu preselecție**" — să bifeze singur ce pare final.
Nu fac asta, și vreau să știi motivul.

Euristicile evidente (`Coduri Bune` plus `GATA` în nume) ar bifa în jur de **150 de
fișiere**. Tu spui că bune sunt cel mult **20**. Adică preselecția ar greși de șapte
ori mai des decât ar nimeri, iar un tabel cu 150 de bife deja puse te împinge să dai
„Salvează" și să umpli catalogul exact cu gunoiul de care vrei să scapi. Ar lucra
împotriva scopului.

Ce fac în schimb: aceleași semne devin **filtre și evidențieri**, nu bife.
„Arată-mi doar din *Coduri Bune*", „doar cele cu GATA în nume", „ascunde
duplicatele", sortare pe dată sau pe sculă. Te ajută să *găsești* cele 20, dar
alegerea rămâne a ta, iar catalogul pornește curat.

Dacă după ce-l folosești vrei totuși bifare automată, e o linie de cod.

---

## Corectie la masuratori — 4 octombrie, seara

Cifrele din capitolul de mai sus au fost luate cu o expresie regulata scrisa
repede, in PowerShell. Parserul adevarat, rulat pe aceleasi foldere, da altceva —
si e important sa stea scris, fiindcă schimba cat de mult ai de completat de mana:

| | Masurat dimineata | Parserul real |
|---|---|---|
| Fisiere gasite | 859 | **880** (mai adanc: 12 niveluri, nu 6) |
| Cu antet citibil | 754 (88%) | **873 (99,2%)** |
| Fisiere binare | ~53 | **6** |
| Text fara antet | — | **1** |
| Semnaturi distincte | 48 (nenormalizate) | **50** (normalizate) |

**Cei 88% erau limitarea mea, nu a fisierelor.** Expresia mea cerea forma exacta
`T<n> D=.. CR=.. - ZMIN=.. - descriere` si pica la orice abatere. Parserul desparte
pe " - " si accepta lipsa lui `CR=` sau `ZMIN=`, deci citeste practic tot.

Consecinta practica: **nu ai de completat aproape nimic de mana.** Din 880 de
fisiere, 7 n-au antet — 6 binare si unul text.

Mai mult: toate cele 873 au si **nume** declarat si **turatie**, iar 722 au si
`ZMIN`. Deci adancimea maxima vine gratis la 82% din programe.

Si o scula pe care masuratoarea de dimineata o ratase complet: **„1.5 tapered
mill", 71 de apariții** — a treia cea mai folosita. Expresia mea n-o prindea.
Conteaza, pentru ca ai in inventar `Tappered (0.25/0.5/0.75/1)*3.175`, deci exista
ce potrivi.

Dialectele, pe toata colectia: **136** `.cnc`, **594** `.nc`, **150** `.tap`. Cele
136 de `.cnc` sunt exact folderul `Coduri Bune` si vecinii lui.

---

## P1. Importul și catalogul

Prima fază trebuie să fie folositoare singură, de la un cap la altul: dai un folder,
alegi programele bune, și de atunci le găsești într-o secundă.

**Baza de date, migrarea 004:**

- `programe` — un rând pe program: numele, fișierul din magazie, numele original,
  calea de unde a venit, amprenta SHA-256, octeții, mașina, dialectul, starea
  (`ciorna` / `verificat` / `scos`), plus ce s-a citit din antet: numărul sculei,
  descrierea, diametrul, raza, adâncimea minimă, turația, operațiile
- `mapare_scule` — semnătura normalizată din G-code („2.8 bullnose end mill") →
  articol de inventar. Potrivirea învățată o dată.
- coloana `inlocuieste_id` pe `programe` — când postezi o versiune nouă, ea arată
  spre cea pe care o înlocuiește. Asta ține lanțul de versiuni fără un tabel separat,
  și e exact ce încercau să spună `cordarFinalV2` și `V3`.

**Parserul de G-code, în Rust.** Citește antetul și extrage:

- numele programului: primul comentariu pe linie proprie
- scula: `(T<n> D=<d> [CR=<r>] - [ZMIN=<z>] - <descriere>)`
- **normalizare** — `D=3.` și `D=3` sunt aceeași sculă; `BALL END MILL` și
  `ball end mill` la fel. Fără pasul ăsta, cele 48 de semnături distincte măsurate
  se umflă degeaba.
- operațiile: comentariile următoare care nu sunt antet de sculă
- turația: primul `S<număr>`
- dialectul, din extensie și din primele instrucțiuni
- **recunoașterea fișierelor binare**: dacă în primul kilooctet apar octeți nuli sau
  prea mulți caractere netipăribile, fișierul se marchează „necitibil" și se
  păstrează așa. Mai bine spune decât să ghicească.

**Magazia.** Fișierul se copiază în directorul aplicației, lângă `imagini`, cu numele
dat de amprentă ca să nu se poată ciocni două programe cu același nume original.
Calea de proveniență se păstrează, ca să știi de unde a venit și ca să poți verifica
mai târziu dacă originalul s-a schimbat.

**Ecranul „Programe".** Implicit arată **doar cele verificate**, pentru că asta e
toată miza. Căutare pe nume, piesă, sculă, mașină. Filtre pe stare.

**Fluxul de import:** alegi folderul → citește recursiv → tabel cu ce a găsit, cu
filtrele descrise mai sus și duplicatele strânse → bifezi → se copiază, se calculează
amprentele, se scriu.

**Fișa unui program:** tot ce s-a citit din cod, calea originală, **deschide folderul**
și **copiază pe stick** — alegi un director și fișierul se duce acolo, cu numele
original, nu cu cel din magazie.

**Verificare.** Imporți folderul `Coduri Bune`: cele 66 de fișiere apar, 134 din 136
`.cnc` cu sculă citită. Bifezi 3, se copiază, le găsești după „calus" în mai puțin de
o secundă. Copiezi unul pe stick și se deschide pe CNC. Un fișier binar `.tap` intră
fără să rupă importul și scrie „n-am putut citi antetul".

---

## P2. Proiecte

**Proiectul e piesa produsă**, cum ai hotărât. `Căluș Vioară 150` ține programele
`c150Calus` și `i150Calus`, în ordinea în care se rulează.

- proiectul se leagă de un rând din `parts`
- **piesa se poate crea din mers**, din formularul proiectului. Altfel ar trebui să
  treci prin Producție → Administrare înainte, iar frecarea asta ar omorî funcția:
  tabelul tău `parts` are acum 3 rânduri (gâturi), dar programele vorbesc despre
  călușe, cordare și velomobil, deci aproape fiecare proiect nou va cere o piesă nouă
- ordinea programelor în proiect se poate schimba
- fișa proiectului arată succesiunea, sculele cerute pe parcurs, și are
  **copiază tot proiectul pe stick**, într-un subdirector numit după proiect

**Verificare.** Faci proiectul „Căluș Vioară 150" dintr-un formular, creezi piesa pe
loc, tragi două programe în el, le pui în ordine, copiezi tot pe stick și găsești
acolo un folder cu două fișiere, cu numele lor originale.

---

## P3. Legătura cu inventarul

Aici se închide cercul, și aici intră F1 din planul amânat.

- **maparea învățată**: semnătura „2.8 bullnose end mill" o potrivești o dată cu un
  articol din inventar, iar de atunci orice program cu aceeași semnătură se leagă
  singur. Aplicația propune după diametru și fel, dar nu decide — pentru că s-a
  măsurat deja că inventarul numește „Flat" o freză pe care codul o declară „bullnose".
- **articolul care lipsește**: dacă nicio potrivire nu există, programul spune
  limpede „scula asta nu e în inventar", cu un buton care o adaugă
- **alerta de stoc utilizabil** (F1 din 1.3.0): numără bucățile `nou` + `în uz` și
  compară cu pragul tipului. Nu cere migrare — coloana `min_qty` există și e
  nefolosită la articolele individuale.
- **„poți rula?"**: fișa proiectului spune dacă ai sculele necesare, în stare bună.
  Nu „n-ai coleți", ci **„nu poți rula Căluș 1pe2: n-ai nicio freză bullnose 2,8
  utilizabilă"**. Asta e diferența dintre o alertă pe care o închizi și una pe care o
  rezolvi.

**Verificare.** Pui pragul 2 la un tip de sculă și marchezi bucățile ca uzate până
sub prag; fișa proiectului care cere scula aceea se face roșie și spune care program
e blocat.

---

## P4. Îngrijirea catalogului

- **amprenta sursei**: un buton care recitește fișierul de la calea originală și
  spune dacă s-a schimbat de când l-ai verificat. Ăsta e motivul pentru care copiem
  în loc să arătăm spre fișier.
- **înlocuirea unui program verificat**: imporți versiunea nouă, ea arată spre cea
  veche prin `inlocuieste_id`, iar cea veche trece în `scos`. Istoria rămâne, dar
  lista implicită arată numai ce e în vigoare.
- **programele în arhiva de siguranță**: la 3 MB intră firesc. Arhiva crește de la
  4,4 la vreo 7,5 MB, iar rotația de 14 zile rămâne cum e.

---

## Ordinea

1. **P1** — importul și catalogul. Folositoare singură: de aici încolo găsești ce cauți.
2. **P2** — proiectele pe piesă.
3. **P3** — legătura cu inventarul și „poți rula?".
4. **P4** — îngrijirea.

Bugul 003 nu ține de niciuna și se repară independent, cât mai repede.

## Ce nu intră

| Lucru | Motiv |
|---|---|
| Bifare automată la import | preselecția ar nimeri 20 din 150; vezi explicația de mai sus |
| Citirea fișierelor binare `.tap` | 53 de fișiere; nu știm încă ce format sunt |
| Estimarea timpului de rulare | se poate calcula din cod, dar e aproximativ și nu l-ai cerut |
| Editarea G-code-ului în aplicație | un catalog nu e un editor; corectura se face în CAM |
| Trimiterea directă la CNC | mașinile iau de pe stick; nu umblăm la ele |
| Restul planului 1.3.0 | rămâne scris, după catalog |


---
---

# Cerut pe 4 octombrie, seara — de pus în plan

Două lucruri cerute după ce P1 a fost instalată și folosită. Notate acum, nu
programate: ordinea și versiunea se hotărăsc la sesiunea următoare.

## Cum arată prima folosire reală

Util pentru amândouă punctele de mai jos: după instalare au intrat în catalog
**cinci programe**, toate verificate, toate pe `Vertex Machinery #1`:

| | Program | Sculă | Turație | Mărime |
|---|---|---|---|---|
| 1 | `1diModelareNEW` | ⌀22 ball end mill | 15000 | 3,2 MB |
| 2 | `2diZgusaturaNEW` | ⌀10 ball end mill | 5000 | 22 KB |
| 3 | `3diFileuNEW` | ⌀1.2 bullnose end mill | 5000 | 23 KB |
| 4 | `4diFuriNEW` | ⌀0.9 bullnose end mill | 15000 | 229 KB |
| 5 | `5diDecupajNEW` | ⌀4 bullnose end mill | 5000 | 32 KB |

**Sunt numerotate 1–5, adică o succesiune de rulare.** O piesă, cinci programe, o
sculă fiecare — exact modelul pe care l-am ales la P1, confirmat de prima folosire.
Și tocmai de asta P2 (proiecte cu ordine) e pasul firesc următor.

Observat în treacăt: `z_min` lipsește la toate cinci. Sunt fișiere `.nc` din postul
Vertex, care nu emite `ZMIN` — se potrivește cu măsurătoarea de dinainte, unde 722
din 873 aveau adâncimea, deci vreo 150 nu. Nu e un defect al parserului.

Și, iarăși, versiunea scrisă în nume: sufixul `NEW` la toate cinci. Exact problema
pe care catalogul o ia pe cont propriu.

---

## A. Categorii și subcategorii pentru programe

**Cerința, în cuvintele tale:** „să adaug pe categorii și subcategorii programele
pentru o sortare mai bună, un exemplu ar fi *Gâturi* și subcategorii ar fi
*Vioară*, *Violoncel*, *Contrabas*."

**Lucrul important: ierarhia asta există deja în datele tale.** Nu trebuie
inventată, trebuie arătată. Catalogul de producție are acum:

| Categorie (`part_categories`) | Piese (`parts`) |
|---|---|
| Gâturi de instrumente. | Gât Vioară, Gât Violoncel, Gât Contrabas |
| Fețe de instrumente | — |
| Spate de instrumente | — |
| Cordare | — |
| Căluse | — |

Adică exact `Gâturi → Vioară / Violoncel / Contrabas`.

Iar **P2 leagă programul de o piesă**, deci un program ar moșteni din start
`Gâturi de instrumente → Gât Vioară`. Cele cinci programe de mai sus ar sta
împreună sub `Gât Vioară`, în ordinea 1–5.

**Deci ce rămâne de făcut, concret:**

1. **Ecranul Programe să arate și să filtreze pe ierarhia asta** — un arbore sau
   niște filtre în cascadă: alegi *Gâturi*, apoi *Gât Vioară*, și vezi doar
   programele lor. Asta lipsește cu adevărat; restul e deja în bază.
2. Cele patru categorii cu zero piese (Fețe, Spate, Cordare, Căluse) se vor umple
   pe măsură ce cataloghezi programele lor. P2 prevede deja **crearea piesei din
   mers**, din formularul proiectului, exact ca să nu te trimită prin altă pagină.

**Întrebarea deschisă, de lămurit înainte de implementare:** ajung două niveluri
de taxonomie, sau vrei trei? Cu două niveluri ierarhia e
`Gâturi → Gât Vioară → cele 5 programe`, și cred că asta acoperă exemplul tău. Dacă
însă ai mai multe variante pentru *același* gât de vioară — alt șablon, altă
mașină, alt semifabricat — ar trebui un nivel în plus, iar atunci `part_categories`
ar primi un părinte propriu (o coloană care arată spre altă categorie), ceea ce ar
folosi și modulului de producție, nu doar programelor.

Nu hotărăsc singur: schimbarea e mică dacă o facem la timp și neplăcută dacă o
facem după ce ai introdus tot.

---

## B. Simularea traseului sculei

**Cerința:** „să simulez programul ales pentru a vedea toolpathing-ul într-o arie,
după ce termin de proiectat modelul 3D al mașinăriei."

E cea mai mare funcție cerută până acum și își merită versiunea proprie. Ce am
aflat deja și contează pentru ea:

**Parserul de acum citește doar capul fișierului** — 64 KB, cât să prindă antetul.
O simulare are nevoie de tot fișierul. Programul tău `1diModelareNEW` are **3,2 MB**,
adică de ordinul a o sută de mii de linii de mișcare. Deci nu se citește la fel:
trebuie o comandă separată care parcurge fișierul întreg și întoarce traseul.

**Dialectul tău nu e G-code de manual.** În fișiere apar `G990`, `M48`, `G96`,
`G805`, `G52 L1`, `G46`, `G47` — coduri ale controlerului, nu ale standardului.
Regula de proiectare: **codurile necunoscute se ignoră, nu se refuză fișierul.** Un
simulator care se oprește la primul cod pe care nu-l știe n-ar porni niciodată pe
programele tale.

Ce trebuie interpretat de fapt pentru traseu: `G0`/`G1` (drepte), `G2`/`G3` (arce),
planul activ (`G17`), unitățile (`G21`, milimetri la tine) și dacă pozițiile sunt
absolute sau relative (`G90`/`G91`).

**Propunere de etapizare**, pentru ca ceva folositor să apară devreme:

1. **Vedere de sus, în 2D.** Traseul desenat ca o polilinie, cu întinderea pe X și
   Y. Ieftină, și răspunde deja la „ce face programul ăsta?" și „ce semifabricat
   îmi trebuie?". Se poate face fără niciun model 3D.
2. **3D, doar traseul**, cu adâncimea pe Z și culoare după sculă sau după ordinea
   operației.
3. **Mașina în jurul traseului**, cu modelul tău.

**Un lucru de făcut acum, cât proiectezi:** exportă modelul mașinii în **glTF**
(fișier `.glb`). Ăsta se încarcă direct într-o pagină web, cum e interfața
aplicației, și păstrează structura pe piese — deci ai putea aprinde sau stinge
părți din mașină. `STL` merge și el, dar e o singură coajă fără materiale și fără
piese separate, deci ar trebui refăcut mai târziu. Dacă afli acum, nu pierzi munca.

**Despre memorie:** vizualizarea trăiește doar cât e fereastra deschisă, deci cei
30 MB din tray nu se schimbă. Dar traseul unui program de 3,2 MB plus modelul
mașinii vor urca memoria ferestrei, și va trebui măsurat, nu presupus — ca peste
tot în proiectul ăsta.

---

## Lucru de metodă, prins astăzi

Verificările mele de până acum copiau doar `inventar.db` ca să mă uit în baza
reală fără să ating aplicația pornită. **Greșit: baza e în mod WAL.** Fișierele
`inventar.db-wal` și `inventar.db-shm` țin scrierile recente, iar o copie doar a
primului fișier dă un instantaneu învechit — exact așa „dispăruseră" cele cinci
programe importate și tabelul `programe` cu totul.

Corect: se copiază toate trei, sau se deschide baza prin SQLite și o lași să
aplice jurnalul.

**Copia de siguranță a aplicației nu e afectată** — ea folosește `VACUUM INTO`,
care trece prin SQLite și citește deci și WAL-ul. Greșeala era doar în felul în
care mă uitam eu.

### Vederea spațială — livrată pe 4 octombrie 2026

Etapa 2 din planul de la punctul B. A mers mai simplu decât se anunța, din două
motive găsite pe parcurs.

**Nu s-a adus niciun motor 3D.** Traseul e numai linii, iar pentru linii ajunge o
proiecție scrisă de mână. `three.js` ar fi adus materiale, lumini, plase și
încărcătoare — nimic din ce îi trebuie unei polilinii — în schimbul unei dependințe
mari într-o aplicație clădită pe ideea de a sta în 30 MB. Măsurat după livrare:
**31,2 MB**, neschimbat.

Hotărârea se reia **când vine modelul mașinii**, pentru că acela e o treabă cu
totul alta: plase, lumini, ocluzie. Atunci va exista și ce măsura. Până una-alta,
lecția lui `proiecte` și `part_tools` — amândouă create înaintea nevoii și rămase
goale — se aplică și la dependințe.

**Vederea de sus nu e un al doilea desenator.** E aceeași cameră la elevație 90°.
Odată văzut asta, cele două moduri au ieșit dintr-o singură proiecție, iar
comutatorul doar blochează camera deasupra.

**Proiecția e ortografică, nu în perspectivă.** În perspectivă, două trăsături de
aceeași mărime ies diferite pe ecran după cât sunt departe — pentru o piesă pe care
vrei s-o măsori cu ochiul, e o minciună mică și supărătoare.

Matematica stă în `src/lib/proiectie.ts`, modul pur, cu **16 teste**. Nu din
pedanterie: desenul nu se poate citi automat, deci o greșeală de calcul s-ar fi
văzut doar ca „arată cumva strâmb". Printre teste e și proba care deosebește
ortograficul de perspectivă — aceeași cotă de 10 mm, la `z=0` și la `z=-500`, iese
identică pe ecran.

**Ce a mai intrat:** cutia de întindere desenată în spațiu, rotire cu mouse-ul,
`Shift` pentru mutare, oprirea elevației la 89° (exact la 90 desenul turtește), și
desenare din trei în trei puncte cât ții apăsat, ca rotirea să rămână lină pe
programul de 50.000 de puncte. Scara de adâncime se recitește când schimbi tema,
altfel ar rămâne cea pentru fundalul celălalt.

**Ce rămâne pentru etapa 3:** modelul mașinii, în `.glb`.

### Găsit pe 9 octombrie: același program nu poate sluji două piese

Ieșit la iveală în timp ce se scria ștergerea în grup. Coloana `programe.fisier`
are constrângere de unicitate, iar numele din magazie vine din amprenta
conținutului. Consecința: **un program nu poate apărea de două ori în catalog**,
nici măcar legat de piese diferite.

Pentru conținut dublat de-a dreptul — aceleași 125 de copii identice găsite pe disc
— constrângerea e bună: te oprește să umpli catalogul cu același lucru.

Dar blochează și un caz care are sens: aceeași gaură de cordar, același program,
rulat și la gâtul de vioară și la cel de violoncel. Astăzi ar trebui importat de
două ori, iar al doilea import ar cădea cu o eroare SQL brută.

Nu s-a atins nimic, fiindcă nu asta era cerința. Când se ia la mână, sunt două
drumuri:

1. **Magazia ca depozit, catalogul ca listă de folosiri** — fișierul stă o dată,
   iar mai multe rânduri arată spre el. Atunci ștergerea trebuie să păstreze
   fișierul cât timp îl mai folosește cineva; paza din `deleteProgramsMany` există
   deja și ar începe să lucreze.
2. **Un program, mai multe piese** — se desface legătura într-un tabel de
   legătură, ca la `part_tools`. Mai general, dar mai scump: ordinea de rulare e
   per piesă, deci s-ar muta și ea acolo.

Primul drum e mai mic și rezolvă cerința așa cum e formulată. Al doilea abia dacă
merită, și numai dacă se dovedește că același program chiar se folosește des la mai
multe piese. Deocamdată nu se știe — catalogul are nouă programe.

Testul `scripts/test-programe.mjs` fixează purtarea de azi, ca o schimbare
viitoare să nu treacă neobservată.

---
---

# Spațiul pe disc — 17 decembrie 2026

## Ce s-a măsurat

| Loc | Mărime |
|---|---|
| `src-tauri/target` (resturi de compilare) | **20,4 GiB**, din care `debug` 14 GB |
| `%LOCALAPPDATA%\ro.atelier.inventar` (cache WebView2) | 99 MB |
| `%APPDATA%\ro.atelier.inventar` (datele) | 81 MB: backup 59, programe 17, poze 4,5, baza 0,3 |
| aplicația instalată | 6 MB |

## Ce s-a făcut

`target` șters și două setări în `Cargo.toml`, ca să nu mai crească la fel:

1. **`crate-type = ["rlib"]`** în loc de `staticlib` + `cdylib` + `rlib`. Ultimele
   două sunt pentru iOS și Android; pe Windows nu le folosește nimic, iar
   `staticlib` singură scria 786 MB la fiecare build de dezvoltare.
2. **Bibliotecile străine se compilează în dev doar cu tabela de linii**
   (`profile.dev.package."*"` cu `debug = "line-tables-only"`). Codul nostru are în
   continuare depanare completă, iar panicile și backtrace-urile arată fișierul și
   linia, inclusiv în biblioteci. Se pierde doar inspectarea variabilelor cu
   depanatorul *în interiorul* unei biblioteci străine. Pentru asta, se scoate
   temporar secțiunea.

| Build de dezvoltare curat | Mărime |
|---|---|
| depanare completă peste tot | 4,4 GB |
| cu ambele setări | **3,1 GB** |

Restul celor 14 GB de dinainte erau **acumulare**: versiuni vechi ale bibliotecilor
rămase după urcarea lui `tauri` din octombrie și istoric de compilare incrementală.
Cargo nu șterge nimic singur, deci folderul crește iar cu timpul. Un `cargo clean`
din `src-tauri`, din când în când, îl readuce la zero. Prima compilare de după
durează ~4 minute.

Folderul `release` (3,5 GB) s-a șters și el. Se reface la următorul
`npm run tauri build`. Schimbarea de `crate-type` **n-a fost încă trecută printr-un
build de release**; acela o confirmă.

## Găsit pe drum: programele nu intră în backup

Arhiva zilnică are doar baza și `imagini/`. Magazia `programe/` (27 de fișiere,
17 MB) lipsește din toate cele 14 copii, deci la o stricăciune de disc s-ar pierde
exact programele verificate. E punctul din P4 rămas nefăcut.

Propunerea discutată, încă neaprobată: pozele și programele nu se schimbă niciodată
după import (numele vine din conținut), deci se pot ține o singură dată în
backup, iar copiile zilnice să conțină doar baza. Ar ieși ~25 MB în loc de 59,
acoperind și programele. Varianta simplă (le adăugăm în zip) ar urca la ~110 MB.

---

# Unde am rămas — 17 decembrie 2026

*(Secțiunile „Unde am rămas” de mai sus sunt istorice. Aceasta le înlocuiește.)*

## Ce s-a făcut în sesiunea asta

1. **Recitit tot proiectul**, după o pauză de la 9 octombrie: planul, bug-urile,
   README, PRODUCT.md.
2. **Măsurat spațiul pe disc** (vezi secțiunea de mai sus). 20,4 GiB erau resturi
   de compilare; datele aplicației au doar 81 MB.
3. **Curățat `src-tauri/target`** și schimbat `Cargo.toml`, ca să nu mai crească la
   fel: build-ul de dezvoltare curat are acum 3,1 GB în loc de 4,4, iar depanarea
   codului nostru a rămas completă.
4. **Commit și push** (`94f1bb0`). GitHub e la zi cu tot ce era pe calculator,
   inclusiv cele 10 commit-uri din octombrie, urcate de utilizator.

## Ce urmează — decis de utilizator

**Pauză până la mutarea pe cloud și pe gazdă.** Utilizatorul pregătește
infrastructura. După mutare, pe calculatorul ăsta rămâne doar aplicația
instalată. Proiectul se poate șterge de aici, fiind complet pe GitHub, iar uneltele
de compilare (Rust, Build Tools, Node) se pot dezinstala (~3–4 GB).

La revenire se pornește de la **versiunea 2.0.0**, așa cum e descrisă în
„După 1.0 — direcția pentru 1.1”: baza pe gazdă, un serviciu mic între bază și
aplicații, autentificare, motorul de alerte mutat pe gazdă, telefonul ca aplicație
web (PWA). Modelul de date și testele rămân. Se lucrează pe faze, aprobate pe rând.

## De ținut minte la mutare

- **Datele nu stau în folderul proiectului**, ci în
  `%APPDATA%\ro.atelier.inventar`: `inventar.db`, `imagini/`, `programe/`,
  `backup/`, `jurnal.log`. De acolo se mută.
- **`programe/` nu intră în copiile de siguranță** — se copiază de mână. Reparația
  (programele și pozele ținute o dată, baza zilnic) e propusă mai sus, neaprobată.
- **Baza e în mod WAL**: se copiază cu aplicația închisă din tray (Ieșire), sau se
  ia ultima arhivă din `backup/`. Nu doar `inventar.db` cu aplicația pornită.

## Rămas deschis

- **Bugul 003** (`cannot move state from Destroyed`) — deschis. La 2.0 se poate
  schimba natura problemei, dacă motorul de alerte pleacă de pe desktop.
- **Build-ul de release n-a fost refăcut** după schimbarea de `crate-type`.
  Următorul `npm run tauri build` o confirmă.
- **Versiunea din `Cargo.toml` e 1.1.0**, în `package.json` și `tauri.conf.json`
  e 1.2.0 — de sincronizat la următorul build.
- Din planurile anterioare, nefăcute: cererea A (categorii și subcategorii pentru
  programe), P3–P4 din catalog, planul 1.3.0 amânat, etapa 3 a simulării
  (modelul mașinii; modelul `brand/interiorCaluse.stl` a apărut în repo).
