//! Citirea antetului unui program de CNC.
//!
//! Fisierele tale sunt post-procesate din Fusion si isi declara scula in primele
//! linii, ca niste comentarii intre paranteze:
//!
//! ```text
//! (c1pe2GATA)
//! (T1 D=2.8 CR=0.75 - ZMIN=-21.5 - bullnose end mill)
//! ```
//!
//! Din cele 859 de fisiere masurate, 754 (88%) au antetul asta. Pentru ele nu
//! trebuie sa scrii nimic de mana: numele, scula, diametrul, raza la colt,
//! adancimea si turatia ies din cod.
//!
//! Toate cele 754 folosesc EXACT o scula. De aceea aici nu intoarcem o lista de
//! scule, ci una singura: asa arata realitatea, iar un model mai general ar
//! complica tot ce vine dupa, fara folos.
//!
//! Ce NU face modulul: nu valideaza G-code-ul si nu-l interpreteaza. Un catalog
//! nu e un simulator. Daca antetul nu se poate citi, spune asta limpede si
//! fisierul se pastreaza oricum — mai bine un rand incomplet decat un fisier
//! pierdut sau o ghiceala.

use serde::Serialize;

/// Cat citim din fisier ca sa gasim antetul.
///
/// Antetul e in primele linii, dar un program poate avea mai multe comentarii
/// de operatie pe parcurs, iar cele mai mari fisiere au 7 MB. Citim un cap de
/// 64 KB: acopera cu mult antetul si primele operatii, si nu ne costa nimic.
pub const CAP_OCTETI: usize = 64 * 1024;

/// Cat din cap ne uitam ca sa decidem daca fisierul e text sau binar.
const PROBA_BINAR: usize = 1024;

#[derive(Debug, Clone, Serialize, Default)]
pub struct Antet {
    /// `true` doar daca am gasit un antet de scula interpretabil
    pub citit: bool,
    /// numele declarat in primul comentariu, daca exista
    pub nume: Option<String>,
    pub scula_nr: Option<String>,
    pub scula_desc: Option<String>,
    pub scula_diam: Option<f64>,
    pub scula_raza: Option<f64>,
    pub z_min: Option<f64>,
    pub turatie: Option<i64>,
    /// numele operatiilor, in ordinea din fisier, legate cu " · "
    pub operatii: Option<String>,
    /// `true` cand fisierul nu e text — 53 din cele 150 de `.tap` sunt asa
    pub binar: bool,
    /// de ce n-a putut fi citit, in romana, pentru afisare
    pub motiv: Option<String>,
}

/// Fisierul e text sau octeti de-a valma?
///
/// Un octet nul nu apare niciodata in G-code, dar apare aproape sigur intr-un
/// fisier comprimat sau proprietar. Verificam si proportia de caractere
/// netiparibile, pentru cazurile fara nuluri.
fn pare_binar(cap: &[u8]) -> bool {
    let proba = &cap[..cap.len().min(PROBA_BINAR)];
    if proba.is_empty() {
        return false;
    }
    if proba.contains(&0) {
        return true;
    }
    let ciudate = proba
        .iter()
        .filter(|b| **b < 9 || (**b > 13 && **b < 32))
        .count();
    ciudate * 10 > proba.len()
}

/// Taie zecimala inutila: in fisiere apar si `D=3.` si `D=3`, aceeasi scula.
fn numar(text: &str) -> Option<f64> {
    text.trim().trim_end_matches('.').parse::<f64>().ok()
}

/// Scoate conținutul unui comentariu `(...)` de pe o linie care e doar comentariu.
fn comentariu(linie: &str) -> Option<&str> {
    let t = linie.trim();
    let miez = t.strip_prefix('(')?.strip_suffix(')')?;
    if miez.contains('(') || miez.contains(')') {
        return None;
    }
    Some(miez.trim())
}

