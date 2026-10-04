//! Traseul sculei, citit din G-code.
//!
//! Modulul `gcode` citeste antetul: cateva linii, din capul fisierului. Aici se
//! parcurge **fisierul intreg**, pentru ca traseul e tot fisierul. Cel mai mare
//! program din atelier are 3,2 MB, adica de ordinul a o suta de mii de miscari.
//!
//! ## Ce interpreteaza, si ce nu
//!
//! Doar atat cat trebuie ca sa desenezi drumul: `G0` repede, `G1` in avans,
//! `G2`/`G3` arce, planul activ, milimetri sau toli, coordonate absolute sau
//! relative. Restul codurilor **se trec cu vederea in liniste**.
//!
//! Asta nu e lene, e singura purtare folositoare. In fisierele din atelier apar
//! `G990`, `M48`, `G96`, `G71`, `G805`, `G52 L1`, `G46`, `G47` — coduri ale
//! controlerului, nu ale standardului. Un interpretor care se opreste la primul
//! cod necunoscut n-ar porni niciodata pe programele reale. Iar aici greseala
//! costa putin: desenam o previzualizare, nu conducem o masina.
//!
//! ## Ce NU e modulul asta
//!
//! Nu e un simulator de masina si nu valideaza programul. Nu stie de scule, de
//! compensari, de limitele axelor sau de coliziuni. Spune doar: pe unde a trecut
//! varful sculei, in ce ordine, si cat de adanc.

use serde::Serialize;

/// Cat de departe de linia dintre vecinii lui poate sta un punct ca sa fie
/// aruncat, in milimetri.
///
/// La 0,01 mm nu se vede nicio diferenta pe ecran, dar sirurile lungi de miscari
/// colineare — pe care le produce orice strategie de suprafata — se string de
/// cateva ori. Fara pasul asta, cele 3,2 MB ar ajunge in interfata ca sute de mii
/// de puncte, degeaba.
const TOLERANTA: f32 = 0.01;

/// Eroarea maxima a coardei la desfacerea unui arc in segmente, in milimetri.
const TOLERANTA_ARC: f64 = 0.02;

/// Cate puncte se trimit cel mult in interfata.
///
/// Un plafon e necesar: un program patologic n-are voie sa umple memoria
/// ferestrei. Cand se atinge, desenul se opreste si spune cinstit ca e trunchiat,
/// in loc sa taca.
const PUNCTE_MAXIME: usize = 400_000;

#[derive(Debug, Clone, Copy, PartialEq)]
struct Punct {
    x: f64,
    y: f64,
    z: f64,
}

/// Un drum neintrerupt al sculei, de acelasi fel.
#[derive(Serialize)]
pub struct Drum {
    /// `true` = deplasare rapida (`G0`), fara taiere
    pub rapid: bool,
    /// coordonatele, inlantuite: x, y, z, x, y, z…
    ///
    /// Inlantuite si nu obiecte `{x,y,z}`: la zeci de mii de puncte, numele
    /// repetate ar fi mai grele decat numerele.
    pub pts: Vec<f32>,
}

#[derive(Serialize, Default, Clone, Copy)]
pub struct Limite {
    pub x_min: f32,
    pub x_max: f32,
    pub y_min: f32,
    pub y_max: f32,
    pub z_min: f32,
    pub z_max: f32,
}

#[derive(Serialize)]
pub struct Traseu {
    pub drumuri: Vec<Drum>,
    pub limite: Limite,
    /// cate puncte s-au trimis, dupa strangere
    pub puncte: usize,
    /// cate linii de cod s-au citit
    pub linii: usize,
    /// cate miscari de taiere s-au gasit (`G1`, `G2`, `G3`)
    pub taieri: usize,
    /// `true` cand s-a atins plafonul si desenul e incomplet
    pub trunchiat: bool,
    /// in toli, nu in milimetri (`G20`) — se converteste, dar merita spus
    pub toli: bool,
    /// coduri intalnite si trecute cu vederea, pentru afisare
    pub ignorate: Vec<String>,
}

