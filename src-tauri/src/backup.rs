use chrono::Local;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, Runtime};

use crate::db;
use crate::imagini;
use crate::jurnal;

/// Cate copii pastram. Una pe zi inseamna aproape doua saptamani de istoric.
const PASTREAZA: usize = 14;

/// O copie de siguranta: arhiva noua sau fisierul `.db` din versiunile vechi.
/// Amandoua se rotesc dupa aceeasi regula, ca sa nu se adune la nesfarsit.
fn e_copie(p: &std::path::Path) -> bool {
    p.extension()
        .map(|x| x.eq_ignore_ascii_case("zip") || x.eq_ignore_ascii_case("db"))
        .unwrap_or(false)
}

pub fn director<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("nu pot afla directorul de configurare: {e}"))?
        .join("backup");
    fs::create_dir_all(&dir).map_err(|e| format!("nu pot crea directorul de backup: {e}"))?;
    Ok(dir)
}

/// Copiile existente, cele mai noi primele.
pub fn listeaza<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<(String, u64)>, String> {
    let dir = director(app)?;
    let mut out: Vec<(String, u64)> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter(|e| e_copie(&e.path()))
        .filter_map(|e| {
            let nume = e.file_name().to_string_lossy().to_string();
            let marime = e.metadata().ok()?.len();
            Some((nume, marime))
        })
        .collect();

    // numele contine data in format ISO, deci sortarea alfabetica descrescatoare
    // e si sortare cronologica
    out.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(out)
}

fn curata(dir: &PathBuf) {
    let Ok(citite) = fs::read_dir(dir) else {
        return;
    };
    let mut fisiere: Vec<PathBuf> = citite
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| e_copie(p))
        .collect();

    fisiere.sort();
    while fisiere.len() > PASTREAZA {
        let vechi = fisiere.remove(0);
        let _ = fs::remove_file(vechi);
    }
}

/// Face o copie de siguranta a bazei.
///
/// Foloseste `VACUUM INTO`, nu o copiere de fisier: baza ruleaza in mod WAL, iar
/// o copiere simpla in timpul folosirii ar putea prinde un fisier fara
/// modificarile din jurnal — adica un backup tacut corupt, cel mai rau fel.
/// `VACUUM INTO` produce un instantaneu consistent si compactat.
///
/// `manual = false` face cel mult o copie pe zi si o sare pe cea de azi daca
/// exista deja. `manual = true` creeaza mereu una noua, cu ora in nume.
///
/// Rezultatul e o arhiva `.zip` cu baza SI folderul de imagini. Copiile `.db`
/// din versiunile anterioare raman valabile si intra in aceeasi rotatie.
pub async fn fa_backup<R: Runtime>(app: &AppHandle<R>, manual: bool) -> Result<String, String> {
    let dir = director(app)?;

    let nume = if manual {
        format!("inventar-{}.zip", Local::now().format("%Y-%m-%d-%H%M%S"))
    } else {
        format!("inventar-{}.zip", Local::now().format("%Y-%m-%d"))
    };
    let tinta = dir.join(&nume);

    if tinta.exists() {
        if !manual {
            return Ok(nume); // copia de azi exista deja
        }
        let _ = fs::remove_file(&tinta);
    }

    // Instantaneul bazei se face intr-un fisier temporar, in afara folderului de
    // copii: altfel ar fi prins de rotatie ca si cum ar fi o copie de sine statatoare.
    let temp = std::env::temp_dir().join(format!("inventar-instantaneu-{}.db", std::process::id()));
    let _ = fs::remove_file(&temp);

    let pool = db::open_pool(app).await?;
    // `VACUUM INTO` nu accepta parametri legati, deci calea intra in text.
    // Ghilimelele simple din cale se dubleaza, ca sa nu rupa sintaxa.
    let cale = temp
        .to_string_lossy()
        .replace(char::from(39u8), "''");
    let rezultat = sqlx::query(&format!("VACUUM INTO '{cale}'"))
        .execute(&pool)
        .await;
    pool.close().await;
    rezultat.map_err(|e| format!("instantaneul bazei a esuat: {e}"))?;

    let scriere = impacheteaza(app, &temp, &tinta);
    let _ = fs::remove_file(&temp);
    scriere?;

    curata(&dir);
    Ok(nume)
}