/// Incearca sa interpreteze un comentariu ca antet de scula.
///
/// Formele intalnite in fisierele reale:
///   `T1 D=2.8 CR=0.75 - ZMIN=-21.5 - bullnose end mill`
///   `T19 D=14 CR=1 - bullnose end mill`          (fara ZMIN)
///   `T1 D=3. - BALL END MILL`                    (fara CR, majuscule)
fn ca_scula(miez: &str) -> Option<Antet> {
    let mut cuvinte = miez.split_whitespace();

    // trebuie sa inceapa cu Tnumar
    let t = cuvinte.next()?;
    let nr = t.strip_prefix('T').or_else(|| t.strip_prefix('t'))?;
    if nr.is_empty() || !nr.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }

    let mut a = Antet {
        citit: true,
        scula_nr: Some(t.to_uppercase()),
        ..Default::default()
    };

    // Restul se citeste pe bucati despartite de " - ": prima bucata tine
    // D= si CR=, bucata cu ZMIN= e optionala, ultima e descrierea sculei.
    let rest: String = cuvinte.collect::<Vec<_>>().join(" ");
    let mut descriere: Option<String> = None;

    for bucata in rest.split(" - ") {
        let b = bucata.trim();
        if b.is_empty() {
            continue;
        }
        let sus = b.to_uppercase();

        if sus.starts_with("ZMIN=") {
            a.z_min = numar(&b[5..]);
            continue;
        }
        if sus.starts_with("D=") || sus.starts_with("CR=") {
            for parte in b.split_whitespace() {
                let p = parte.to_uppercase();
                if let Some(v) = p.strip_prefix("D=") {
                    a.scula_diam = numar(v);
                } else if let Some(v) = p.strip_prefix("CR=") {
                    a.scula_raza = numar(v);
                }
            }
            continue;
        }
        // nu e nici dimensiune, nici adancime: e descrierea sculei
        descriere = Some(b.to_string());
    }

    // Fara diametru nu avem ce lega de inventar mai tarziu, deci nu socotim
    // antetul citit: un „T1" singur pe o linie nu spune nimic folositor.
    a.scula_diam?;
    a.scula_desc = descriere;
    Some(a)
}

/// Citeste antetul din capul unui fisier de program.
pub fn citeste(cap: &[u8]) -> Antet {
    if cap.is_empty() {
        return Antet {
            motiv: Some("fisierul e gol".into()),
            ..Default::default()
        };
    }

    if pare_binar(cap) {
        return Antet {
            binar: true,
            motiv: Some("fisierul nu e text, deci nu are antet de citit".into()),
            ..Default::default()
        };
    }

    // `from_utf8_lossy` si nu `from_utf8`: un singur octet strain dintr-un
    // comentariu cu diacritice n-are voie sa piarda tot antetul.
    let text = String::from_utf8_lossy(cap);

    let mut gasit: Option<Antet> = None;
    let mut nume: Option<String> = None;
    let mut operatii: Vec<String> = Vec::new();
    let mut turatie: Option<i64> = None;

    for linie in text.lines() {
        if let Some(miez) = comentariu(linie) {
            if miez.is_empty() {
                continue;
            }
            if let Some(a) = ca_scula(miez) {
                // prima scula gasita e scula programului; toate fisierele
                // masurate au exact una
                if gasit.is_none() {
                    gasit = Some(a);
                }
                continue;
            }
            // Comentariile de la inceput sunt banner-ul postului
            // („POST V1.4 - START Z HEIGHT"), nu numele programului.
            let banner = miez.to_uppercase().starts_with("POST ");
            if nume.is_none() && gasit.is_none() && !banner {
                nume = Some(miez.to_string());
            } else if !banner && !operatii.iter().any(|o| o == miez) {
                operatii.push(miez.to_string());
            }
            continue;
        }

        if turatie.is_none() {
            // prima turatie din fisier: `S5000 M3`
            for parte in linie.split_whitespace() {
                if let Some(v) = parte.strip_prefix('S').or_else(|| parte.strip_prefix('s')) {
                    if let Ok(n) = v.trim_end_matches('.').parse::<i64>() {
                        if n > 0 {
                            turatie = Some(n);
                        }
                    }
                    break;
                }
            }
        }
    }

    let mut a = gasit.unwrap_or(Antet {
        motiv: Some("n-am gasit antetul de sculă în primele linii".into()),
        ..Default::default()
    });
    a.nume = nume;
    a.turatie = turatie;
    if !operatii.is_empty() {
        // cateva operatii sunt de ajuns pentru identificare; lista intreaga ar
        // umple coloana degeaba
        operatii.truncate(8);
        a.operatii = Some(operatii.join(" · "));
    }
    a
}

/// Semnatura normalizata a sculei, cheia prin care se invata potrivirea cu
/// inventarul: `2.8 bullnose end mill`.
///
/// Normalizarea conteaza: in fisiere apar `D=3.` si `D=3`, `BALL END MILL` si
/// `ball end mill`. Fara ea, cele 48 de semnaturi distincte masurate s-ar
/// umfla degeaba, si ar trebui sa confirmi aceeasi potrivire de mai multe ori.
pub fn semnatura(diam: Option<f64>, desc: Option<&str>) -> Option<String> {
    let d = diam?;
    let desc = desc.unwrap_or("").trim().to_lowercase();
    let desc = desc.split_whitespace().collect::<Vec<_>>().join(" ");
    // numarul se scrie fara zerouri de sfarsit: 3 nu 3.0, dar 2.8 ramane 2.8
    let d_text = if (d.fract()).abs() < 1e-9 {
        format!("{}", d as i64)
    } else {
        format!("{d}")
    };
    Some(if desc.is_empty() {
        d_text
    } else {
        format!("{d_text} {desc}")
    })
}