// ---------------------------------------------------------------------------
//  Strangerea drumului
// ---------------------------------------------------------------------------

struct Constructor {
    drumuri: Vec<Drum>,
    curent: Vec<Punct>,
    rapid_curent: bool,
    total: usize,
    trunchiat: bool,
}

/// Distanta de la `p` la linia `a`–`b`, in spatiu.
///
/// Se foloseste ca sa afle daca `p` sta practic pe linia dintre vecinii lui,
/// deci dacă poate fi aruncat fara sa se schimbe desenul.
fn distanta_la_linie(a: Punct, b: Punct, p: Punct) -> f64 {
    let (ux, uy, uz) = (b.x - a.x, b.y - a.y, b.z - a.z);
    let lung2 = ux * ux + uy * uy + uz * uz;
    if lung2 < 1e-12 {
        let (dx, dy, dz) = (p.x - a.x, p.y - a.y, p.z - a.z);
        return (dx * dx + dy * dy + dz * dz).sqrt();
    }
    // produsul vectorial impartit la lungime da inaltimea triunghiului
    let (vx, vy, vz) = (p.x - a.x, p.y - a.y, p.z - a.z);
    let (cx, cy, cz) = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    ((cx * cx + cy * cy + cz * cz) / lung2).sqrt()
}

impl Constructor {
    fn nou() -> Self {
        Self {
            drumuri: Vec::new(),
            curent: Vec::new(),
            rapid_curent: true,
            total: 0,
            trunchiat: false,
        }
    }

    /// Adauga un punct, aruncandu-l pe cel dinainte daca a devenit de prisos.
    ///
    /// Filtrul lucreaza din mers, cu trei puncte: daca mijlocul sta pe linia
    /// dintre capete, dispare. Aplicat la fiecare pas, strange un sir intreg de
    /// miscari colineare intr-un singur segment, fara sa tina tot drumul in
    /// memorie ca sa-l simplifice la final.
    fn adauga(&mut self, p: Punct) {
        if let Some(ultim) = self.curent.last() {
            if *ultim == p {
                return; // miscare pe loc: nu are ce desena
            }
        }
        if self.total >= PUNCTE_MAXIME {
            self.trunchiat = true;
            return;
        }
        let n = self.curent.len();
        if n >= 2 {
            let a = self.curent[n - 2];
            let b = self.curent[n - 1];
            if distanta_la_linie(a, b, p) < TOLERANTA as f64 {
                self.curent.pop();
                self.total -= 1;
            }
        }
        self.curent.push(p);
        self.total += 1;
    }

    /// Schimba felul miscarii, inchizand drumul de pana acum.
    ///
    /// Punctul de legatura se pastreaza in ambele drumuri: altfel ar aparea o
    /// gaura intre deplasarea rapida si taierea care o urmeaza.
    fn fel(&mut self, rapid: bool, de_la: Option<Punct>) {
        if rapid == self.rapid_curent {
            return;
        }
        self.inchide();
        self.rapid_curent = rapid;
        if let Some(p) = de_la {
            self.curent.push(p);
            self.total += 1;
        }
    }

    fn inchide(&mut self) {
        if self.curent.len() >= 2 {
            let mut pts = Vec::with_capacity(self.curent.len() * 3);
            for p in &self.curent {
                pts.push(p.x as f32);
                pts.push(p.y as f32);
                pts.push(p.z as f32);
            }
            self.drumuri.push(Drum {
                rapid: self.rapid_curent,
                pts,
            });
        }
        self.curent.clear();
    }
}

// ---------------------------------------------------------------------------
//  Citirea codului
// ---------------------------------------------------------------------------

/// Taie comentariile: `(…)` oriunde pe linie, si `;` pana la capat.
fn fara_comentarii(linie: &str) -> String {
    let mut out = String::with_capacity(linie.len());
    let mut adancime = 0u32;
    for c in linie.chars() {
        match c {
            '(' => adancime += 1,
            ')' => adancime = adancime.saturating_sub(1),
            ';' if adancime == 0 => break,
            _ if adancime == 0 => out.push(c),
            _ => {}
        }
    }
    out
}

