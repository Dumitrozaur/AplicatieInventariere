use chrono::{Duration, Local, NaiveDate};
use sqlx::{Row, SqlitePool};

use crate::db::{setting, setting_f64, setting_i64};

/// Formatul folosit peste tot pentru momente de timp. Vezi nota din
/// `src/lib/recurenta.ts`: aplicatia scrie EXPLICIT ora locala, nu se bazeaza pe
/// `datetime('now')` din SQLite, care e UTC. Altfel scadentele ar fi decalate
/// cu diferenta de fus si alertele ar suna la ore gresite.
pub const FMT: &str = "%Y-%m-%d %H:%M:%S";
pub const FMT_ZI: &str = "%Y-%m-%d";

pub fn acum() -> String {
    Local::now().format(FMT).to_string()
}

/// O alerta pe care regulile spun ca ar trebui sa existe acum.
struct Candidat {
    source_type: &'static str,
    source_id: String,
    severity: &'static str,
    title: String,
    body: Option<String>,
    due_at: Option<String>,
}

/// O alerta care trebuie aratata utilizatorului printr-o notificare.
pub struct DeAnuntat {
    pub id: i64,
    /// decide ce butoane primeste notificarea
    pub source_type: String,
    /// ziua, pentru promptul de productie — butonul „Nimic produs" are nevoie de ea
    pub source_id: String,
    pub title: String,
    pub body: String,
}

fn procent(valoare: f64, limita: f64) -> i64 {
    if limita <= 0.0 {
        0
    } else {
        ((valoare / limita) * 100.0).round() as i64
    }
}

fn unitate(meter_kind: Option<String>) -> &'static str {
    match meter_kind.as_deref() {
        Some("hours") => "ore",
        _ => "piese",
    }
}

// ---------------------------------------------------------------------------
//  Regulile
// ---------------------------------------------------------------------------

async fn regula_uzura(pool: &SqlitePool) -> Result<Vec<Candidat>, sqlx::Error> {
    let prag = setting_f64(pool, "uzura_prag_avertizare", 0.8).await;

    let randuri = sqlx::query(
        r#"SELECT u.id                                        AS id,
                  u.label                                     AS label,
                  u.meter_value                               AS valoare,
                  COALESCE(u.meter_limit, t.default_life)     AS limita,
                  t.name                                      AS denumire,
                  c.meter_kind                                AS meter_kind
           FROM item_units u
           JOIN item_types t ON t.id = u.item_type_id
           JOIN categories c ON c.id = t.category_id
           WHERE t.archived = 0
             -- o scula deja trimisa la reascutit sau casata nu mai are ce alerta sa dea
             AND u.status NOT IN ('casat', 'la_reascutit', 'in_reparatie')
             AND COALESCE(u.meter_limit, t.default_life) > 0
             AND u.meter_value >= COALESCE(u.meter_limit, t.default_life) * ?"#,
    )
    .bind(prag)
    .fetch_all(pool)
    .await?;

    Ok(randuri
        .into_iter()
        .map(|r| {
            let id: i64 = r.get("id");
            let label: String = r.get("label");
            let valoare: f64 = r.get("valoare");
            let limita: f64 = r.get("limita");
            let denumire: String = r.get("denumire");
            let um = unitate(r.try_get("meter_kind").ok());
            let pct = procent(valoare, limita);
            let atins = valoare >= limita;

            Candidat {
                source_type: "uzura",
                source_id: id.to_string(),
                severity: if atins { "critic" } else { "avertisment" },
                title: if atins {
                    format!("{label} și-a atins durata de viață")
                } else {
                    format!("{label} e la {pct}% din durata de viață")
                },
                body: Some(format!(
                    "{denumire} — {} din {} {um}",
                    valoare.round(),
                    limita.round()
                )),
                due_at: None,
            }
        })
        .collect())
}