/// Dialectul, dedus din extensie si din primele instrucțiuni.
///
/// Masurat: fisierele `.cnc` incep cu `G990 M48 G96 G805`, cele `.nc` cu
/// `(POST V1.4)` si `G21`. Sunt doua posturi, deci doua masini — iar numerotarea
/// sculelor difera si ea, `T1` la unele si `T19` la altele.
pub fn dialect(extensie: &str, cap: &[u8]) -> Option<String> {
    let ext = extensie.trim_start_matches('.').to_lowercase();
    if ext.is_empty() {
        return None;
    }
    let text = String::from_utf8_lossy(&cap[..cap.len().min(PROBA_BINAR)]).to_uppercase();
    // semnele dialectului au prioritate fata de extensie: un fisier redenumit
    // nu trebuie sa ne pacaleasca
    if text.contains("G990") || text.contains("G805") {
        return Some("cnc".into());
    }
    if text.contains("(POST ") {
        return Some("nc".into());
    }
    Some(ext)
}

#[cfg(test)]
mod teste {
    use super::*;

    const CNC: &str = "(c1pe2GATA)\n(T1 D=2.8 CR=0.75 - ZMIN=-21.5 - bullnose end mill)\n\nG90 G94 G40\nG990\nM48\n\n(2D Contour2)\nT1\nS5000 M3\n";
    const NC: &str = "%\n(POST V1.4 - START Z HEIGHT)\n(1deg5Corzi)\n(T19 D=14 CR=1 - bullnose end mill)\nG90 G94\nG17\nG21\nG0 Z200\n";

    #[test]
    fn citeste_antetul_cnc() {
        let a = citeste(CNC.as_bytes());
        assert!(a.citit);
        assert_eq!(a.nume.as_deref(), Some("c1pe2GATA"));
        assert_eq!(a.scula_nr.as_deref(), Some("T1"));
        assert_eq!(a.scula_diam, Some(2.8));
        assert_eq!(a.scula_raza, Some(0.75));
        assert_eq!(a.z_min, Some(-21.5));
        assert_eq!(a.scula_desc.as_deref(), Some("bullnose end mill"));
        assert_eq!(a.turatie, Some(5000));
        assert_eq!(a.operatii.as_deref(), Some("2D Contour2"));
    }

    #[test]
    fn citeste_antetul_nc_fara_zmin() {
        let a = citeste(NC.as_bytes());
        assert!(a.citit);
        // banner-ul postului nu are voie sa fie luat drept numele programului
        assert_eq!(a.nume.as_deref(), Some("1deg5Corzi"));
        assert_eq!(a.scula_nr.as_deref(), Some("T19"));
        assert_eq!(a.scula_diam, Some(14.0));
        assert_eq!(a.z_min, None);
    }

    #[test]
    fn zecimala_de_prisos_nu_schimba_scula() {
        let a = citeste("(x)\n(T1 D=3. - BALL END MILL)\n".as_bytes());
        assert_eq!(a.scula_diam, Some(3.0));
        assert_eq!(
            semnatura(a.scula_diam, a.scula_desc.as_deref()),
            semnatura(Some(3.0), Some("ball end mill"))
        );
    }

    #[test]
    fn semnatura_normalizeaza_scrierea() {
        assert_eq!(
            semnatura(Some(3.0), Some("BALL END MILL")).unwrap(),
            "3 ball end mill"
        );
        assert_eq!(
            semnatura(Some(2.8), Some("bullnose end mill")).unwrap(),
            "2.8 bullnose end mill"
        );
    }

    #[test]
    fn fisierul_binar_e_recunoscut() {
        let mut b = vec![0x1b, 0x5b, 0x00, 0x41];
        b.extend_from_slice(&[0xff; 200]);
        let a = citeste(&b);
        assert!(a.binar);
        assert!(!a.citit);
        assert!(a.motiv.is_some());
    }

    #[test]
    fn fisierul_fara_antet_nu_pretinde_ca_a_fost_citit() {
        let a = citeste("G90 G94\nG0 X0 Y0\nM30\n".as_bytes());
        assert!(!a.citit);
        assert!(!a.binar);
        assert!(a.motiv.is_some());
    }

    #[test]
    fn t_fara_diametru_nu_e_antet() {
        let a = citeste("(nume)\n(T1)\n(T1 - ceva)\n".as_bytes());
        assert!(!a.citit);
    }

    #[test]
    fn dialectul_se_ia_din_cod_nu_din_extensie() {
        assert_eq!(dialect(".txt", CNC.as_bytes()).as_deref(), Some("cnc"));
        assert_eq!(dialect(".txt", NC.as_bytes()).as_deref(), Some("nc"));
        assert_eq!(
            dialect(".tap", "G90\nG0 X0\n".as_bytes()).as_deref(),
            Some("tap")
        );
    }
}
