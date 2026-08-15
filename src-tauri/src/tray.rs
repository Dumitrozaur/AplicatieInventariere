use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Runtime};

pub const TRAY_ID: &str = "principal";

/// Iconita de baza, inclusa in binar la compilare.
const ICON_PNG: &[u8] = include_bytes!("../icons/32x32.png");

/// Cifre 3x5 pixeli, desenate de mana.
///
/// De ce nu o fonta adevarata: la 16x16 pixeli — dimensiunea reala a iconitei
/// din bara de sistem — orice rasterizator produce o pata gri. O harta de pixeli
/// desenata la fix ramane citibila.
const CIFRE: [[u8; 5]; 10] = [
    [0b111, 0b101, 0b101, 0b101, 0b111], // 0
    [0b010, 0b110, 0b010, 0b010, 0b111], // 1
    [0b111, 0b001, 0b111, 0b100, 0b111], // 2
    [0b111, 0b001, 0b111, 0b001, 0b111], // 3
    [0b101, 0b101, 0b111, 0b001, 0b001], // 4
    [0b111, 0b100, 0b111, 0b001, 0b111], // 5
    [0b111, 0b100, 0b111, 0b101, 0b111], // 6
    [0b111, 0b001, 0b001, 0b001, 0b001], // 7
    [0b111, 0b101, 0b111, 0b101, 0b111], // 8
    [0b111, 0b101, 0b111, 0b001, 0b111], // 9
];

/// Semnul "+", pentru "mai mult de 9".
const PLUS: [u8; 5] = [0b000, 0b010, 0b111, 0b010, 0b000];

struct Panza {
    px: Vec<u8>,
    w: u32,
    h: u32,
}

impl Panza {
    fn amesteca(&mut self, x: i32, y: i32, culoare: [u8; 4]) {
        if x < 0 || y < 0 || x >= self.w as i32 || y >= self.h as i32 {
            return;
        }
        let i = ((y as u32 * self.w + x as u32) * 4) as usize;
        let a = culoare[3] as f32 / 255.0;
        for c in 0..3 {
            let vechi = self.px[i + c] as f32;
            let nou = culoare[c] as f32;
            self.px[i + c] = (vechi * (1.0 - a) + nou * a).round() as u8;
        }
        // opacitatea rezultata: cea existenta, "ridicata" de cea desenata
        let a_vechi = self.px[i + 3] as f32 / 255.0;
        self.px[i + 3] = (((a_vechi + a - a_vechi * a) * 255.0).round()).min(255.0) as u8;
    }

    fn disc(&mut self, cx: f32, cy: f32, raza: f32, culoare: [u8; 4]) {
        let min_x = (cx - raza - 1.0).floor() as i32;
        let max_x = (cx + raza + 1.0).ceil() as i32;
        let min_y = (cy - raza - 1.0).floor() as i32;
        let max_y = (cy + raza + 1.0).ceil() as i32;

        for y in min_y..=max_y {
            for x in min_x..=max_x {
                let dx = x as f32 + 0.5 - cx;
                let dy = y as f32 + 0.5 - cy;
                let d = (dx * dx + dy * dy).sqrt();
                // margine antialiasata pe un pixel, altfel discul arata zimtat
                let acoperire = (raza - d + 0.5).clamp(0.0, 1.0);
                if acoperire > 0.0 {
                    let mut c = culoare;
                    c[3] = (c[3] as f32 * acoperire).round() as u8;
                    self.amesteca(x, y, c);
                }
            }
        }
    }

    /// Deseneaza o harta 3x5 marita de `scara` ori, cu coltul stanga-sus la (x, y).
    fn glifa(&mut self, harta: &[u8; 5], x: i32, y: i32, scara: i32, culoare: [u8; 4]) {
        for (rand, biti) in harta.iter().enumerate() {
            for col in 0..3 {
                if biti & (1 << (2 - col)) != 0 {
                    for sy in 0..scara {
                        for sx in 0..scara {
                            self.amesteca(
                                x + col as i32 * scara + sx,
                                y + rand as i32 * scara + sy,
                                culoare,
                            );
                        }
                    }
                }
            }
        }
    }
}

