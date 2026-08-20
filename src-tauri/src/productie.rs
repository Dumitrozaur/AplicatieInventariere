//! Operatiile de productie care trebuie sa fie atomice.
//!
//! De ce stau in Rust si nu in interfata: `tauri-plugin-sql` lucreaza printr-un
//! pool de conexiuni, iar din TypeScript nu se poate cere „toate instructiunile
//! astea, pe aceeasi conexiune". Un `BEGIN` trimis ca apel separat poate ajunge pe
//! alta conexiune decat scrierile de dupa el — vezi bug-ul 001 din docs/BUGS.md.
//!
//! Aici avem obiectul `Transaction` al lui sqlx: o conexiune anume, tinuta pe toata
//! durata operatiei. Daca ceva esueaza si `tx` iese din domeniu fara `commit()`,
//! sqlx face ROLLBACK automat. Nu exista cale prin care jumatate din scriere sa
//! ramana in baza.
//!
//! Miza nu e teoretica: productia notata si contorul de uzura al sculei trebuie sa
//! se schimbe impreuna. Daca una trece si alta nu, contorul ramane desincronizat —
//! si asta nu se vede imediat, ci peste saptamani, ca o freza „consumata" pe hartie
//! si buna in realitate.

use tauri::AppHandle;

use crate::alerts;
use crate::db;

fn eroare(context: &str, e: sqlx::Error) -> String {
    format!("{context}: {e}")
}

/// Adauga o inregistrare de productie.
///
/// Pentru fiecare scula folosita genereaza cate un rand de utilizare, care misca
/// contorul de uzura al bucatii respective. O piesa se prelucreaza adesea cu mai
/// multe freze — pana in 1.1.0 se putea nota una singura, deci restul se consumau
/// nevazute. Marcheaza si ziua ca notata, ca promptul de la ora fixa sa nu mai
/// intrebe de ea.
///
/// `production_log.tool_unit_id` primeste in continuare prima scula. Coloana e
/// mostenita, dar o pastram completata ca inregistrarile vechi si cele noi sa arate
/// la fel daca cineva se uita direct in baza. Afisarea citeste din `usage_log`.
#[tauri::command]
pub async fn productie_adauga(
    app: AppHandle,
    prod_date: String,
    part_id: i64,
    qty: f64,
    machine_unit_id: Option<i64>,
    tool_unit_ids: Vec<i64>,
    note: Option<String>,
) -> Result<i64, String> {
    let pool = db::open_pool(&app).await?;
    let acum = alerts::acum();

    let rezultat = async {
        let mut tx = pool
            .begin()
            .await
            .map_err(|e| eroare("nu pot deschide tranzactia", e))?;

        let res = sqlx::query(
            "INSERT INTO production_log (prod_date, part_id, qty, machine_unit_id, tool_unit_id, note, created_at)
             VALUES (?,?,?,?,?,?,?)",
        )
        .bind(&prod_date)
        .bind(part_id)
        .bind(qty)
        .bind(machine_unit_id)
        .bind(tool_unit_ids.first().copied())
        .bind(&note)
        .bind(&acum)
        .execute(&mut *tx)
        .await
        .map_err(|e| eroare("nu pot salva productia", e))?;

        let id = res.last_insert_rowid();

        // Fiecare scula primeste cantitatea INTREAGA, nu o parte din ea: daca ai
        // facut 40 de piese cu doua freze, fiecare freza a taiat 40 de piese.
        // Impartirea la numarul de scule ar subestima uzura amandurora.
        for &scula in &tool_unit_ids {
            sqlx::query(
                "INSERT INTO usage_log (unit_id, at, amount, source, source_id, job_ref)
                 VALUES (?,?,?, 'productie', ?, ?)",
            )
            .bind(scula)
            .bind(&acum)
            .bind(qty)
            .bind(id)
            .bind(&prod_date)
            .execute(&mut *tx)
            .await
            .map_err(|e| eroare("nu pot lega utilizarea sculei", e))?;
        }

        sqlx::query(
            "INSERT INTO production_days (prod_date, status, closed_at) VALUES (?, 'notat', ?)
             ON CONFLICT(prod_date) DO UPDATE SET status = 'notat', closed_at = excluded.closed_at",
        )
        .bind(&prod_date)
        .bind(&acum)
        .execute(&mut *tx)
        .await
        .map_err(|e| eroare("nu pot marca ziua", e))?;

        tx.commit()
            .await
            .map_err(|e| eroare("nu pot incheia tranzactia", e))?;

        Ok::<i64, String>(id)
    }
    .await;

    pool.close().await;
    rezultat
}