/// Pune baza si folderul de imagini intr-o singura arhiva.
///
/// Copia acopera acum TOATE datele, nu doar baza. O copie care salveaza jumatate
/// din ce ai e mai periculoasa decat lipsa ei: iti da incredere exact in ziua in
/// care ai nevoie de ea.
fn impacheteaza<R: Runtime>(
    app: &AppHandle<R>,
    baza: &PathBuf,
    tinta: &PathBuf,
) -> Result<(), String> {
    let fisier = fs::File::create(tinta).map_err(|e| format!("nu pot crea arhiva: {e}"))?;
    let mut zip = zip::ZipWriter::new(fisier);
    let optiuni: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    zip.start_file("inventar.db", optiuni)
        .map_err(|e| format!("nu pot adauga baza in arhiva: {e}"))?;
    let continut = fs::read(baza).map_err(|e| format!("nu pot citi instantaneul: {e}"))?;
    zip.write_all(&continut)
        .map_err(|e| format!("nu pot scrie baza in arhiva: {e}"))?;

    let mut poze = 0usize;
    if let Ok(dir_img) = imagini::director(app) {
        if let Ok(intrari) = fs::read_dir(&dir_img) {
            for intrare in intrari.flatten() {
                let cale = intrare.path();
                if !cale.is_file() {
                    continue;
                }
                let nume = intrare.file_name().to_string_lossy().to_string();
                if zip.start_file(format!("imagini/{nume}"), optiuni).is_err() {
                    continue;
                }
                if let Ok(octeti) = fs::read(&cale) {
                    if zip.write_all(&octeti).is_ok() {
                        poze += 1;
                    }
                }
            }
        }
    }

    zip.finish().map_err(|e| format!("nu pot inchide arhiva: {e}"))?;
    jurnal::scrie(
        "backup",
        &format!("arhiva contine baza si {poze} fisiere de imagine"),
    );
    Ok(())
}

/// Bucla zilnica de backup. Prima rulare are loc la scurt timp dupa pornire,
/// ca sa existe o copie chiar daca aplicatia nu ramane deschisa mult.
pub fn porneste<R: Runtime>(app: AppHandle<R>) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(25)).await;
        loop {
            match fa_backup(&app, false).await {
                Ok(nume) => jurnal::scrie("backup", &format!("copie creata: {nume}")),
                Err(e) => jurnal::scrie("backup", &format!("a esuat: {e}")),
            }
            tokio::time::sleep(std::time::Duration::from_secs(24 * 3600)).await;
        }
    });
}

// ---------------------------------------------------------------------------
//  Comenzi pentru interfata
// ---------------------------------------------------------------------------

#[derive(serde::Serialize)]
pub struct Copie {
    nume: String,
    marime_kb: u64,
}

#[tauri::command]
pub fn listeaza_backupuri(app: AppHandle) -> Result<Vec<Copie>, String> {
    Ok(listeaza(&app)?
        .into_iter()
        .map(|(nume, marime)| Copie {
            nume,
            marime_kb: marime / 1024,
        })
        .collect())
}

#[tauri::command]
pub async fn backup_acum(app: AppHandle) -> Result<String, String> {
    fa_backup(&app, true).await
}

#[tauri::command]
pub fn deschide_folder_backup(app: AppHandle) -> Result<(), String> {
    let dir = director(&app)?;
    tauri_plugin_opener::open_path(dir.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| format!("nu pot deschide folderul: {e}"))
}

/// Calea folderului, pentru afisare in Setari.
#[tauri::command]
pub fn cale_backup(app: AppHandle) -> Result<String, String> {
    Ok(director(&app)?.to_string_lossy().to_string())
}

// ---------------------------------------------------------------------------
//  Export de fisiere (CSV)
// ---------------------------------------------------------------------------

/// Scrie un fisier in `Documente\Inventar Atelier\` si il deschide.
///
/// Fara dialog de salvare: un singur click, iar fisierul se deschide direct in
/// programul asociat (de obicei Excel). Locul e mereu acelasi, deci se si
/// gaseste usor a doua oara.
///
/// Continutul se scrie ca bytes, nu prin `write!`: CSV-ul incepe cu un BOM, iar
/// o rescriere a codificarii l-ar strica si diacriticele ar aparea gresit.
#[tauri::command]
pub fn exporta_fisier(app: AppHandle, nume: String, continut: String) -> Result<String, String> {
    // numele vine din interfata; taiem orice ar putea iesi din folder
    let nume = nume.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "-");

    let dir = app
        .path()
        .document_dir()
        .map_err(|e| format!("nu pot afla folderul Documente: {e}"))?
        .join("Inventar Atelier");
    fs::create_dir_all(&dir).map_err(|e| format!("nu pot crea folderul: {e}"))?;

    let cale = dir.join(&nume);
    fs::write(&cale, continut.as_bytes()).map_err(|e| format!("nu pot scrie fisierul: {e}"))?;

    let text = cale.to_string_lossy().to_string();
    let _ = tauri_plugin_opener::open_path(text.clone(), None::<&str>);
    Ok(text)
}
