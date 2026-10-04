-- ============================================================================
--  Programele se leaga DIRECT de piesa produsa
--
--  La faza P1 am creat tabelul `proiecte`, cu gandul ca un proiect tine
--  programele si arata spre o piesa. Dar decizia luata inainte de a scrie planul
--  a fost ca „proiectul ESTE piesa produsa", iar cerinta de acum o repeta:
--  sortare si atribuire *pentru piesa*.
--
--  Cu proiectul egal cu piesa, tabelul intermediar nu mai are ce sa adauge: ar
--  cere un pas in plus la fiecare atribuire si ar lasa doua drumuri spre acelasi
--  lucru. Fiind gol, nu se pierde nimic prin stergerea lui.
--
--  Ierarhia cerută — „Gaturi" cu subcategoriile „Vioara, Violoncel, Contrabas" —
--  exista deja in date si nu trebuie inventata:
--
--      part_categories   „Gaturi de instrumente."
--        └── parts         „Gat Vioara", „Gat Violoncel", „Gat Contrabas"
--              └── programe   cele cinci, in ordinea de rulare
--
--  Daca vreodata apare nevoia unui al treilea nivel — mai multe seturi de
--  programe pentru *aceeasi* piesa, de pilda alt sablon sau alt semifabricat —
--  se adauga atunci, cu o nevoie reala in fata. Lectia lui `part_tools`, creat
--  in august si nefolosit pana azi, e ca structura facuta inainte de nevoie
--  rămâne goala.
-- ============================================================================

-- Piesa pentru care se ruleaza programul.
-- ON DELETE SET NULL: un program verificat nu are voie sa dispara pentru ca ai
-- sters o piesa. Fisierul lui sta in magazie, iar randul din baza e singura cale
-- spre el.
ALTER TABLE programe ADD COLUMN part_id INTEGER REFERENCES parts(id) ON DELETE SET NULL;

CREATE INDEX idx_programe_piesa ON programe(part_id, ordine);

-- Indexul si coloana vechi, legate de `proiecte`, se duc inaintea tabelului.
DROP INDEX IF EXISTS idx_programe_proiect;
ALTER TABLE programe DROP COLUMN proiect_id;
DROP TABLE IF EXISTS proiecte;
