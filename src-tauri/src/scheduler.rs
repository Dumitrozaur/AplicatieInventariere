use chrono::{Duration as ChronoDur, Local, NaiveTime, TimeZone};
use std::time::Duration;
use tauri::{AppHandle, Runtime};

use crate::alerts;
use crate::db;
use crate::jurnal;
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

/// Retine momentul ultimei verificari reusite, ca sa poata fi aratat in Setari.
///
/// Daca valoarea asta ingheata, se vede imediat ca motorul s-a oprit — exact
/// semnalul care lipsea cand a aparut bug-ul 002.
async fn noteaza_verificarea<R: Runtime>(app: &AppHandle<R>) {
    let Ok(pool) = db::open_pool(app).await else {
        return;
    };
    let acum = alerts::acum();
    let _ = sqlx::query(
        "INSERT INTO settings (key, value) VALUES ('ultima_verificare', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .bind(&acum)
    .execute(&pool)
    .await;
    pool.close().await;
}

/// Cat de des se trezeste bucla ca sa se uite la ceas.
///
/// Nu e intervalul dintre verificari — e doar pasul cu care verificam daca a
/// venit momentul. Vezi comentariul de la `bucla_alerte`.
const PAS_SECUNDE: u64 = 30;

/// Bucla obisnuita: reevalueaza tot, la intervalul din setari.
///
/// **Se orienteaza dupa ceasul de perete, nu dupa un cronometru** — asta a fost
/// cauza reala a bug-ului 002. `tokio::time::sleep` masoara timpul cat
/// calculatorul e TREAZ; cand Windows intra in somn modern, cronometrul se
/// opreste odata cu el. Un „somn de 15 minute" pornit la 07:42 pe un calculator
/// care a dormit toata dimineata s-a terminat abia la 13:14. Bucla n-a murit
/// niciodata, dar utilizatorul a vazut o alerta invechita ore in sir.
///
/// Solutia: pasi scurti, iar decizia „a venit momentul?" se ia comparand ora
/// reala cu o tinta. Dupa trezire, primul pas observa ca tinta a trecut si
/// ruleaza imediat. Aceeasi metoda o foloseste si bucla promptului de la ora
/// fixa — de aceea aceea a functionat corect cat timp asta ramanea in urma.
///
/// A doua masura: fiecare rulare pleaca intr-un task copil, iar bucla ii asteapta
/// rezultatul. O panica intr-un task `tokio` omoara doar acel task, in tacere;
/// asa, e prinsa, scrisa in jurnal, si bucla merge mai departe.
async fn bucla_alerte<R: Runtime>(app: AppHandle<R>) {
    // Un mic ragaz la pornire: daca aplicatia tocmai s-a deschis, lasam
    // interfata sa creeze baza si sa ruleze migrarile.
    tokio::time::sleep(Duration::from_secs(8)).await;
    jurnal::scrie("alerte", "bucla a pornit");

    let mut ciclu: u64 = 0;
    let mut tinta = Local::now();

    loop {
        let acum = Local::now();
        if acum < tinta {
            tokio::time::sleep(Duration::from_secs(PAS_SECUNDE)).await;
            continue;
        }

        // Daca am ajuns mult dupa tinta, calculatorul a dormit. Nu e o eroare,
        // dar merita notat: altfel un gol in jurnal pare o oprire.
        let intarziere = (acum - tinta).num_minutes();
        if ciclu > 0 && intarziere >= 2 {
            jurnal::scrie(
                "alerte",
                &format!("reluare dupa {intarziere} min de pauza (probabil somnul sistemului)"),
            );
        }

        ciclu += 1;
        let copie = app.clone();
        let rezultat =
            tauri::async_runtime::spawn(async move { ruleaza_o_data(&copie).await }).await;

        match rezultat {
            Ok(Ok(())) => noteaza_verificarea(&app).await,
            // La prima pornire baza inca nu exista: e o eroare asteptata.
            Ok(Err(e)) => jurnal::scrie("alerte", &format!("ciclul {ciclu} a esuat: {e}")),
            Err(e) => jurnal::scrie(
                "alerte",
                &format!("ciclul {ciclu} A PANICAT ({e}) — bucla continua"),
            ),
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

        tinta = Local::now() + ChronoDur::minutes(minute);
        jurnal::scrie(
            "alerte",
            &format!("ciclul {ciclu} incheiat; urmatorul la {}", tinta.format("%H:%M")),
        );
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
            jurnal::scrie("prompt", "a sunat ora stabilita");
            // acelasi tratament ca la bucla de alerte: o panica nu are voie sa
            // opreasca promptul zilnic pentru tot restul sesiunii
            let copie = app.clone();
            match tauri::async_runtime::spawn(async move { ruleaza_o_data(&copie).await }).await {
                Ok(Ok(())) => {}
                Ok(Err(e)) => jurnal::scrie("prompt", &format!("a esuat: {e}")),
                Err(e) => jurnal::scrie("prompt", &format!("A PANICAT ({e}) — bucla continua")),
            }
            // ca sa nu resune de mai multe ori in acelasi minut
            tokio::time::sleep(Duration::from_secs(61)).await;
        }
    }
}

pub fn porneste<R: Runtime>(app: AppHandle<R>) {
    jurnal::scrie("scheduler", "pornesc buclele de fundal");
    let a = app.clone();
    tauri::async_runtime::spawn(async move { bucla_alerte(a).await });

    let b = app.clone();
    tauri::async_runtime::spawn(async move { bucla_prompt(b).await });
}

/// Rulare la cerere, din interfata (butonul „Verifică acum" din Alerte).
#[tauri::command]
pub async fn verifica_acum(app: AppHandle) -> Result<i64, String> {
    jurnal::scrie("alerte", "verificare ceruta din interfata");
    ruleaza_o_data(&app).await?;
    noteaza_verificarea(&app).await;
    let pool = db::open_pool(&app).await?;
    let n = alerts::numar_active(&pool).await;
    pool.close().await;
    Ok(n)
}
