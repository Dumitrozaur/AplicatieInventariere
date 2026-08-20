-- ============================================================================
--  Sculele necesare unei piese
--
--  O piesa se poate prelucra cu mai multe freze. Pana acum, o inregistrare de
--  productie putea pomeni o singura scula, deci doar aceea isi misca contorul
--  de uzura — restul se consumau nevazute.
--
--  Reteta pastreaza TIPURI de scula, nu bucati fizice: bucatile se uzeaza si se
--  inlocuiesc, tipul ramane. La notarea productiei se alege bucata folosita.
-- ============================================================================

CREATE TABLE part_tools (
    id           INTEGER PRIMARY KEY,
    part_id      INTEGER NOT NULL REFERENCES parts(id) ON DELETE CASCADE,
    item_type_id INTEGER NOT NULL REFERENCES item_types(id) ON DELETE CASCADE,
    ordine       INTEGER NOT NULL DEFAULT 0,
    note         TEXT,
    -- aceeasi scula n-are sens de doua ori in aceeasi reteta
    UNIQUE (part_id, item_type_id)
);

CREATE INDEX idx_part_tools_part ON part_tools(part_id);