/// Construieste iconita: cea de baza, plus o pastila cu numarul de alerte.
///
/// Peste 9 alerte se deseneaza "9+": doua cifre n-ar mai incapea lizibil.
fn deseneaza(numar: i64, critic: bool) -> Result<Image<'static>, String> {
    let baza = image::load_from_memory(ICON_PNG)
        .map_err(|e| format!("nu pot citi iconita: {e}"))?
        .to_rgba8();
    let (w, h) = baza.dimensions();
    let mut panza = Panza {
        px: baza.into_raw(),
        w,
        h,
    };

    if numar > 0 {
        let fundal = if critic {
            [192, 38, 38, 255] // rosu — ceva e deja o problema
        } else {
            [180, 83, 9, 255] // chihlimbar — ceva se apropie
        };
        let alb = [255, 255, 255, 255];

        let raza = w as f32 * 0.30;
        let cx = w as f32 - raza - 0.5;
        let cy = h as f32 - raza - 0.5;

        // contur alb sub pastila, ca sa se desprinda de orice fundal al barei
        panza.disc(cx, cy, raza + 1.2, [255, 255, 255, 230]);
        panza.disc(cx, cy, raza, fundal);

        let scara = ((raza / 3.2).floor() as i32).max(1);
        if numar <= 9 {
            let harta = &CIFRE[numar as usize];
            let gx = (cx - (3 * scara) as f32 / 2.0).round() as i32;
            let gy = (cy - (5 * scara) as f32 / 2.0).round() as i32;
            panza.glifa(harta, gx, gy, scara, alb);
        } else {
            // "9+" scris mai ingust, ca sa incapa in pastila
            let s = (scara - 1).max(1);
            let latime = 3 * s + 1 + 3 * s;
            let gx = (cx - latime as f32 / 2.0).round() as i32;
            let gy = (cy - (5 * s) as f32 / 2.0).round() as i32;
            panza.glifa(&CIFRE[9], gx, gy, s, alb);
            panza.glifa(&PLUS, gx + 3 * s + 1, gy, s, alb);
        }
    }

    Ok(Image::new_owned(panza.px, w, h))
}

/// Creeaza iconita din bara de sistem, cu meniul ei.
pub fn creeaza<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let deschide = MenuItem::with_id(app, "deschide", "Deschide", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let productie = MenuItem::with_id(app, "productie", "Notează producția", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let alerte = MenuItem::with_id(app, "alerte", "Vezi alertele", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let sep = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
    let iesi =
        MenuItem::with_id(app, "iesi", "Ieșire", true, None::<&str>).map_err(|e| e.to_string())?;

    let meniu = Menu::with_items(app, &[&deschide, &productie, &alerte, &sep, &iesi])
        .map_err(|e| e.to_string())?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(deseneaza(0, false)?)
        .tooltip("Inventar Atelier")
        .menu(&meniu)
        // meniul doar pe click dreapta; click stanga deschide fereastra
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "deschide" => crate::arata_fereastra(app, None),
            "productie" => crate::arata_fereastra(app, Some("/productie")),
            "alerte" => crate::arata_fereastra(app, Some("/alerte")),
            "iesi" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = ev
            {
                crate::arata_fereastra(tray.app_handle(), None);
            }
        })
        .build(app)
        .map_err(|e| format!("nu pot crea iconita din bara: {e}"))?;

    Ok(())
}

/// Actualizeaza numarul de pe iconita si textul de la trecerea cu mouse-ul.
pub fn actualizeaza<R: Runtime>(app: &AppHandle<R>, numar: i64, critic: bool) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };

    if let Ok(icon) = deseneaza(numar, critic) {
        let _ = tray.set_icon(Some(icon));
    }

    let text = match numar {
        0 => "Inventar Atelier — nimic de rezolvat".to_string(),
        1 => "Inventar Atelier — o alertă activă".to_string(),
        n => format!("Inventar Atelier — {n} alerte active"),
    };
    let _ = tray.set_tooltip(Some(&text));
}
