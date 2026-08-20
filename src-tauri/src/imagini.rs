//! Pozele articolelor din inventar.
//!
//! Fisierele stau pe disc, in `%APPDATA%/ro.atelier.inventar/imagini/`, iar in
//! baza de date se retine doar numele. Trei motive:
//!
//!  * baza ramane mica, deci copia zilnica ramane rapida;
//!  * o cale absoluta s-ar rupe la mutarea pe alt calculator;
//!  * pozele intra oricum in arhiva de backup, alaturi de baza.
//!
//! Fiecare poza se salveaza in doua marimi: una mare pentru fisa articolului si
//! una mica pentru liste. Fara varianta mica, un ecran cu 25 de articole ar
//! decoda 25 de imagini de cateva megaocteti fiecare, degeaba.

use image::codecs::jpeg::JpegEncoder;
use image::ImageReader;
use std::fs;
use std::io::Cursor;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, Runtime};

use crate::jurnal;

/// Latura maxima a pozei pastrate. O poza de telefon are 4000 px si cateva
/// megaocteti; la 1400 px nu se vede diferenta pe ecran, dar ocupa de zece ori
/// mai putin.
const LATURA_MARE: u32 = 1400;
const LATURA_MICA: u32 = 320;

const CALITATE_MARE: u8 = 82;
const CALITATE_MICA: u8 = 78;

pub fn director<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("nu pot afla directorul de configurare: {e}"))?
        .join("imagini");
    fs::create_dir_all(&dir).map_err(|e| format!("nu pot crea folderul de imagini: {e}"))?;
    Ok(dir)
}

/// Numele variantei mici, dedus din cel al variantei mari.
pub fn nume_mic(nume: &str) -> String {
    match nume.rsplit_once('.') {
        Some((baza, ext)) => format!("{baza}_mic.{ext}"),
        None => format!("{nume}_mic"),
    }
}

fn codifica(img: &image::DynamicImage, calitate: u8) -> Result<Vec<u8>, String> {
    let mut iesire = Vec::new();
    let mut enc = JpegEncoder::new_with_quality(Cursor::new(&mut iesire), calitate);
    // JPEG nu are canal de transparenta; conversia la RGB e obligatorie, altfel
    // codificarea esueaza pentru orice PNG cu fundal transparent.
    enc.encode_image(&img.to_rgb8())
        .map_err(|e| format!("nu pot codifica poza: {e}"))?;
    Ok(iesire)
}

/// Salveaza o poza primita din interfata si intoarce numele fisierului.
#[tauri::command]
pub async fn imagine_salveaza(app: AppHandle, continut: Vec<u8>) -> Result<String, String> {
    if continut.is_empty() {
        return Err("fisierul e gol".into());
    }

    let citire = ImageReader::new(Cursor::new(&continut))
        .with_guessed_format()
        .map_err(|e| format!("nu pot citi fisierul: {e}"))?;

    let mut decodor = citire
        .into_decoder()
        .map_err(|e| format!("format de imagine nerecunoscut: {e}"))?;

    // Pozele de telefon sunt aproape mereu salvate „culcat", cu un marcaj EXIF
    // care spune cum trebuie rotite. Fara pasul asta ar aparea intoarse.
    let orientare = image::ImageDecoder::orientation(&mut decodor)
        .unwrap_or(image::metadata::Orientation::NoTransforms);

    let mut img = image::DynamicImage::from_decoder(decodor)
        .map_err(|e| format!("nu pot decoda poza: {e}"))?;
    img.apply_orientation(orientare);

    let dir = director(&app)?;
    let marca = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let nume = format!("{marca:x}.jpg");

    let mare = img.resize(LATURA_MARE, LATURA_MARE, image::imageops::FilterType::Lanczos3);
    fs::write(dir.join(&nume), codifica(&mare, CALITATE_MARE)?)
        .map_err(|e| format!("nu pot scrie poza: {e}"))?;

    let mic = img.resize(LATURA_MICA, LATURA_MICA, image::imageops::FilterType::Lanczos3);
    fs::write(dir.join(nume_mic(&nume)), codifica(&mic, CALITATE_MICA)?)
        .map_err(|e| format!("nu pot scrie miniatura: {e}"))?;

    jurnal::scrie(
        "imagini",
        &format!(
            "salvata {nume} ({} KB din {} KB)",
            fs::metadata(dir.join(&nume)).map(|m| m.len() / 1024).unwrap_or(0),
            continut.len() / 1024
        ),
    );

    Ok(nume)
}

/// Sterge o poza si miniatura ei. Numele vine din baza, dar il curatam oricum
/// de orice ar putea iesi din folder.
#[tauri::command]
pub fn imagine_sterge(app: AppHandle, nume: String) -> Result<(), String> {
    // 92 e codul barei oblice inverse; scrisa literal aici, ar fi doar
    // o sursa de greseli de scapare in unelte diferite
    if nume.contains('/') || nume.contains(char::from(92u8)) || nume.contains("..") {
        return Err("nume de fisier nepermis".into());
    }
    let dir = director(&app)?;
    let _ = fs::remove_file(dir.join(&nume));
    let _ = fs::remove_file(dir.join(nume_mic(&nume)));
    Ok(())
}

/// Calea absoluta a folderului, pentru ca interfata sa poata construi adresele
/// prin protocolul de fisiere al lui Tauri.
#[tauri::command]
pub fn imagini_director(app: AppHandle) -> Result<String, String> {
    Ok(director(&app)?.to_string_lossy().to_string())
}
