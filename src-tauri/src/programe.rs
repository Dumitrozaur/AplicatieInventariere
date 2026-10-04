//! Magazia de programe de CNC si importul din folderele de pe disc.
//!
//! De ce copiem fisierul in loc sa pastram doar calea: „verificat" trebuie sa
//! insemne *exact codul asta*. Daca am tine o cale, prima repostare din CAM peste
//! fisierul original ar face ca unda verde sa arate spre cod neverificat, fara
//! sa spuna nimeni nimic. Copia e inghetata, iar amprenta pastrata in baza
//! permite si verificarea inversa: s-a schimbat sursa de cand ai dat OK?
//!
//! Scanarea nu scrie nimic. Imporți dintr-un folder cu 122 de subfoldere si 859
//! de fisiere, dar din ele doar vreo 20 merita undă verde — deci pasul de citire
//! trebuie sa fie complet nevinovat, ca sa te poti uita liniștit.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime};

use crate::gcode;
use crate::jurnal;
use crate::traseu;

/// Extensiile socotite program de CNC. Masurat pe discul real: `.nc`, `.tap` si
/// `.cnc` acopera tot, dar le lasam si pe celelalte obisnuite, ca sa nu trebuiasca
/// o versiune nouă dacă schimbi post-procesorul.
const EXTENSII: &[&str] = &[
    "nc", "tap", "cnc", "gcode", "ngc", "mpf", "g", "eia", "ptp", "gc",
];

/// Cat de adanc coboara scanarea. Cel mai lung drum masurat are 11 niveluri
/// (`...\moarteFinala\thistime\finalTEst\cordarFinalV2\cordarFinalV3`), deci 12
/// lasa loc, dar opreste o cautare scapata de sub control.
const ADANCIME_MAXIMA: usize = 12;

/// Plafon de siguranta: un folder ales din greseala (de pilda rădăcina discului)
/// n-are voie sa blocheze aplicatia.
const FISIERE_MAXIME: usize = 6000;

pub fn director<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("nu pot afla directorul de configurare: {e}"))?
        .join("programe");
    fs::create_dir_all(&dir).map_err(|e| format!("nu pot crea folderul de programe: {e}"))?;
    Ok(dir)
}

#[derive(Serialize)]
pub struct Candidat {
    pub cale: String,
    pub nume_fisier: String,
    /// numele folderului imediat superior — de obicei spune mai mult decat numele
    /// fisierului („1PE2calus", „Coduri Bune")
    pub folder: String,
    /// calea folderului, ca sa poti filtra pe „doar din Coduri Bune"
    pub folder_cale: String,
    pub extensie: String,
    pub octeti: u64,
    pub modificat: String,
    pub amprenta: String,
    pub dialect: Option<String>,
    pub antet: gcode::Antet,
    pub semnatura: Option<String>,
}

fn e_program(cale: &Path) -> bool {
    cale.extension()
        .and_then(|e| e.to_str())
        .map(|e| EXTENSII.contains(&e.to_lowercase().as_str()))
        .unwrap_or(false)
}

/// Amprenta intregului fisier, citita pe bucati.
///
/// Pe bucati si nu dintr-o data: cel mai mare program masurat are 7 MB, iar un
/// folder intreg ajunge la 362 MB. N-are rost sa ținem tot in memorie.
fn amprenta(cale: &Path) -> Result<String, String> {
    let mut f = fs::File::open(cale).map_err(|e| format!("nu pot deschide fisierul: {e}"))?;
    let mut h = Sha256::new();
    let mut tampon = vec![0u8; 64 * 1024];
    loop {
        let n = f
            .read(&mut tampon)
            .map_err(|e| format!("nu pot citi fisierul: {e}"))?;
        if n == 0 {
            break;
        }
        h.update(&tampon[..n]);
    }
    Ok(format!("{:x}", h.finalize()))
}

fn cap_fisier(cale: &Path) -> Result<Vec<u8>, String> {
    let f = fs::File::open(cale).map_err(|e| format!("nu pot deschide fisierul: {e}"))?;
    let mut cap = Vec::new();
    f.take(gcode::CAP_OCTETI as u64)
        .read_to_end(&mut cap)
        .map_err(|e| format!("nu pot citi fisierul: {e}"))?;
    Ok(cap)
}

