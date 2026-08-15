-- ============================================================================
--  Inventar Atelier CNC — schema initiala
--  Conventii:
--    * datele/orele se stocheaza ca TEXT in format ISO 8601 (SQLite nu are tip DATE)
--        - moment exact:  '2026-08-13 15:00:00'  (UTC)
--        - doar ziua:     '2026-08-13'
--    * enum-urile sunt validate prin CHECK, ca sa nu ajunga valori gresite in baza
--    * stergerea reala e evitata acolo unde exista istoric -> coloana `archived`
-- ============================================================================

-- ----------------------------------------------------------------------------
--  INVENTAR
-- ----------------------------------------------------------------------------

-- Categoriile de inventar. Difera intre ele prin DOUA lucruri:
--   tracking_mode = urmarim bucati individuale (fiecare cu contorul ei)
--                   sau doar o cantitate totala (consumabile)
--   meter_kind    = ce numara contorul: piese prelucrate, ore de functionare
--                   sau nimic (portscule, instrumente de masura)
CREATE TABLE categories (
    id            INTEGER PRIMARY KEY,
    name          TEXT    NOT NULL UNIQUE,
    tracking_mode TEXT    NOT NULL CHECK (tracking_mode IN ('individual', 'bulk')),
    meter_kind    TEXT             CHECK (meter_kind IN ('pieces', 'hours')),
    icon          TEXT,
    sort_order    INTEGER NOT NULL DEFAULT 0,
    archived      INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);