/// Desface un arc in segmente scurte.
///
/// Numarul de segmente iese din raza si din unghi, ca eroarea coardei sa stea
/// sub `TOLERANTA_ARC`. Un arc mare primeste deci mai multe segmente decat unul
/// mic — altfel cercurile mari ar arata ca poligoane.
#[allow(clippy::too_many_arguments)]
fn desfa_arc(
    c: &mut Constructor,
    de_la: Punct,
    la: Punct,
    centru: (f64, f64),
    sens_orar: bool,
    plan: u8,
) {
    // in planul activ, cele doua axe care se rotesc si cea care urca liniar
    let (a0, b0, a1, b1, h0, h1) = match plan {
        18 => (de_la.x, de_la.z, la.x, la.z, de_la.y, la.y), // G18 XZ
        19 => (de_la.y, de_la.z, la.y, la.z, de_la.x, la.x), // G19 YZ
        _ => (de_la.x, de_la.y, la.x, la.y, de_la.z, la.z),  // G17 XY
    };
    let (ca, cb) = centru;
    let raza = ((a0 - ca).powi(2) + (b0 - cb).powi(2)).sqrt();
    if !raza.is_finite() || raza < 1e-9 {
        c.adauga(la);
        return;
    }

    let u0 = (b0 - cb).atan2(a0 - ca);
    let u1 = (b1 - cb).atan2(a1 - ca);
    let mut delta = u1 - u0;
    // Un arc inchis complet are capetele in acelasi punct, deci delta iese zero;
    // in G-code asta inseamna cerc intreg, nu „nicio miscare".
    const TAU: f64 = std::f64::consts::TAU;
    if sens_orar {
        while delta >= 0.0 {
            delta -= TAU;
        }
    } else {
        while delta <= 0.0 {
            delta += TAU;
        }
    }

    // unghiul la care coarda se abate de raza cu cel mult toleranta
    let pas = if raza > TOLERANTA_ARC {
        2.0 * (1.0 - TOLERANTA_ARC / raza).clamp(-1.0, 1.0).acos()
    } else {
        TAU / 8.0
    };
    let n = ((delta.abs() / pas).ceil() as usize).clamp(2, 2048);

    for i in 1..=n {
        let t = i as f64 / n as f64;
        let u = u0 + delta * t;
        let (pa, pb) = (ca + raza * u.cos(), cb + raza * u.sin());
        let h = h0 + (h1 - h0) * t;
        c.adauga(match plan {
            18 => Punct { x: pa, y: h, z: pb },
            19 => Punct { x: h, y: pa, z: pb },
            _ => Punct { x: pa, y: pb, z: h },
        });
    }
}