/// Sterge o inregistrare de productie impreuna cu urma ei din `usage_log`.
///
/// Daca ziua ramane fara inregistrari, o redeschidem: altfel promptul de la ora
/// fixa ar considera-o rezolvata si n-ar mai intreba niciodata de ea.
#[tauri::command]
pub async fn productie_sterge(app: AppHandle, id: i64) -> Result<(), String> {
    let pool = db::open_pool(&app).await?;

    let rezultat = async {
        let zi: Option<String> =
            sqlx::query_scalar("SELECT prod_date FROM production_log WHERE id = ?")
                .bind(id)
                .fetch_optional(&pool)
                .await
                .map_err(|e| eroare("nu pot citi inregistrarea", e))?;

        let Some(zi) = zi else {
            return Ok(()); // deja stearsa
        };

        let mut tx = pool
            .begin()
            .await
            .map_err(|e| eroare("nu pot deschide tranzactia", e))?;

        // Randurile de utilizare se sterg EXPLICIT, nu prin cascada: SQLite
        // declanseaza trigger-ele pe stergeri in cascada doar cu
        // `recursive_triggers` activat, iar fara trigger contorul sculei ar
        // ramane umflat.
        sqlx::query("DELETE FROM usage_log WHERE source = 'productie' AND source_id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(|e| eroare("nu pot sterge utilizarea", e))?;

        sqlx::query("DELETE FROM production_log WHERE id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(|e| eroare("nu pot sterge productia", e))?;

        let rest: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM production_log WHERE prod_date = ?")
                .bind(&zi)
                .fetch_one(&mut *tx)
                .await
                .map_err(|e| eroare("nu pot numara randurile zilei", e))?;

        if rest == 0 {
            sqlx::query("DELETE FROM production_days WHERE prod_date = ? AND status = 'notat'")
                .bind(&zi)
                .execute(&mut *tx)
                .await
                .map_err(|e| eroare("nu pot redeschide ziua", e))?;
        }

        // Alerta zilei isi pierde motivul daca ziua s-a redeschis, dar n-o
        // atingem aici: motorul o reevalueaza singur la urmatoarea rulare, si
        // e mai bine sa existe un singur loc care decide starea alertelor.
        tx.commit()
            .await
            .map_err(|e| eroare("nu pot incheia tranzactia", e))?;

        Ok::<(), String>(())
    }
    .await;

    pool.close().await;
    rezultat
}

/// Corecteaza cantitatea unei inregistrari de productie.
///
/// Randurile de utilizare generate trebuie sa urmeze cantitatea, altfel contoarele
/// de uzura ar ramane pe valoarea veche — in tacere. `WHERE source_id = ?` fara
/// filtru pe bucata le prinde pe toate, oricate scule ar fi fost.
#[tauri::command]
pub async fn productie_cantitate(app: AppHandle, id: i64, qty: f64) -> Result<(), String> {
    let pool = db::open_pool(&app).await?;

    let rezultat = async {
        let mut tx = pool
            .begin()
            .await
            .map_err(|e| eroare("nu pot deschide tranzactia", e))?;

        sqlx::query("UPDATE production_log SET qty = ? WHERE id = ?")
            .bind(qty)
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(|e| eroare("nu pot actualiza cantitatea", e))?;

        sqlx::query("UPDATE usage_log SET amount = ? WHERE source = 'productie' AND source_id = ?")
            .bind(qty)
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(|e| eroare("nu pot actualiza utilizarea", e))?;

        tx.commit()
            .await
            .map_err(|e| eroare("nu pot incheia tranzactia", e))?;

        Ok::<(), String>(())
    }
    .await;

    pool.close().await;
    rezultat
}
