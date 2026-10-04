-- ============================================================================
--  Catalogul programelor de CNC verificate
--
--  Problema: 859 de fisiere G-code in 122 de foldere, din care doar vreo 20 sunt
--  bune de pus pe masina. Starea „e verificat" era tinuta in numele fisierului
--  si al folderului — GATA, FINAL, BUN, apoi cordarFinalV2 si cordarFinalV3.
--
--  Doua lucruri masurate dau forma tabelelor de mai jos:
--
--  1. Fiecare program foloseste EXACT o scula. Toate cele 754 de fisiere cu
--     antet citibil au una singura. Deci un program este o scula si o operatie,
--     iar o piesa cere o succesiune de programe. De aceea scula sta pe program,
--     ca niste coloane, si nu intr-un tabel legat.
--
--  2. Fisierul se COPIAZA in magazia aplicatiei, nu doar se indica prin cale.
--     Altfel, la prima repostare din CAM peste fisierul original, unda verde ar
--     arata spre cod neverificat fara sa spuna nimeni nimic. Amprenta pastrata
--     aici permite si verificarea inversa: s-a schimbat sursa de cand am dat OK?
-- ============================================================================

-- Un proiect este PIESA produsa, cu programele ei in ordinea de rulare.
CREATE TABLE proiecte (
    id         INTEGER PRIMARY KEY,
    -- piesa din catalogul de productie; se poate crea din mers, din formular
    part_id    INTEGER REFERENCES parts(id) ON DELETE SET NULL,
    name       TEXT    NOT NULL,
    note       TEXT,
    archived   INTEGER NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL
);

CREATE INDEX idx_proiecte_part ON proiecte(part_id);

CREATE TABLE programe (
    id         INTEGER PRIMARY KEY,
    -- un program poate sta si nelegat de vreun proiect; stergerea proiectului
    -- nu are voie sa duca programul cu ea
    proiect_id INTEGER REFERENCES proiecte(id) ON DELETE SET NULL,
    ordine     INTEGER NOT NULL DEFAULT 0,

    name       TEXT    NOT NULL,          -- cum il numesti tu
    stare      TEXT    NOT NULL DEFAULT 'ciorna'
               CHECK (stare IN ('ciorna', 'verificat', 'scos')),

    -- magazia
    fisier         TEXT    NOT NULL UNIQUE,  -- numele din magazie (amprenta + extensie)
    nume_original  TEXT    NOT NULL,         -- c1pe2GATA.cnc
    cale_sursa     TEXT,                     -- de unde a venit, ca sa poti verifica
    amprenta       TEXT    NOT NULL,         -- SHA-256 al continutului
    octeti         INTEGER NOT NULL,

    -- unde se ruleaza
    masina_unit_id INTEGER REFERENCES item_units(id) ON DELETE SET NULL,
    dialect        TEXT,                     -- 'cnc' | 'nc' | 'tap' | NULL

    -- citite din antetul fisierului; NULL daca n-a putut fi citit
    citit        INTEGER NOT NULL DEFAULT 0, -- 1 = antetul s-a putut interpreta
    scula_nr     TEXT,                       -- T1
    scula_desc   TEXT,                       -- bullnose end mill
    scula_diam   REAL,                       -- 2.8
    scula_raza   REAL,                       -- 0.75
    z_min        REAL,                       -- -21.5
    turatie      INTEGER,                    -- 5000
    operatii     TEXT,                       -- numele operatiilor, separate prin " · "

    -- legatura cu inventarul (faza P3); pana atunci ramane goala
    item_type_id INTEGER REFERENCES item_types(id) ON DELETE SET NULL,

    -- lantul de versiuni: programul nou arata spre cel pe care il inlocuieste.
    -- Asta tine istoria fara un tabel separat de revizii, si e exact ce
    -- incercau sa spuna numele „cordarFinalV2" si „cordarFinalV3".
    inlocuieste_id INTEGER REFERENCES programe(id) ON DELETE SET NULL,

    verificat_la TEXT,
    note         TEXT,
    created_at   TEXT    NOT NULL
);

CREATE INDEX idx_programe_proiect ON programe(proiect_id, ordine);
CREATE INDEX idx_programe_stare   ON programe(stare);
CREATE INDEX idx_programe_tip     ON programe(item_type_id);
-- acelasi continut importat de doua ori se poate recunoaste
CREATE INDEX idx_programe_amprenta ON programe(amprenta);

-- Potrivirea invatata o data: semnatura din G-code -> articol din inventar.
--
-- De ce nu se potriveste automat: s-a masurat ca inventarul numeste „Flat
-- 0.9Dx37L" o freza pe care codul o declara „bullnose end mill", iar codul cere
-- bullnose de 2.8, 2, 4 si 14 mm, pe care inventarul nu le are deloc. O
-- potrivire ghicita ar lega contorul de uzura la scula gresita, si asta nu se
-- vede decat peste saptamani.
CREATE TABLE mapare_scule (
    semnatura    TEXT    PRIMARY KEY,   -- normalizat: "2.8 bullnose end mill"
    item_type_id INTEGER NOT NULL REFERENCES item_types(id) ON DELETE CASCADE,
    created_at   TEXT    NOT NULL
);