/// Citeste tot programul si intoarce traseul sculei.
pub fn citeste(text: &str) -> Traseu {
    let mut c = Constructor::nou();
    let mut poz = Punct {
        x: 0.0,
        y: 0.0,
        z: 0.0,
    };

    // Pozitia de pornire nu se cunoaste pana la prima comanda cu coordonate.
    // Pana atunci NU desenam nimic: un punct (0,0,0) presupus de noi ar intra in
    // limite si ar minti despre dimensiunea semifabricatului. S-a vazut pe un
    // program real, care nu coboara niciodata sub Z=0 dar raporta z_min = 0.
    let mut pornit = false;
    let mut mod_miscare: u8 = 0; // G0/G1/G2/G3, modal
    let mut absolut = true; // G90
    let mut plan: u8 = 17; // G17
    let mut scara = 1.0f64; // G21 milimetri
    let mut toli = false;
    let mut linii = 0usize;
    let mut taieri = 0usize;
    let mut ignorate: std::collections::BTreeSet<String> = Default::default();

    for linie_bruta in text.lines() {
        linii += 1;
        let linie = fara_comentarii(linie_bruta);
        if linie.trim().is_empty() {
            continue;
        }

        let mut tinta = poz;
        let mut i: Option<f64> = None;
        let mut j: Option<f64> = None;
        let mut k: Option<f64> = None;
        let mut raza_r: Option<f64> = None;
        let mut are_miscare = false;
        let mut mod_pe_linie: Option<u8> = None;

        // Cuvintele se citesc ca literă + numar. `G52 L1` sau `G805` ies de aici
        // fara sa pateasca nimic: litera nu e de miscare, codul nu e cunoscut.
        let mut caractere = linie.chars().peekable();
        while let Some(ch) = caractere.next() {
            let litera = ch.to_ascii_uppercase();
            if !litera.is_ascii_alphabetic() {
                continue;
            }
            let mut numar = String::new();
            while let Some(&c2) = caractere.peek() {
                if c2.is_ascii_digit() || c2 == '.' || c2 == '-' || c2 == '+' {
                    numar.push(c2);
                    caractere.next();
                } else if c2 == ' ' && numar.is_empty() {
                    caractere.next(); // „X 10" e tot X10
                } else {
                    break;
                }
            }
            let Ok(v) = numar.trim_end_matches('.').parse::<f64>() else {
                continue;
            };

            match litera {
                'G' => {
                    let g = v as i64;
                    match g {
                        0..=3 => {
                            mod_pe_linie = Some(g as u8);
                            mod_miscare = g as u8;
                        }
                        17 | 18 | 19 => plan = g as u8,
                        20 => {
                            scara = 25.4;
                            toli = true;
                        }
                        21 => {
                            scara = 1.0;
                            toli = false;
                        }
                        90 => absolut = true,
                        91 => absolut = false,
                        _ => {
                            if ignorate.len() < 24 {
                                ignorate.insert(format!("G{g}"));
                            }
                        }
                    }
                }
                'M' => {
                    if ignorate.len() < 24 {
                        ignorate.insert(format!("M{}", v as i64));
                    }
                }
                'X' | 'Y' | 'Z' => {
                    let val = v * scara;
                    let (vechi, nou) = match litera {
                        'X' => (poz.x, &mut tinta.x),
                        'Y' => (poz.y, &mut tinta.y),
                        _ => (poz.z, &mut tinta.z),
                    };
                    *nou = if absolut { val } else { vechi + val };
                    are_miscare = true;
                }
                'I' => i = Some(v * scara),
                'J' => j = Some(v * scara),
                'K' => k = Some(v * scara),
                'R' => raza_r = Some(v * scara),
                _ => {}
            }
        }

        // O linie care doar schimba modul, fara coordonate, nu misca nimic.
        if !are_miscare {
            if mod_pe_linie.is_some() && pornit {
                c.fel(mod_miscare == 0, Some(poz));
            }
            continue;
        }

        // Prima comanda cu coordonate doar asaza scula; nu s-a parcurs nimic
        // inca, deci nu se deseneaza niciun segment pana acolo.
        if !pornit {
            pornit = true;
            poz = tinta;
            c.rapid_curent = mod_miscare == 0;
            c.curent.push(poz);
            c.total += 1;
            continue;
        }

        let rapid = mod_miscare == 0;
        c.fel(rapid, Some(poz));
        if c.curent.is_empty() {
            c.curent.push(poz);
            c.total += 1;
        }

        if mod_miscare == 2 || mod_miscare == 3 {
            taieri += 1;
            // Centrul vine din I/J/K, relative la punctul de plecare. Forma cu
            // `R` e mai rara, dar exista; o rezolvam geometric.
            let centru = match plan {
                18 => (i.map(|v| poz.x + v), k.map(|v| poz.z + v)),
                19 => (j.map(|v| poz.y + v), k.map(|v| poz.z + v)),
                _ => (i.map(|v| poz.x + v), j.map(|v| poz.y + v)),
            };
            if let (Some(ca), Some(cb)) = centru {
                desfa_arc(&mut c, poz, tinta, (ca, cb), mod_miscare == 2, plan);
            } else if let Some(r) = raza_r {
                let (a0, b0, a1, b1) = match plan {
                    18 => (poz.x, poz.z, tinta.x, tinta.z),
                    19 => (poz.y, poz.z, tinta.y, tinta.z),
                    _ => (poz.x, poz.y, tinta.x, tinta.y),
                };
                let (mx, my) = ((a0 + a1) / 2.0, (b0 + b1) / 2.0);
                let (dx, dy) = (a1 - a0, b1 - b0);
                let d2 = dx * dx + dy * dy;
                let h = (r * r - d2 / 4.0).max(0.0).sqrt() / d2.sqrt().max(1e-9);
                // R negativ cere arcul mare, nu pe cel mic
                let semn = if (r < 0.0) == (mod_miscare == 2) {
                    1.0
                } else {
                    -1.0
                };
                let centru = (mx - semn * dy * h, my + semn * dx * h);
                desfa_arc(&mut c, poz, tinta, centru, mod_miscare == 2, plan);
            } else {
                // arc fara centru si fara raza: nu e de ghicit, mergem drept
                c.adauga(tinta);
            }
        } else {
            if mod_miscare != 0 {
                taieri += 1;
            }
            c.adauga(tinta);
        }

        poz = tinta;
    }

    c.inchide();

    // Limitele se iau DOAR din miscarile de taiere.
    //
    // Deplasarile rapide urca la cota de retragere si parcheaza scula pe unde
    // apuca — un program real urca la Z=80 fara ca piesa sa aiba 80 mm. La fel,
    // primul punct are axele necomandate presupuse zero. Daca am masura si
    // rapidele, raspunsul la „ce semifabricat imi trebuie?" ar fi mereu mai mare
    // decat realitatea.
    let mut lim = Limite {
        x_min: f32::MAX,
        x_max: f32::MIN,
        y_min: f32::MAX,
        y_max: f32::MIN,
        z_min: f32::MAX,
        z_max: f32::MIN,
    };
    let mut lim_tot = lim;
    let mut puncte = 0usize;
    let mut are_taiere = false;

    fn extinde(l: &mut Limite, t: &[f32]) {
        l.x_min = l.x_min.min(t[0]);
        l.x_max = l.x_max.max(t[0]);
        l.y_min = l.y_min.min(t[1]);
        l.y_max = l.y_max.max(t[1]);
        l.z_min = l.z_min.min(t[2]);
        l.z_max = l.z_max.max(t[2]);
    }

    for d in &c.drumuri {
        puncte += d.pts.len() / 3;
        for t in d.pts.chunks_exact(3) {
            extinde(&mut lim_tot, t);
            if !d.rapid {
                extinde(&mut lim, t);
                are_taiere = true;
            }
        }
    }
    // Un program numai din deplasari rapide nu are ce ascunde: aratam tot.
    if !are_taiere {
        lim = lim_tot;
    }
    if puncte == 0 {
        lim = Limite::default();
    }

    Traseu {
        drumuri: c.drumuri,
        limite: lim,
        puncte,
        linii,
        taieri,
        trunchiat: c.trunchiat,
        toli,
        ignorate: ignorate.into_iter().collect(),
    }
}

