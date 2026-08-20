//! Jurnalul procesului de fundal.
//!
//! De ce exista: pana acum, motorul de alerte scria erorile pe `stderr`. Cand
//! aplicatia e pornita normal — dintr-o scurtatura, nu dintr-un terminal —
//! `stderr` nu se vede nicaieri. Rezultatul a fost bug-ul 002: motorul s-a oprit
//! si nimeni n-a aflat, fiindca nu exista nicio urma.
//!
//! Regula pe care o impune modulul asta: **orice se intampla in fundal lasa o
//! urma pe disc.** Un proces care lucreaza nesupravegheat si nu raporteaza nimic
//! e imposibil de reparat cand se strica.
//!
//! Calea se retine intr-un `OnceLock`, nu se cere de fiecare data de la Tauri,
//! ca sa poata fi folosita si din carligul de panica — unde nu avem `AppHandle`.

use chrono::Local;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::OnceLock;

static CALE: OnceLock<PathBuf> = OnceLock::new();

/// Peste dimensiunea asta, jurnalul se taie la jumatate. Nu vrem un fisier care
/// creste la nesfarsit pe calculatorul cuiva care tine aplicatia pornita luni.
const MAX_OCTETI: u64 = 512 * 1024;

pub fn initializeaza(dir: PathBuf) {
    let _ = fs::create_dir_all(&dir);
    let _ = CALE.set(dir.join("jurnal.log"));
}

fn cale_interna() -> Option<PathBuf> {
    CALE.get().cloned()
}

/// Calea jurnalului, pentru afisare in Setari.
#[tauri::command]
pub fn jurnal_cale() -> String {
    cale_interna()
        .map(|c| c.to_string_lossy().to_string())
        .unwrap_or_else(|| "jurnalul nu e initializat".into())
}

/// Taie jumatatea veche cand fisierul depaseste limita.
fn taie_daca_e_nevoie(cale: &PathBuf) {
    let Ok(meta) = fs::metadata(cale) else { return };
    if meta.len() <= MAX_OCTETI {
        return;
    }
    let Ok(continut) = fs::read_to_string(cale) else { return };
    let linii: Vec<&str> = continut.lines().collect();
    let de_la = linii.len() / 2;
    let pastrat = linii[de_la..].join("\n");
    let _ = fs::write(cale, format!("[jurnal scurtat]\n{pastrat}\n"));
}

/// Scrie un rand in jurnal. Nu esueaza niciodata zgomotos: daca nu se poate
/// scrie, se pierde randul — dar nu se opreste procesul din cauza asta.
pub fn scrie(sursa: &str, mesaj: &str) {
    let linie = format!(
        "{}  [{}]  {}",
        Local::now().format("%Y-%m-%d %H:%M:%S"),
        sursa,
        mesaj
    );

    // si pe stderr, ca sa se vada in `npm run tauri dev`
    eprintln!("{linie}");

    let Some(cale) = CALE.get() else { return };
    taie_daca_e_nevoie(cale);
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(cale) {
        let _ = writeln!(f, "{linie}");
    }
}

/// Prinde panicile de oriunde din aplicatie si le scrie in jurnal.
///
/// O panica intr-un task de fundal nu opreste aplicatia — omoara doar acel task,
/// in tacere. Exact asa poate sa dispara motorul de alerte fara niciun semn.
pub fn prinde_panicile() {
    let anterior = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let unde = info
            .location()
            .map(|l| format!("{}:{}", l.file(), l.line()))
            .unwrap_or_else(|| "loc necunoscut".into());
        scrie("PANICA", &format!("{info} la {unde}"));
        anterior(info);
    }));
}

// ---------------------------------------------------------------------------
//  Comenzi pentru interfata
// ---------------------------------------------------------------------------

/// Ultimele randuri din jurnal, cele mai noi primele.
#[tauri::command]
pub fn jurnal_citeste(limita: Option<usize>) -> Result<Vec<String>, String> {
    let Some(cale) = CALE.get() else {
        return Ok(vec![]);
    };
    if !cale.exists() {
        return Ok(vec![]);
    }
    let continut = fs::read_to_string(cale).map_err(|e| format!("nu pot citi jurnalul: {e}"))?;
    let mut linii: Vec<String> = continut.lines().map(|s| s.to_string()).collect();
    linii.reverse();
    linii.truncate(limita.unwrap_or(200));
    Ok(linii)
}

#[tauri::command]
pub fn jurnal_deschide() -> Result<(), String> {
    let Some(cale) = CALE.get() else {
        return Err("jurnalul nu e initializat".into());
    };
    tauri_plugin_opener::open_path(cale.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| format!("nu pot deschide jurnalul: {e}"))
}