fn timp_local(m: &fs::Metadata) -> String {
    m.modified()
        .ok()
        .map(|t| {
            let dt: chrono::DateTime<chrono::Local> = t.into();
            dt.format("%Y-%m-%d %H:%M").to_string()
        })
        .unwrap_or_default()
}

fn aduna(dir: &Path, adancime: usize, out: &mut Vec<PathBuf>) {
    if adancime > ADANCIME_MAXIMA || out.len() >= FISIERE_MAXIME {
        return;
    }
    let Ok(randuri) = fs::read_dir(dir) else {
        // un folder fara drepturi de citire nu are voie sa opreasca scanarea
        return;
    };
    // Folderele se string separat, ca fisierele dintr-un folder sa stea
    // impreuna in rezultat — asa lista seamana cu ce vezi in explorator.
    let mut subfoldere = Vec::new();
    for rand in randuri.flatten() {
        let cale = rand.path();
        match rand.file_type() {
            Ok(t) if t.is_dir() => subfoldere.push(cale),
            Ok(t) if t.is_file() => {
                if e_program(&cale) && out.len() < FISIERE_MAXIME {
                    out.push(cale);
                }
            }
            _ => {}
        }
    }
    for s in subfoldere {
        aduna(&s, adancime + 1, out);
    }
}

#[derive(Serialize)]
pub struct Scanare {
    pub candidati: Vec<Candidat>,
    /// cate fisiere s-au gasit inainte de a lovi plafonul
    pub gasite: usize,
    pub plafon_atins: bool,
}

/// Citeste un folder, recursiv, si intoarce ce a gasit. **Nu scrie nimic.**
#[tauri::command]
pub async fn programe_scaneaza(cale: String) -> Result<Scanare, String> {
    let radacina = PathBuf::from(&cale);
    if !radacina.is_dir() {
        return Err(format!("„{cale}” nu e un folder"));
    }

    let mut fisiere = Vec::new();
    aduna(&radacina, 0, &mut fisiere);
    let gasite = fisiere.len();
    let plafon_atins = gasite >= FISIERE_MAXIME;

    let mut candidati = Vec::with_capacity(gasite);
    for f in &fisiere {
        let Ok(meta) = fs::metadata(f) else { continue };
        let cap = cap_fisier(f).unwrap_or_default();
        let ext = f
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let antet = gcode::citeste(&cap);
        let semn = gcode::semnatura(antet.scula_diam, antet.scula_desc.as_deref());
        // Amprenta cere citirea fisierului intreg; o facem oricum, pentru ca pe
        // ea se sprijina si recunoasterea duplicatelor (125 din 859 masurate)
        // si verificarea de mai tarziu a sursei.
        let Ok(amp) = amprenta(f) else { continue };

        candidati.push(Candidat {
            cale: f.to_string_lossy().to_string(),
            nume_fisier: f
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default(),
            folder: f
                .parent()
                .and_then(|p| p.file_name())
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default(),
            folder_cale: f
                .parent()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default(),
            dialect: gcode::dialect(&ext, &cap),
            extensie: ext,
            octeti: meta.len(),
            modificat: timp_local(&meta),
            amprenta: amp,
            antet,
            semnatura: semn,
        });
    }

    jurnal::scrie(
        "programe",
        &format!("scanat {cale}: {} fisiere citite", candidati.len()),
    );

    Ok(Scanare {
        candidati,
        gasite,
        plafon_atins,
    })
}

#[derive(Serialize)]
pub struct Importat {
    /// numele din magazie, cel care se scrie in baza
    pub fisier: String,
    pub amprenta: String,
    pub octeti: u64,
}

