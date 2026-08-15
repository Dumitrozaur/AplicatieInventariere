use chrono::{Duration as ChronoDur, Local, NaiveTime, TimeZone};
use std::time::Duration;
use tauri::{AppHandle, Runtime};

use crate::alerts;
use crate::db;
use crate::notify;
use crate::tray;

/// Cate notificari separate aratam intr-o singura rulare inainte sa le
/// rezumam. Zece ferestre una peste alta nu sunt de zece ori mai utile —
/// sunt de zece ori mai usor de ignorat, si atunci se pierde si prima.
const MAX_NOTIFICARI: usize = 3;

/// O rulare completa: evalueaza regulile, anunta ce e nou, actualizeaza iconita.
async fn ruleaza_o_data<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let pool = db::open_pool(app).await?;

    if !db::schema_gata(&pool).await {
        pool.close().await;
        return Err("schema inca nu e creata".into());
    }

    let noi = alerts::evaluate(&pool)
        .await
        .map_err(|e| format!("motorul de alerte a esuat: {e}"))?;

    let total = alerts::numar_active(&pool).await;
    let critice: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM alerts WHERE status IN ('noua','vazuta') AND severity = 'critic'",
    )
    .fetch_one(&pool)
    .await
    .unwrap_or(0);

    pool.close().await;

    tray::actualizeaza(app, total, critice > 0);

    for a in noi.iter().take(MAX_NOTIFICARI) {
        // Promptul de productie primeste alte butoane decat o alerta obisnuita:
        // acolo actiunea utila e „notează" sau „nimic produs", nu „amână".
        let actiune = if a.source_type == "productie_zi" {
            notify::Actiune::Productie(a.source_id.clone())
        } else {
            notify::Actiune::Alerta(a.id)
        };
        notify::arata(app, &a.title, &a.body, actiune);
    }

    if noi.len() > MAX_NOTIFICARI {
        let rest = noi.len() - MAX_NOTIFICARI;
        notify::arata(
            app,
            &format!("Încă {rest} lucruri de rezolvat"),
            "Deschide aplicația ca să le vezi pe toate.",
            notify::Actiune::Simpla,
        );
    }

    Ok(())
}

/// Bucla obisnuita: reevalueaza tot, la intervalul din setari.
async fn bucla_alerte<R: Runtime>(app: AppHandle<R>) {
    // Un mic ragaz la pornire: daca aplicatia tocmai s-a deschis, lasam
    // interfata sa creeze baza si sa ruleze migrarile.
    tokio::time::sleep(Duration::from_secs(8)).await;

    loop {
        if let Err(e) = ruleaza_o_data(&app).await {
            // Nu e neaparat o problema: la prima pornire baza inca nu exista.
            eprintln!("[alerte] {e}");
        }

        // Intervalul se citeste de fiecare data, ca o schimbare din Setari sa
        // se aplice fara repornirea aplicatiei.
        let minute = match db::open_pool(&app).await {
            Ok(p) => {
                let m = db::setting_i64(&p, "alerte_interval_minute", 15).await;
                p.close().await;
                m.clamp(1, 24 * 60)
            }
            Err(_) => 15,
        };

        tokio::time::sleep(Duration::from_secs((minute * 60) as u64)).await;
    }
}

/// Momentul urmator la care trebuie sa sune promptul de productie.
fn urmatorul_prompt(ora_text: &str) -> chrono::DateTime<Local> {
    let ora = NaiveTime::parse_from_str(ora_text, "%H:%M")
        .or_else(|_| NaiveTime::parse_from_str(ora_text, "%H:%M:%S"))
        .unwrap_or_else(|_| NaiveTime::from_hms_opt(15, 0, 0).unwrap());

    let acum = Local::now();
    let azi = acum.date_naive().and_time(ora);

    let tinta = if azi > acum.naive_local() {
        azi
    } else {
        azi + ChronoDur::days(1)
    };

    Local
        .from_local_datetime(&tinta)
        .single()
        // La trecerea la ora de vara exista un moment care nu exista local;
        // in cazul asta amanam cu o ora, nu renuntam la prompt.
        .unwrap_or_else(|| Local::now() + ChronoDur::hours(1))
}

/// Bucla cu ora fixa: se trezeste EXACT la ora stabilita, nu „undeva prin
/// preajma". O cerinta cu ora fixa merita un ceas, nu un interval.
async fn bucla_prompt<R: Runtime>(app: AppHandle<R>) {
    loop {
        let ora = match db::open_pool(&app).await {
            Ok(p) => {
                let o = db::setting(&p, "productie_ora_prompt", "15:00").await;
                p.close().await;
                o
            }
            Err(_) => "15:00".to_string(),
        };

        let tinta = urmatorul_prompt(&ora);
        let pana = (tinta - Local::now()).num_milliseconds().max(1_000) as u64;

        // Ne trezim si la mijloc, ca o schimbare a orei din Setari sa fie
        // prinsa in aceeasi zi, nu abia dupa ce suna la ora veche.
        let pas = pana.min(30 * 60 * 1000);
        tokio::time::sleep(Duration::from_millis(pas)).await;

        if Local::now() >= tinta {
            if let Err(e) = ruleaza_o_data(&app).await {
                eprintln!("[prompt] {e}");
            }
            // ca sa nu resune de mai multe ori in acelasi minut
            tokio::time::sleep(Duration::from_secs(61)).await;
        }
    }
}

pub fn porneste<R: Runtime>(app: AppHandle<R>) {
    let a = app.clone();
    tauri::async_runtime::spawn(async move { bucla_alerte(a).await });

    let b = app.clone();
    tauri::async_runtime::spawn(async move { bucla_prompt(b).await });
}

/// Rulare la cerere, din interfata (butonul „Verifică acum" din Alerte).
#[tauri::command]
pub async fn verifica_acum(app: AppHandle) -> Result<i64, String> {
    ruleaza_o_data(&app).await?;
    let pool = db::open_pool(&app).await?;
    let n = alerts::numar_active(&pool).await;
    pool.close().await;
    Ok(n)
}
