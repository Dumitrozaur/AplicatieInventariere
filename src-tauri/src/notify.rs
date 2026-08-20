use tauri::{AppHandle, Runtime};

#[cfg(windows)]
use crate::jurnal;

/// Ce butoane primeste notificarea si ce fac ele.
pub enum Actiune {
    /// Alerta obisnuita: „Amână o oră" + „Deschide".
    Alerta(i64),
    /// Promptul zilnic de productie: „Notează acum" + „Nimic produs".
    Productie(String),
    /// Fara butoane, doar click pe corpul notificarii.
    Simpla,
}

/// Identificatorul sub care Windows recunoaste aplicatia (AppUserModelID).
///
/// Trebuie sa fie acelasi cu cel pus de installer pe scurtatura din Meniul Start.
/// Fara scurtatura, Windows refuza toast-ul — de aceea in dezvoltare cadem
/// inapoi pe identificatorul PowerShell (vezi `arata`).
#[cfg(windows)]
const AUMID: &str = "ro.atelier.inventar";

/// Afiseaza o notificare cu butoane.
///
/// Pe Windows folosim direct API-ul WinRT: `tauri-plugin-notification` nu expune
/// butoanele de actiune. Daca aplicatia nu e instalata (deci n-are scurtatura in
/// Meniul Start cu AUMID-ul potrivit), Windows respinge notificarea; in cazul
/// asta reincercam cu identificatorul PowerShell, care e mereu inregistrat.
/// Rezultatul: in dezvoltare notificarile apar, dar sub numele „PowerShell";
/// dupa instalare apar sub numele aplicatiei.
#[cfg(windows)]
pub fn arata<R: Runtime>(app: &AppHandle<R>, titlu: &str, corp: &str, actiune: Actiune) {
    use tauri_winrt_notification::{Duration, Toast};

    let construieste = |app_id: &str| {
        let mut t = Toast::new(app_id)
            .title(titlu)
            .text1(corp)
            .duration(Duration::Short);

        match &actiune {
            Actiune::Alerta(id) => {
                t = t
                    .add_button("Amână o oră", &format!("amana:{id}"))
                    .add_button("Deschide", "deschide:/alerte");
            }
            Actiune::Productie(zi) => {
                t = t
                    .add_button("Notează acum", "deschide:/productie")
                    .add_button("Nimic produs", &format!("nimic:{zi}"));
            }
            Actiune::Simpla => {}
        }

        let h = app.clone();
        t.on_activated(move |arg| {
            trateaza(&h, arg.as_deref());
            Ok(())
        })
    };

    // intai sub identitatea aplicatiei; daca nu e instalata, sub cea de rezerva
    if construieste(AUMID).show().is_err() {
        let _ = construieste(Toast::POWERSHELL_APP_ID).show();
    }
}

#[cfg(not(windows))]
pub fn arata<R: Runtime>(app: &AppHandle<R>, titlu: &str, corp: &str, _actiune: Actiune) {
    use tauri_plugin_notification::NotificationExt;
    let _ = app.notification().builder().title(titlu).body(corp).show();
}

/// Ce se intampla cand utilizatorul apasa un buton sau notificarea insasi.
#[cfg(windows)]
fn trateaza<R: Runtime>(app: &AppHandle<R>, arg: Option<&str>) {
    let Some(arg) = arg else {
        // click pe corpul notificarii, fara buton
        crate::arata_fereastra(app, None);
        return;
    };

    if let Some(ruta) = arg.strip_prefix("deschide:") {
        crate::arata_fereastra(app, Some(ruta));
        return;
    }

    if let Some(id) = arg.strip_prefix("amana:") {
        let Ok(id) = id.parse::<i64>() else { return };
        let h = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(e) = amana_alerta(&h, id).await {
                jurnal::scrie("notificare", &format!("amanarea a esuat: {e}"));
            }
        });
        return;
    }

    if let Some(zi) = arg.strip_prefix("nimic:") {
        let zi = zi.to_string();
        let h = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(e) = marcheaza_nimic_produs(&h, &zi).await {
                jurnal::scrie("notificare", &format!("inchiderea zilei a esuat: {e}"));
            }
        });
    }
}

#[cfg(windows)]
async fn amana_alerta<R: Runtime>(app: &AppHandle<R>, id: i64) -> Result<(), String> {
    use chrono::{Duration, Local};

    let pool = crate::db::open_pool(app).await?;
    let pana = (Local::now() + Duration::hours(1))
        .format(crate::alerts::FMT)
        .to_string();

    let r = sqlx::query("UPDATE alerts SET status='amanata', snooze_until=? WHERE id=?")
        .bind(&pana)
        .bind(id)
        .execute(&pool)
        .await;
    pool.close().await;
    r.map_err(|e| e.to_string())?;

    crate::actualizeaza_badge(app).await;
    Ok(())
}

#[cfg(windows)]
async fn marcheaza_nimic_produs<R: Runtime>(app: &AppHandle<R>, zi: &str) -> Result<(), String> {
    let pool = crate::db::open_pool(app).await?;
    let acum = crate::alerts::acum();

    let r = sqlx::query(
        "INSERT INTO production_days (prod_date, status, closed_at) VALUES (?, 'nimic_produs', ?)
         ON CONFLICT(prod_date) DO UPDATE SET status='nimic_produs', closed_at=excluded.closed_at",
    )
    .bind(zi)
    .bind(&acum)
    .execute(&pool)
    .await;

    // alerta zilei respective isi pierde motivul, deci o inchidem imediat —
    // altfel ar mai sta pana la urmatoarea evaluare
    if r.is_ok() {
        let _ = sqlx::query(
            "UPDATE alerts SET status='rezolvata', resolved_at=?
             WHERE source_type='productie_zi' AND source_id=? AND status IN ('noua','vazuta','amanata')",
        )
        .bind(&acum)
        .bind(zi)
        .execute(&pool)
        .await;
    }

    pool.close().await;
    r.map_err(|e| e.to_string())?;

    crate::actualizeaza_badge(app).await;
    Ok(())
}