-- "Ce fel de scula" — randul de catalog.
-- Ex: "Freza 6mm 3Z carbura TiAlN". Nu e o bucata fizica, e tipul.
CREATE TABLE item_types (
    id              INTEGER PRIMARY KEY,
    category_id     INTEGER NOT NULL REFERENCES categories(id),
    code            TEXT    NOT NULL UNIQUE,          -- cod intern, ex. "FR-06-3Z"
    name            TEXT    NOT NULL,
    manufacturer    TEXT,
    mpn             TEXT,                             -- codul producatorului
    supplier        TEXT,
    -- Atributele care difera de la o categorie la alta (diametru, nr. dinti,
    -- acoperire, con de prindere, domeniu de masurare...). Tinute ca JSON ca sa
    -- nu avem 40 de coloane goale pe fiecare rand.
    attributes_json TEXT    NOT NULL DEFAULT '{}',
    qty_on_hand     REAL    NOT NULL DEFAULT 0,       -- folosit doar la categoriile 'bulk'
    min_qty         REAL,                             -- prag de alerta; NULL = fara alerta de stoc
    unit            TEXT    NOT NULL DEFAULT 'buc',   -- buc, litri, m, kg
    default_life    REAL,                             -- durata de viata implicita (piese sau ore)
    notes           TEXT,
    archived        INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_item_types_category ON item_types(category_id) WHERE archived = 0;

-- Bucata fizica. Ai 5 freze de 6mm identice -> 5 randuri aici, fiecare cu
-- contorul ei. Fara asta n-ai avea cum sa stii CARE dintre ele e uzata.
CREATE TABLE item_units (
    id              INTEGER PRIMARY KEY,
    item_type_id    INTEGER NOT NULL REFERENCES item_types(id) ON DELETE CASCADE,
    label           TEXT    NOT NULL,                 -- eticheta interna, ex. "FR-06-3Z #2"
    status          TEXT    NOT NULL DEFAULT 'nou'
                        CHECK (status IN ('nou', 'in_uz', 'uzat', 'la_reascutit',
                                          'in_reparatie', 'casat')),
    location        TEXT,                             -- "Dulap 3 / sertar B"
    meter_value     REAL    NOT NULL DEFAULT 0,       -- contorul curent (piese sau ore)
    meter_limit     REAL,                             -- limita; NULL = mosteneste default_life
    regrind_count   INTEGER NOT NULL DEFAULT 0,       -- de cate ori a fost reascutita
    acquired_at     TEXT,
    cost            REAL,
    last_service_at TEXT,
    notes           TEXT,
    created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_item_units_type   ON item_units(item_type_id);
CREATE INDEX idx_item_units_status ON item_units(status);

-- Jurnalul de utilizare. SURSA UNICA DE ADEVAR pentru contoare:
-- `item_units.meter_value` e intretinut automat de trigger-ele de mai jos.
-- Cand `source = 'productie'`, randul a fost generat automat dintr-o
-- inregistrare de productie (vezi production_log).
CREATE TABLE usage_log (
    id        INTEGER PRIMARY KEY,
    unit_id   INTEGER NOT NULL REFERENCES item_units(id) ON DELETE CASCADE,
    at        TEXT    NOT NULL DEFAULT (datetime('now')),
    amount    REAL    NOT NULL,                       -- piese sau ore, dupa meter_kind
    source    TEXT    NOT NULL DEFAULT 'manual'
                  CHECK (source IN ('manual', 'productie')),
    source_id INTEGER,                                -- production_log.id cand source='productie'
    job_ref   TEXT,
    note      TEXT
);

CREATE INDEX idx_usage_log_unit   ON usage_log(unit_id, at);
CREATE INDEX idx_usage_log_source ON usage_log(source, source_id);

-- Contorul se intretine singur. Astfel "sterg randul -> contorul scade inapoi"
-- functioneaza fara cod de aplicatie.
CREATE TRIGGER trg_usage_insert AFTER INSERT ON usage_log
BEGIN
    UPDATE item_units SET meter_value = meter_value + NEW.amount WHERE id = NEW.unit_id;
END;

CREATE TRIGGER trg_usage_delete AFTER DELETE ON usage_log
BEGIN
    UPDATE item_units SET meter_value = meter_value - OLD.amount WHERE id = OLD.unit_id;
END;

CREATE TRIGGER trg_usage_update AFTER UPDATE ON usage_log
BEGIN
    UPDATE item_units SET meter_value = meter_value - OLD.amount WHERE id = OLD.unit_id;
    UPDATE item_units SET meter_value = meter_value + NEW.amount WHERE id = NEW.unit_id;
END;

-- Miscari de stoc pentru consumabile (categoriile 'bulk').
CREATE TABLE stock_moves (
    id           INTEGER PRIMARY KEY,
    item_type_id INTEGER NOT NULL REFERENCES item_types(id) ON DELETE CASCADE,
    delta        REAL    NOT NULL,                    -- pozitiv = intrare, negativ = consum
    reason       TEXT    NOT NULL DEFAULT 'corectie'
                     CHECK (reason IN ('intrare', 'consum', 'corectie', 'inventar')),
    at           TEXT    NOT NULL DEFAULT (datetime('now')),
    note         TEXT
);

CREATE INDEX idx_stock_moves_type ON stock_moves(item_type_id, at);

CREATE TRIGGER trg_stock_insert AFTER INSERT ON stock_moves
BEGIN
    UPDATE item_types SET qty_on_hand = qty_on_hand + NEW.delta WHERE id = NEW.item_type_id;
END;

CREATE TRIGGER trg_stock_delete AFTER DELETE ON stock_moves
BEGIN
    UPDATE item_types SET qty_on_hand = qty_on_hand - OLD.delta WHERE id = OLD.item_type_id;
END;

-- Planuri de mentenanta recurenta: gresare, schimb ulei, verificare geometrie,
-- calibrare instrumente. Se pot atasa unui tip sau unei bucati anume.
CREATE TABLE maintenance_plans (
    id               INTEGER PRIMARY KEY,
    scope_type       TEXT    NOT NULL CHECK (scope_type IN ('item_type', 'unit')),
    scope_id         INTEGER NOT NULL,
    title            TEXT    NOT NULL,                -- "Schimb ulei", "Calibrare anuala"
    trigger_kind     TEXT    NOT NULL
                         CHECK (trigger_kind IN ('pieces', 'hours', 'calendar', 'stock_min')),
    threshold        REAL    NOT NULL,                -- 3000 piese | 500 ore | 180 zile | 5 buc
    warn_before      REAL    NOT NULL DEFAULT 0,      -- avertizeaza cu atat inainte de scadenta
    last_done_at     TEXT,
    last_done_meter  REAL,
    recurring        INTEGER NOT NULL DEFAULT 1 CHECK (recurring IN (0, 1)),
    active           INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    notes            TEXT,
    created_at       TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_maint_scope ON maintenance_plans(scope_type, scope_id) WHERE active = 1;

-- ----------------------------------------------------------------------------
--  TASK-URI
-- ----------------------------------------------------------------------------

CREATE TABLE tasks (
    id           INTEGER PRIMARY KEY,
    title        TEXT    NOT NULL,
    description  TEXT,
    due_at       TEXT,                                -- deadline
    priority     TEXT    NOT NULL DEFAULT 'normala'
                     CHECK (priority IN ('scazuta', 'normala', 'ridicata', 'urgenta')),
    status       TEXT    NOT NULL DEFAULT 'deschis'
                     CHECK (status IN ('deschis', 'in_lucru', 'facut', 'anulat')),
    -- legatura optionala catre o scula / masina / piesa
    link_type    TEXT             CHECK (link_type IN ('item_type', 'unit', 'part')),
    link_id      INTEGER,
    -- NULL | 'zilnic' | 'saptamanal' | 'lunar' | 'la_n_zile:30'
    recurrence   TEXT,
    completed_at TEXT,
    created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_tasks_due ON tasks(due_at) WHERE status IN ('deschis', 'in_lucru');

-- ----------------------------------------------------------------------------
--  PRODUCTIE
-- ----------------------------------------------------------------------------

-- Categorii de produs — administrate DIN APLICATIE, nu din cod.
CREATE TABLE part_categories (
    id         INTEGER PRIMARY KEY,
    name       TEXT    NOT NULL UNIQUE,
    color      TEXT,                                  -- '#4f8cff', pentru identificare vizuala
    sort_order INTEGER NOT NULL DEFAULT 0,
    archived   INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Piesele pe care le produci — tot definite din aplicatie.
CREATE TABLE parts (
    id             INTEGER PRIMARY KEY,
    category_id    INTEGER NOT NULL REFERENCES part_categories(id),
    code           TEXT    NOT NULL UNIQUE,
    name           TEXT    NOT NULL,
    description    TEXT,
    unit           TEXT    NOT NULL DEFAULT 'buc',
    cycle_time_min REAL,                              -- timp de ciclu estimat, minute
    material       TEXT,
    client         TEXT,
    notes          TEXT,
    archived       INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_parts_category ON parts(category_id) WHERE archived = 0;

-- Ce s-a produs, pe zi. `tool_unit_id` e OPTIONAL: daca il completezi,
-- aplicatia genereaza automat un rand in usage_log si contorul sculei creste.
CREATE TABLE production_log (
    id              INTEGER PRIMARY KEY,
    prod_date       TEXT    NOT NULL,                 -- 'YYYY-MM-DD'
    part_id         INTEGER NOT NULL REFERENCES parts(id),
    qty             REAL    NOT NULL CHECK (qty >= 0),
    machine_unit_id INTEGER          REFERENCES item_units(id) ON DELETE SET NULL,
    tool_unit_id    INTEGER          REFERENCES item_units(id) ON DELETE SET NULL,
    operator        TEXT,
    note            TEXT,
    created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_production_date ON production_log(prod_date);
CREATE INDEX idx_production_part ON production_log(part_id);

-- Marcheaza o zi ca "rezolvata", ca promptul de la ora fixa sa nu mai insiste.
-- Necesara pentru butonul "Nimic produs azi": fara ea, o zi fara productie
-- ar fi confundata cu o zi nenotata si ai fi intrebat la nesfarsit.
CREATE TABLE production_days (
    prod_date TEXT PRIMARY KEY,                       -- 'YYYY-MM-DD'
    status    TEXT NOT NULL CHECK (status IN ('notat', 'nimic_produs')),
    closed_at TEXT NOT NULL DEFAULT (datetime('now')),
    note      TEXT
);

-- ----------------------------------------------------------------------------
--  ALERTE
-- ----------------------------------------------------------------------------

CREATE TABLE alerts (
    id               INTEGER PRIMARY KEY,
    -- de unde vine alerta
    source_type      TEXT NOT NULL
                         CHECK (source_type IN ('uzura', 'mentenanta', 'stoc', 'task',
                                                'productie_zi', 'productie_restante')),
    -- id-ul entitatii sau, pentru productie, ziua ('2026-08-13').
    -- TEXT ca sa acopere ambele cazuri.
    source_id        TEXT NOT NULL,
    severity         TEXT NOT NULL DEFAULT 'avertisment'
                         CHECK (severity IN ('info', 'avertisment', 'critic')),
    title            TEXT NOT NULL,
    body             TEXT,
    due_at           TEXT,
    status           TEXT NOT NULL DEFAULT 'noua'
                         CHECK (status IN ('noua', 'vazuta', 'amanata', 'rezolvata')),
    snooze_until     TEXT,
    first_raised_at  TEXT NOT NULL DEFAULT (datetime('now')),
    last_notified_at TEXT,
    resolved_at      TEXT
);

-- Regula care previne spam-ul: o singura alerta ACTIVA per sursa.
-- Motorul face UPSERT pe (source_type, source_id); daca exista deja una activa,
-- nu se creeaza alta si nu se retrimite toast.
CREATE UNIQUE INDEX idx_alerts_active_source
    ON alerts(source_type, source_id)
    WHERE status IN ('noua', 'vazuta', 'amanata');

CREATE INDEX idx_alerts_status ON alerts(status);

-- ----------------------------------------------------------------------------
--  SETARI
-- ----------------------------------------------------------------------------

CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- ============================================================================
--  DATE INITIALE
-- ============================================================================

INSERT INTO categories (name, tracking_mode, meter_kind, icon, sort_order) VALUES
    ('Scule aschietoare',     'individual', 'pieces', 'drill',  1),
    ('Masini CNC',            'individual', 'hours',  'cpu',    2),
    ('Portscule si coleti',   'individual', NULL,     'clamp',  3),
    ('Instrumente de masura', 'individual', NULL,     'ruler',  4),
    ('Consumabile',           'bulk',       NULL,     'box',    5);

INSERT INTO settings (key, value) VALUES
    -- promptul zilnic de productie
    ('productie_ora_prompt',       '15:00'),
    ('productie_zile_active',      '1,2,3,4,5'),   -- 1 = luni ... 7 = duminica
    ('productie_zile_restante',    '7'),           -- cate zile in urma verificam
    ('productie_prompt_activ',     '1'),
    -- praguri de alertare
    ('uzura_prag_avertizare',      '0.8'),         -- 80% din durata de viata
    ('task_avertizare_zile',       '3'),
    ('alerte_interval_minute',     '15'),
    -- aplicatie
    ('tema',                       'sistem'),      -- 'sistem' | 'light' | 'dark'
    ('autostart',                  '0'),
    ('schema_version',             '1');