#[cfg(test)]
mod teste {
    use super::*;

    fn pts(t: &Traseu, rapid: bool) -> Vec<(f32, f32, f32)> {
        t.drumuri
            .iter()
            .filter(|d| d.rapid == rapid)
            .flat_map(|d| d.pts.chunks_exact(3).map(|c| (c[0], c[1], c[2])))
            .collect()
    }

    #[test]
    fn drepte_simple_cu_coordonate_modale() {
        // Y nu se repeta pe a doua linie: trebuie pastrat de la cea dinainte.
        let t = citeste("G21 G90\nG0 X0 Y0\nG1 X10 Y0\nG1 X10\nG1 X20 Y5\n");
        let taiate = pts(&t, false);
        assert_eq!(taiate.first().copied(), Some((0.0, 0.0, 0.0)));
        assert_eq!(taiate.last().copied(), Some((20.0, 5.0, 0.0)));
        assert!(t.taieri >= 3);
    }

    #[test]
    fn rapid_si_taiere_stau_in_drumuri_separate() {
        let t = citeste("G90 G21\nG0 X0 Y0\nG0 X5 Y5\nG1 X10 Y5\nG0 X0 Y0\n");
        assert!(t.drumuri.iter().any(|d| d.rapid));
        assert!(t.drumuri.iter().any(|d| !d.rapid));
        // legatura nu are voie sa lase gaura: taierea porneste de unde s-a oprit rapidul
        let taiate = pts(&t, false);
        assert_eq!(taiate.first().copied(), Some((5.0, 5.0, 0.0)));
    }