async fn regula_mentenanta(pool: &SqlitePool) -> Result<Vec<Candidat>, sqlx::Error> {
    let randuri = sqlx::query(
        r#"SELECT mp.id                                   AS id,
                  mp.title                                AS titlu,
                  mp.threshold                            AS prag,
                  mp.warn_before                          AS avertizare,
                  COALESCE(mp.last_done_at, mp.created_at) AS ultima,
                  COALESCE(u.label, t.code, '')           AS scop
           FROM maintenance_plans mp
           LEFT JOIN item_units u ON mp.scope_type = 'unit'      AND u.id = mp.scope_id
           LEFT JOIN item_types t ON mp.scope_type = 'item_type' AND t.id = mp.scope_id
           WHERE mp.active = 1 AND mp.trigger_kind = 'calendar'"#,
    )
    .fetch_all(pool)
    .await?;

    let azi = Local::now().date_naive();
    let mut out = Vec::new();

    for r in randuri {
        let id: i64 = r.get("id");
        let titlu: String = r.get("titlu");
        let prag: f64 = r.get("prag");
        let avertizare: f64 = r.get("avertizare");
        let ultima: String = r.get("ultima");
        let scop: String = r.get("scop");

        // `ultima` poate fi 'YYYY-MM-DD' sau 'YYYY-MM-DD HH:MM:SS'
        let Ok(ultima_zi) = NaiveDate::parse_from_str(&ultima[..10.min(ultima.len())], FMT_ZI)
        else {
            continue;
        };

        let scadenta = ultima_zi + Duration::days(prag as i64);
        let avertizeaza_din = scadenta - Duration::days(avertizare as i64);
        if azi < avertizeaza_din {
            continue;
        }

        let depasit = azi > scadenta;
        let zile = (scadenta - azi).num_days();
        let unde = if scop.is_empty() {
            String::new()
        } else {
            format!("{scop}: ")
        };

        out.push(Candidat {
            source_type: "mentenanta",
            source_id: id.to_string(),
            severity: if depasit { "critic" } else { "avertisment" },
            title: format!("{unde}{titlu}"),
            body: Some(if depasit {
                format!("Era scadentă pe {scadenta}, acum {} zile.", -zile)
            } else if zile == 0 {
                "Scadentă azi.".to_string()
            } else {
                format!("Scadentă pe {scadenta}, în {zile} zile.")
            }),
            due_at: Some(format!("{scadenta} 23:59:00")),
        });
    }

    Ok(out)
}

async fn regula_stoc(pool: &SqlitePool) -> Result<Vec<Candidat>, sqlx::Error> {
    let randuri = sqlx::query(
        r#"SELECT t.id AS id, t.code AS cod, t.name AS denumire,
                  t.qty_on_hand AS stoc, t.min_qty AS prag, t.unit AS um
           FROM item_types t
           JOIN categories c ON c.id = t.category_id
           WHERE t.archived = 0
             AND c.tracking_mode = 'bulk'
             AND t.min_qty IS NOT NULL
             AND t.qty_on_hand <= t.min_qty"#,
    )
    .fetch_all(pool)
    .await?;

    Ok(randuri
        .into_iter()
        .map(|r| {
            let id: i64 = r.get("id");
            let denumire: String = r.get("denumire");
            let stoc: f64 = r.get("stoc");
            let prag: f64 = r.get("prag");
            let um: String = r.get("um");
            let gata = stoc <= 0.0;

            Candidat {
                source_type: "stoc",
                source_id: id.to_string(),
                severity: if gata { "critic" } else { "avertisment" },
                title: if gata {
                    format!("{denumire} s-a terminat")
                } else {
                    format!("{denumire} e sub pragul minim")
                },
                body: Some(format!("Ai {stoc} {um}, pragul e {prag} {um}.")),
                due_at: None,
            }
        })
        .collect())
}

async fn regula_taskuri(pool: &SqlitePool) -> Result<Vec<Candidat>, sqlx::Error> {
    let zile = setting_i64(pool, "task_avertizare_zile", 3).await;
    let acum_txt = acum();
    let limita = (Local::now() + Duration::days(zile)).format(FMT).to_string();

    let randuri = sqlx::query(
        r#"SELECT id, title AS titlu, due_at
           FROM tasks
           WHERE status IN ('deschis', 'in_lucru')
             AND due_at IS NOT NULL
             AND due_at <= ?"#,
    )
    .bind(&limita)
    .fetch_all(pool)
    .await?;

    Ok(randuri
        .into_iter()
        .map(|r| {
            let id: i64 = r.get("id");
            let titlu: String = r.get("titlu");
            let due: String = r.get("due_at");
            let depasit = due < acum_txt;

            Candidat {
                source_type: "task",
                source_id: id.to_string(),
                severity: if depasit { "critic" } else { "avertisment" },
                title: if depasit {
                    format!("Termen depășit: {titlu}")
                } else {
                    format!("Se apropie termenul: {titlu}")
                },
                body: Some(format!("Termen: {}", &due[..16.min(due.len())])),
                due_at: Some(due),
            }
        })
        .collect())
}

