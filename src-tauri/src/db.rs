use sqlx::sqlite::{SqliteConnectOptions, SqlitePool, SqlitePoolOptions};
use std::path::PathBuf;
use tauri::{AppHandle, Manager, Runtime};

/// Numele fisierului, acelasi cu cel folosit de tauri-plugin-sql din interfata.
pub const DB_FILE: &str = "inventar.db";

/// Calea catre baza de date.
///
/// tauri-plugin-sql pune fisierul in directorul de configurare al aplicatiei
/// (`%APPDATA%\ro.atelier.inventar\` pe Windows). Procesul de fundal trebuie sa
/// deschida EXACT acelasi fisier, altfel ar lucra pe o baza goala paralela.
pub fn db_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("nu pot afla directorul de configurare: {e}"))?;
    Ok(dir.join(DB_FILE))
}

/// Deschide o conexiune proprie pentru procesul de fundal.
///
/// `create_if_missing(false)` e intentionat: schema o creeaza migrarile din
/// interfata. Daca fisierul inca nu exista (prima pornire, inainte sa se fi
/// deschis vreodata fereastra), functia esueaza, iar scheduler-ul reincearca
/// mai tarziu in loc sa creeze o baza goala fara tabele.
pub async fn open_pool<R: Runtime>(app: &AppHandle<R>) -> Result<SqlitePool, String> {
    let path = db_path(app)?;
    if !path.exists() {
        return Err("baza de date nu exista inca".into());
    }

    let opts = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(false)
        .foreign_keys(true);

    SqlitePoolOptions::new()
        // Doua conexiuni sunt destule: motorul ruleaza o data la 15 minute.
        // Baza e in mod WAL, deci cititorii nu se blocheaza intre ei.
        .max_connections(2)
        .connect_with(opts)
        .await
        .map_err(|e| format!("nu pot deschide baza: {e}"))
}

/// Citeste o valoare din tabela `settings`, cu valoare implicita la lipsa.
pub async fn setting(pool: &SqlitePool, key: &str, implicit: &str) -> String {
    sqlx::query_scalar::<_, String>("SELECT value FROM settings WHERE key = ?")
        .bind(key)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
        .unwrap_or_else(|| implicit.to_string())
}

pub async fn setting_f64(pool: &SqlitePool, key: &str, implicit: f64) -> f64 {
    setting(pool, key, "").await.parse().unwrap_or(implicit)
}

pub async fn setting_i64(pool: &SqlitePool, key: &str, implicit: i64) -> i64 {
    setting(pool, key, "").await.parse().unwrap_or(implicit)
}

/// Verifica daca schema e gata (migrarile au rulat).
pub async fn schema_gata(pool: &SqlitePool) -> bool {
    sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='alerts'",
    )
    .fetch_one(pool)
    .await
    .map(|n| n > 0)
    .unwrap_or(false)
}