    #[test]
    fn coordonate_relative() {
        let t = citeste("G21 G91\nG1 X10\nG1 X10\nG1 Y5\n");
        assert_eq!(pts(&t, false).last().copied(), Some((20.0, 5.0, 0.0)));
    }

    #[test]
    fn tolii_se_prefac_in_milimetri() {
        // doua miscari: prima doar asaza scula, deci singura n-ar desena nimic
        let t = citeste("G20 G90\nG1 X1\nG1 X2\n");
        assert!(t.toli);
        let p = pts(&t, false);
        assert!((p.last().unwrap().0 - 50.8).abs() < 1e-3, "{:?}", p.last());
    }

    #[test]
    fn arcul_se_desface_si_trece_prin_varf() {
        // sfert de cerc, raza 10, in sens trigonometric, de la (10,0) la (0,10)
        let t = citeste("G21 G90 G17\nG0 X10 Y0\nG3 X0 Y10 I-10 J0\n");
        let p = pts(&t, false);
        assert!(p.len() > 8, "arcul trebuie desfacut in segmente: {}", p.len());
        // toate punctele stau pe cerc
        for (x, y, _) in &p {
            let r = (x * x + y * y).sqrt();
            assert!((r - 10.0).abs() < 0.1, "punct in afara cercului: r={r}");
        }
        // Merge pe drumul scurt, prin primul cadran, nu pe ocolite.
        // Asta e proprietatea care conteaza; cat de des cad punctele e treaba
        // tolerantei si n-are rost fixata intr-un test.
        for (x, y, _) in &p {
            assert!(*x > -0.1 && *y > -0.1, "arcul a ieșit din primul cadran: ({x}, {y})");
        }
        // si trece pe undeva prin mijlocul lui, pe la 45 de grade
        assert!(
            p.iter().any(|(x, y, _)| {
                let u = y.atan2(*x).to_degrees();
                (40.0..50.0).contains(&u)
            }),
            "niciun punct in jurul mijlocului arcului"
        );
    }

    #[test]
    fn arcul_in_sens_orar_merge_pe_partea_cealalta() {
        let t = citeste("G21 G90 G17\nG0 X10 Y0\nG2 X0 Y10 I-10 J0\n");
        let p = pts(&t, false);
        // in sens orar de la (10,0) la (0,10) se trece prin y negativ
        assert!(p.iter().any(|(_, y, _)| *y < -5.0), "arcul orar a luat drumul scurt");
    }

    #[test]
    fn codurile_necunoscute_nu_opresc_citirea() {
        // exact codurile din fisierele atelierului
        let t = citeste(
            "G90 G94 G40\nG990\nM48\nG96\nG17\nG71\nG805\nG9 F1\nM5\nG46\nG52 L1\nG47\n\
             G0 X40.088 Y97.121\nZ15.\nG1 Z-2. F500\nG1 X50 Y97.121\nM30\n",
        );
        let taiate = pts(&t, false);
        assert!(!taiate.is_empty(), "nu s-a desenat nimic");
        assert_eq!(taiate.last().copied(), Some((50.0, 97.121, -2.0)));
        assert!(t.ignorate.iter().any(|c| c == "G990"));
        assert!(t.ignorate.iter().any(|c| c == "M48"));
    }