/// Ziua curenta e o zi lucratoare, dupa setarea `productie_zile_active`?
/// Formatul e "1,2,3,4,5", cu 1 = luni ... 7 = duminica.
async fn zi_activa(pool: &SqlitePool, zi: NaiveDate) -> bool {
    use chrono::Datelike;
    let active = setting(pool, "productie_zile_active", "1,2,3,4,5").await;
    let nr = zi.weekday().number_from_monday().to_string();
    active.split(',').any(|x| x.trim() == nr)
}

async fn regula_productie(pool: &SqlitePool) -> Result<Vec<Candidat>, sqlx::Error> {
    if setting(pool, "productie_prompt_activ", "1").await != "1" {
        return Ok(vec![]);
    }

    let ora = setting(pool, "productie_ora_prompt", "15:00").await;
    let azi = Local::now().date_naive();
    let acum_txt = acum();
    let prag_azi = format!("{azi} {ora}:00");

    let mut out = Vec::new();

    // 1. Ziua de azi, dupa ora stabilita, daca e zi lucratoare si n-a fost notata.
    if acum_txt >= prag_azi && zi_activa(pool, azi).await {
        let notata: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM production_days WHERE prod_date = ?")
                .bind(azi.to_string())
                .fetch_one(pool)
                .await?;

        if notata == 0 {
            out.push(Candidat {
                source_type: "productie_zi",
                source_id: azi.to_string(),
                severity: "avertisment",
                title: "Notează producția de azi".to_string(),
                body: Some(
                    "Ce a ieșit din atelier astăzi? Dacă n-ai produs nimic, închide ziua din două click-uri."
                        .to_string(),
                ),
                due_at: Some(format!("{azi} 23:59:00")),
            });
        }
    }

    // 2. Zilele lucratoare din urma, ramase nenotate.
    let inapoi = setting_i64(pool, "productie_zile_restante", 7).await;
    let mut restante: Vec<String> = Vec::new();
    for i in 1..=inapoi {
        let zi = azi - Duration::days(i);
        if !zi_activa(pool, zi).await {
            continue;
        }
        let notata: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM production_days WHERE prod_date = ?")
                .bind(zi.to_string())
                .fetch_one(pool)
                .await?;
        if notata == 0 {
            restante.push(zi.to_string());
        }
    }

    if !restante.is_empty() {
        let n = restante.len();
        // Un singur `source_id` fix inseamna o singura alerta activa pentru
        // restante, al carei text se actualizeaza — nu una noua in fiecare zi.
        out.push(Candidat {
            source_type: "productie_restante",
            source_id: "restante".to_string(),
            severity: "info",
            title: if n == 1 {
                "O zi lucrătoare a rămas nenotată".to_string()
            } else {
                format!("{n} zile lucrătoare au rămas nenotate")
            },
            body: Some(format!("Cea mai veche: {}.", restante.last().unwrap())),
            due_at: None,
        });
    }

    Ok(out)
}

// ---------------------------------------------------------------------------
//  Scrierea alertelor
// ---------------------------------------------------------------------------

/// Inchide alertele active ale caror motiv a disparut.
///
/// Asa scade badge-ul singur cand marchezi scula ca reascutita sau bifezi
/// task-ul: utilizatorul nu inchide alerte de mana.
async fn rezolva_disparutele(
    pool: &SqlitePool,
    source_type: &str,
    active: &[String],
    momentul: &str,
) -> Result<(), sqlx::Error> {
    let mut q = String::from(
        "UPDATE alerts SET status='rezolvata', resolved_at=?
         WHERE status IN ('noua','vazuta','amanata') AND source_type=?",
    );
    if !active.is_empty() {
        q.push_str(" AND source_id NOT IN (");
        q.push_str(&vec!["?"; active.len()].join(","));
        q.push(')');
    }

    let mut query = sqlx::query(&q).bind(momentul).bind(source_type);
    for id in active {
        query = query.bind(id);
    }
    query.execute(pool).await?;
    Ok(())
}