/// Copiaza un program in magazie si intoarce numele sub care a fost pus.
///
/// Numele din magazie se face din amprenta, nu din numele original: pe disc
/// exista `c1pe2GATA.cnc` in mai multe foldere, iar doua programe diferite cu
/// acelasi nume n-au voie sa se calce.
#[tauri::command]
pub async fn program_importa(app: AppHandle, cale: String) -> Result<Importat, String> {
    let sursa = PathBuf::from(&cale);
    if !sursa.is_file() {
        return Err(format!("nu gasesc fisierul „{cale}”"));
    }
    let meta = fs::metadata(&sursa).map_err(|e| format!("nu pot citi fisierul: {e}"))?;
    let amp = amprenta(&sursa)?;
    let ext = sursa
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("nc")
        .to_lowercase();
    let fisier = format!("{}.{}", &amp[..16], ext);

    let dir = director(&app)?;
    let destinatie = dir.join(&fisier);
    // Acelasi continut importat a doua oara nu se mai copiaza: fisierul din
    // magazie e identic, iar amprenta o dovedeste.
    if !destinatie.exists() {
        fs::copy(&sursa, &destinatie).map_err(|e| format!("nu pot copia programul: {e}"))?;
    }

    jurnal::scrie(
        "programe",
        &format!("importat {fisier} ({} KB) din {cale}", meta.len() / 1024),
    );

    Ok(Importat {
        fisier,
        amprenta: amp,
        octeti: meta.len(),
    })
}

/// Numele din magazie vine din baza, dar il curatam oricum de orice ar putea
/// scoate operatia din folder.
fn nume_curat(nume: &str) -> Result<(), String> {
    // 92 e codul barei oblice inverse; scrisa literal, ar fi doar o sursa de
    // greseli de scapare in unelte diferite
    if nume.is_empty()
        || nume.contains('/')
        || nume.contains(char::from(92u8))
        || nume.contains("..")
    {
        return Err("nume de fisier nepermis".into());
    }
    Ok(())
}

/// Sterge un program din magazie.
#[tauri::command]
pub fn program_fisier_sterge(app: AppHandle, fisier: String) -> Result<(), String> {
    nume_curat(&fisier)?;
    let _ = fs::remove_file(director(&app)?.join(&fisier));
    Ok(())
}

/// Primele linii din programul pastrat, pentru fisa lui.
///
/// Se citeste din magazie, nu de la calea originala: fisa trebuie sa arate codul
/// *verificat*, nu ce s-a intamplat sa fie pe disc astazi.
#[tauri::command]
pub fn program_cap(app: AppHandle, fisier: String, linii: usize) -> Result<String, String> {
    nume_curat(&fisier)?;
    let cap = cap_fisier(&director(&app)?.join(&fisier))?;
    let text = String::from_utf8_lossy(&cap);
    Ok(text
        .lines()
        .take(linii.min(400))
        .collect::<Vec<_>>()
        .join("\n"))
}

/// Copiaza programul din magazie intr-un folder ales — stick, folder partajat,
/// oriunde il ia mașina.
///
/// Fisierul pleaca cu **numele original**, nu cu cel din magazie: pe CNC trebuie
/// sa recunosti `c1pe2GATA.cnc`, nu o amprenta hexazecimala.
#[tauri::command]
pub async fn program_exporta(
    app: AppHandle,
    fisier: String,
    nume_original: String,
    destinatie: String,
    subfolder: Option<String>,
) -> Result<String, String> {
    nume_curat(&fisier)?;
    let sursa = director(&app)?.join(&fisier);
    if !sursa.is_file() {
        return Err("programul nu mai e in magazie".into());
    }

    let mut dir = PathBuf::from(&destinatie);
    if !dir.is_dir() {
        return Err(format!("„{destinatie}” nu e un folder"));
    }
    if let Some(s) = subfolder.filter(|s| !s.trim().is_empty()) {
        dir = dir.join(curata_nume_fisier(&s));
        fs::create_dir_all(&dir).map_err(|e| format!("nu pot crea folderul: {e}"))?;
    }

    let nume = curata_nume_fisier(&nume_original);
    let cale = dir.join(&nume);
    fs::copy(&sursa, &cale).map_err(|e| format!("nu pot copia programul: {e}"))?;

    let text = cale.to_string_lossy().to_string();
    jurnal::scrie("programe", &format!("exportat {fisier} la {text}"));
    Ok(text)
}

