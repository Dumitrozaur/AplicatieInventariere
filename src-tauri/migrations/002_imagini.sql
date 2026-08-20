-- ============================================================================
--  Poza articolului din inventar
--
--  Se stocheaza NUMELE fisierului, nu poza in sine si nici o cale absoluta:
--    * in baza -> baza ramane mica si copia zilnica ramane rapida
--    * cale absoluta -> s-ar rupe la mutarea pe alt calculator sau la
--      schimbarea numelui de utilizator
--
--  Fisierele stau in %APPDATA%/ro.atelier.inventar/imagini/ si intra in
--  arhiva de backup impreuna cu baza.
-- ============================================================================

ALTER TABLE item_types ADD COLUMN image TEXT;