/// Ruleaza toate regulile si intoarce alertele care trebuie anuntate acum.
pub async fn evaluate(pool: &SqlitePool) -> Result<Vec<DeAnuntat>, sqlx::Error> {
    let momentul = acum();

    let mut candidati = Vec::new();
    candidati.extend(regula_uzura(pool).await?);
    candidati.extend(regula_mentenanta(pool).await?);
    candidati.extend(regula_stoc(pool).await?);
    candidati.extend(regula_taskuri(pool).await?);
    candidati.extend(regula_productie(pool).await?);

    for c in &candidati {
        // Idempotenta: indexul unic partial pe (source_type, source_id) pentru
        // alertele active face ca a doua incercare sa fie ignorata in tacere.
        sqlx::query(
            "INSERT OR IGNORE INTO alerts
               (source_type, source_id, severity, title, body, due_at, status, first_raised_at)
             VALUES (?,?,?,?,?,?, 'noua', ?)",
        )
        .bind(c.source_type)
        .bind(&c.source_id)
        .bind(c.severity)
        .bind(&c.title)
        .bind(&c.body)
        .bind(&c.due_at)
        .bind(&momentul)
        .execute(pool)
        .await?;

        // Textul se reimprospateaza (procentul creste, numarul de zile scade).
        // Daca severitatea a crescut — 80% -> 100% — golim `last_notified_at`,
        // deci utilizatorul e anuntat din nou. O agravare merita o a doua vorba.
        sqlx::query(
            "UPDATE alerts
             SET title = ?, body = ?, due_at = ?,
                 last_notified_at = CASE WHEN severity <> ? THEN NULL ELSE last_notified_at END,
                 severity = ?
             WHERE source_type = ? AND source_id = ?
               AND status IN ('noua','vazuta','amanata')",
        )
        .bind(&c.title)
        .bind(&c.body)
        .bind(&c.due_at)
        .bind(c.severity)
        .bind(c.severity)
        .bind(c.source_type)
        .bind(&c.source_id)
        .execute(pool)
        .await?;
    }

    // Inchidem ce nu mai e de actualitate, pe fiecare fel de sursa in parte.
    for fel in [
        "uzura",
        "mentenanta",
        "stoc",
        "task",
        "productie_zi",
        "productie_restante",
    ] {
        let active: Vec<String> = candidati
            .iter()
            .filter(|c| c.source_type == fel)
            .map(|c| c.source_id.clone())
            .collect();
        rezolva_disparutele(pool, fel, &active, &momentul).await?;
    }

    // Amanarile expirate redevin active si vor fi anuntate din nou.
    sqlx::query(
        "UPDATE alerts SET status='noua', snooze_until=NULL, last_notified_at=NULL
         WHERE status='amanata' AND snooze_until IS NOT NULL AND snooze_until <= ?",
    )
    .bind(&momentul)
    .execute(pool)
    .await?;

    // Se anunta doar ce e nou sau reactivat — nu tot ce e activ. Fara asta,
    // aceeasi alerta ar suna la fiecare 15 minute pana la rezolvare.
    let de_anuntat = sqlx::query(
        "SELECT id, source_type, source_id, title, COALESCE(body,'') AS body FROM alerts
         WHERE status='noua' AND last_notified_at IS NULL
         ORDER BY CASE severity WHEN 'critic' THEN 0 WHEN 'avertisment' THEN 1 ELSE 2 END, id",
    )
    .fetch_all(pool)
    .await?;

    let mut out = Vec::new();
    for r in de_anuntat {
        let id: i64 = r.get("id");
        out.push(DeAnuntat {
            id,
            source_type: r.get("source_type"),
            source_id: r.get("source_id"),
            title: r.get("title"),
            body: r.get("body"),
        });
        sqlx::query("UPDATE alerts SET last_notified_at = ? WHERE id = ?")
            .bind(&momentul)
            .bind(id)
            .execute(pool)
            .await?;
    }

    Ok(out)
}

/// Cate alerte active sunt — numarul de pe iconita din bara de sistem.
pub async fn numar_active(pool: &SqlitePool) -> i64 {
    sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM alerts WHERE status IN ('noua','vazuta')",
    )
    .fetch_one(pool)
    .await
    .unwrap_or(0)
}