/// Taie din numele venit din baza caracterele pe care Windows nu le primeste.
fn curata_nume_fisier(nume: &str) -> String {
    let curat: String = nume
        .replace(['/', ':', '*', '?', '"', '<', '>', '|'], "-")
        .replace(char::from(92u8), "-")
        .trim()
        .to_string();
    if curat.is_empty() {
        "program".into()
    } else {
        curat
    }
}

/// Deschide in explorator folderul din care a venit programul.
///
/// Deschide *folderul*, nu fisierul: un dublu-clic pe un `.nc` poate porni un
/// editor sau, mai rau, un program care crede ca trebuie sa-l trimita undeva.
#[tauri::command]
pub fn program_deschide_sursa(cale: String) -> Result<(), String> {
    let p = PathBuf::from(&cale);
    let folder = if p.is_dir() {
        p
    } else {
        p.parent()
            .map(|x| x.to_path_buf())
            .ok_or_else(|| "calea n-are folder".to_string())?
    };
    if !folder.is_dir() {
        return Err(format!("folderul „{}” nu mai exista", folder.display()));
    }
    tauri_plugin_opener::open_path(folder.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| format!("nu pot deschide folderul: {e}"))
}

/// Deschide folderul magaziei, pentru Setari.
#[tauri::command]
pub fn programe_director(app: AppHandle) -> Result<String, String> {
    Ok(director(&app)?.to_string_lossy().to_string())
}

/// Citeste traseul sculei din programul pastrat in magazie.
///
/// Se citeste fisierul **intreg**, nu capul lui ca la antet: traseul e tot
/// programul. Cel mai mare din atelier are 3,2 MB, deci citirea si interpretarea
/// se fac in Rust, nu in interfata — altfel s-ar trimite megaocteti de text prin
/// punte, ca sa fie despicati in JavaScript.
///
/// Ce se intoarce e deja strans: miscarile colineare se string, arcele se desfac
/// in segmente, iar punctele de prisos dispar. Interfata primeste cateva mii de
/// numere, nu sute de mii.
#[tauri::command]
pub async fn program_traseu(app: AppHandle, fisier: String) -> Result<traseu::Traseu, String> {
    nume_curat(&fisier)?;
    let cale = director(&app)?.join(&fisier);
    let octeti = fs::read(&cale).map_err(|e| format!("nu pot citi programul: {e}"))?;

    // `from_utf8_lossy`: un octet strain dintr-un comentariu cu diacritice n-are
    // voie sa impiedice desenarea intregului traseu.
    let text = String::from_utf8_lossy(&octeti);
    let t = traseu::citeste(&text);

    jurnal::scrie(
        "programe",
        &format!(
            "traseu {fisier}: {} linii, {} puncte, {} drumuri{}",
            t.linii,
            t.puncte,
            t.drumuri.len(),
            if t.trunchiat { " (trunchiat)" } else { "" }
        ),
    );
    Ok(t)
}

#[cfg(test)]
mod teste {
    use super::*;

    #[test]
    fn recunoaste_extensiile_de_program() {
        assert!(e_program(Path::new("a/b/c1pe2GATA.cnc")));
        assert!(e_program(Path::new("x.NC")));
        assert!(e_program(Path::new("x.Tap")));
        assert!(!e_program(Path::new("x.f3d")));
        assert!(!e_program(Path::new("x.jpg")));
        assert!(!e_program(Path::new("fara-extensie")));
    }

    #[test]
    fn numele_de_fisier_nu_poate_iesi_din_folder() {
        assert!(nume_curat("abc123.nc").is_ok());
        assert!(nume_curat("../abc.nc").is_err());
        assert!(nume_curat("a/b.nc").is_err());
        assert!(nume_curat("").is_err());
        let cu_bara = format!("a{}b.nc", char::from(92u8));
        assert!(nume_curat(&cu_bara).is_err());
    }

    #[test]
    fn numele_exportat_se_curata() {
        assert_eq!(curata_nume_fisier("c1pe2GATA.cnc"), "c1pe2GATA.cnc");
        assert_eq!(curata_nume_fisier("a:b*c?.nc"), "a-b-c-.nc");
        assert_eq!(curata_nume_fisier("   "), "program");
    }
}