    #[test]
    fn linia_fara_cod_de_miscare_foloseste_modul_de_dinainte() {
        // „Z15." pe linie proprie, dupa G0, e tot o deplasare rapida
        let t = citeste("G90 G21\nG0 X0 Y0\nZ15.\nG1 Z-1.\nX10\n");
        assert_eq!(pts(&t, false).last().copied(), Some((10.0, 0.0, -1.0)));
        assert!(pts(&t, true).iter().any(|(_, _, z)| (*z - 15.0).abs() < 1e-6));
    }

    #[test]
    fn comentariile_nu_incurca_cifrele() {
        let t = citeste("G90 G21\n(X999 Y999 — doar un comentariu)\nG1 X5 ; si asta\nG1 X7\n");
        assert_eq!(pts(&t, false).last().copied(), Some((7.0, 0.0, 0.0)));
    }

    #[test]
    fn miscarile_colineare_se_string() {
        // o mie de pasi mici pe aceeasi linie dreapta
        let mut cod = String::from("G90 G21\nG1 X0 Y0\n");
        for i in 1..=1000 {
            cod.push_str(&format!("G1 X{}\n", i as f64 * 0.1));
        }
        let t = citeste(&cod);
        assert!(
            t.puncte < 10,
            "strangerea n-a lucrat: {} puncte pentru o dreapta",
            t.puncte
        );
        // dar capatul e neatins
        assert_eq!(pts(&t, false).last().copied(), Some((100.0, 0.0, 0.0)));
    }

    #[test]
    fn un_cot_adevarat_nu_se_pierde() {
        let t = citeste("G90 G21\nG1 X0 Y0\nG1 X10 Y0\nG1 X10 Y10\n");
        let p = pts(&t, false);
        assert_eq!(p.len(), 3, "cotul a dispărut: {p:?}");
    }

    #[test]
    fn limitele_dau_dimensiunea_semifabricatului() {
        let t = citeste("G90 G21\nG0 X0 Y0 Z5\nG1 X30 Y20 Z-3\n");
        assert_eq!(t.limite.x_max, 30.0);
        assert_eq!(t.limite.y_max, 20.0);
        assert_eq!(t.limite.z_min, -3.0);
        assert_eq!(t.limite.z_max, 5.0);
    }

    #[test]
    fn originea_presupusa_nu_intra_in_limite() {
        // Tipar real: postul ridica scula la Z80, apoi lucreaza intre 30 si 70,
        // si nu coboara niciodata sub zero. Un punct (0,0,0) pus de noi ar
        // raporta z_min = 0 si ar minti despre semifabricat.
        let t = citeste("G90 G21\nG0 Z80\nG0 X100 Y50\nG1 Z70\nG1 X120 Z30\n");
        assert!(
            t.limite.z_min >= 29.9,
            "z_min a fost poluat de origine: {}",
            t.limite.z_min
        );
        assert_eq!(t.limite.z_max, 80.0);
        assert!(
            t.limite.x_min >= 99.9,
            "x_min a fost poluat de origine: {}",
            t.limite.x_min
        );
    }

    #[test]
    fn prima_comanda_doar_asaza_scula() {
        // Nu exista segment de la origine pana la primul punct.
        let t = citeste("G90 G21\nG0 X50 Y50\nG1 X60\n");
        let toate: Vec<_> = t
            .drumuri
            .iter()
            .flat_map(|d| d.pts.chunks_exact(3).map(|c| (c[0], c[1])))
            .collect();
        assert!(
            !toate.iter().any(|(x, y)| *x == 0.0 && *y == 0.0),
            "originea a rămas in traseu: {toate:?}"
        );
    }

    #[test]
    fn fisierul_fara_miscari_nu_crapa() {
        let t = citeste("(doar comentarii)\nM30\n");
        assert_eq!(t.puncte, 0);
        assert_eq!(t.limite.x_min, 0.0);
        assert!(!t.trunchiat);
    }
}
