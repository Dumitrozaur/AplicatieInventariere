mod alerts;
mod backup;
mod db;
pub mod gcode;
mod imagini;
mod jurnal;
mod notify;
mod productie;
mod programe;
mod scheduler;
pub mod traseu;
mod tray;

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_sql::{Migration, MigrationKind};

pub const DB_URL: &str = "sqlite:inventar.db";

/// Ruta pe care interfata trebuie s-o deschida dupa ce fereastra se ridica.
///
/// Nu construim fereastra direct pe `/productie`: in build-ul de productie
/// aplicatia e o singura pagina (SPA), iar o cale de fisier ca `/productie`
/// n-ar exista. Asa ca deschidem mereu radacina si spunem interfetei unde sa
/// navigheze — merge la fel si in dezvoltare, si dupa instalare.
#[derive(Default)]
struct RutaCeruta(Mutex<Option<String>>);

fn migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "schema initiala: inventar, mentenanta, task-uri, productie, alerte",
            sql: include_str!("../migrations/001_init.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "poza articolului din inventar",
            sql: include_str!("../migrations/002_imagini.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "sculele necesare unei piese",
            sql: include_str!("../migrations/003_scule_piesa.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "catalogul programelor de CNC verificate",
            sql: include_str!("../migrations/004_programe.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "programele se leaga direct de piesa produsa",
            sql: include_str!("../migrations/005_programe_piesa.sql"),
            kind: MigrationKind::Up,
        },
    ]
}

/// Ridica fereastra principala, creand-o daca a fost distrusa.
pub fn arata_fereastra<R: Runtime>(app: &AppHandle<R>, ruta: Option<&str>) {
    if let Some(r) = ruta {
        if let Some(state) = app.try_state::<RutaCeruta>() {
            *state.0.lock().unwrap() = Some(r.to_string());
        }
    }

    // Fereastra exista deja: o aducem in fata si ii spunem unde sa mearga.
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        if let Some(r) = ruta {
            let _ = w.emit("navigheaza", r);
        }
        return;
    }

    match WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        // Apostrof tipografic, nu ASCII: NSIS trateaza ' drept caracter de
        // citare si sparge numele in argumente, oprind construirea installer-ului.
        .title("Luthar’s Inventory")
        .inner_size(1280.0, 800.0)
        .min_inner_size(900.0, 600.0)
        .resizable(true)
        .center()
        .build()
    {
        Ok(w) => leaga_inchiderea(app, &w),
        Err(e) => jurnal::scrie("fereastra", &format!("nu am putut construi fereastra: {e}")),
    }
}

/// Apasarea pe X DISTRUGE fereastra, nu o ascunde.
///
/// Asta e cheia consumului mic de memorie: `hide()` ar lasa WebView2 incarcat,
/// vreo 120 MB tinuti degeaba cat timp aplicatia sta in bara de sistem.
/// Distrusa, ramane doar procesul Rust, in jur de 10 MB. Costul e o redeschidere
/// de câteva sute de milisecunde, iar starea se reia din baza de date.
fn leaga_inchiderea<R: Runtime>(app: &AppHandle<R>, w: &tauri::WebviewWindow<R>) {
    let ah = app.clone();
    w.on_window_event(move |ev| {
        if let WindowEvent::CloseRequested { api, .. } = ev {
            api.prevent_close();
            if let Some(win) = ah.get_webview_window("main") {
                let _ = win.destroy();
            }
        }
    });
}

/// Ruta ceruta din bara de sistem, consumata o singura data de interfata.
#[tauri::command]
fn ruta_ceruta(state: tauri::State<'_, RutaCeruta>) -> Option<String> {
    state.0.lock().unwrap().take()
}

/// Reciteste numarul de alerte active si actualizeaza iconita din bara.
///
/// Folosita din trei locuri: dupa fiecare rulare a motorului, dupa o actiune din
/// interfata si dupa un buton apasat pe o notificare. Daca baza nu se poate
/// deschide, iconita ramane cum era — mai bine un numar vechi decat unul gresit.
pub async fn actualizeaza_badge<R: Runtime>(app: &AppHandle<R>) -> i64 {
    let Ok(pool) = db::open_pool(app).await else {
        return -1;
    };
    let total = alerts::numar_active(&pool).await;
    let critice: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM alerts WHERE status IN ('noua','vazuta') AND severity = 'critic'",
    )
    .fetch_one(&pool)
    .await
    .unwrap_or(0);
    pool.close().await;
    tray::actualizeaza(app, total, critice > 0);
    total
}

/// Varianta apelabila din interfata, dupa ce utilizatorul marcheaza sau amana o alerta.
#[tauri::command]
async fn reimprospateaza_badge(app: AppHandle) -> Result<i64, String> {
    Ok(actualizeaza_badge(&app).await)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // O singura instanta: daca aplicatia ruleaza deja in bara si dai din nou
    // click pe scurtatura, ridicam fereastra existenta in loc sa pornim un al
    // doilea proces care s-ar bate pe aceeasi baza de date.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            arata_fereastra(app, None);
        }));
    }

    builder
        .manage(RutaCeruta::default())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(DB_URL, migrations())
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        // Alegerea folderului de import si a celui in care se copiaza programele.
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            ruta_ceruta,
            reimprospateaza_badge,
            scheduler::verifica_acum,
            backup::listeaza_backupuri,
            backup::backup_acum,
            backup::deschide_folder_backup,
            backup::cale_backup,
            backup::exporta_fisier,
            jurnal::jurnal_citeste,
            jurnal::jurnal_deschide,
            jurnal::jurnal_cale,
            imagini::imagine_salveaza,
            imagini::imagine_sterge,
            imagini::imagini_director,
            productie::productie_adauga,
            productie::productie_sterge,
            productie::productie_cantitate,
            programe::programe_scaneaza,
            programe::program_importa,
            programe::program_fisier_sterge,
            programe::program_cap,
            programe::program_exporta,
            programe::program_deschide_sursa,
            programe::programe_director,
            programe::program_traseu
        ])
        .setup(|app| {
            let handle = app.handle().clone();

            // Jurnalul se initializeaza PRIMUL: tot ce urmeaza trebuie sa poata
            // lasa o urma, inclusiv o eroare din pornirea propriu-zisa.
            if let Ok(dir) = handle.path().app_config_dir() {
                jurnal::initializeaza(dir);
            }
            jurnal::prinde_panicile();
            jurnal::scrie(
                "aplicatie",
                &format!("pornita, versiunea {}", handle.package_info().version),
            );

            #[cfg(desktop)]
            {
                use tauri_plugin_autostart::MacosLauncher;
                // La pornirea odata cu Windows, aplicatia primeste `--hidden`
                // si ramane doar in bara de sistem.
                let _ = app.handle().plugin(tauri_plugin_autostart::init(
                    MacosLauncher::LaunchAgent,
                    Some(vec!["--hidden"]),
                ));
            }

            if let Err(e) = tray::creeaza(&handle) {
                jurnal::scrie("tray", &e);
            }

            let ascuns = std::env::args().any(|a| a == "--hidden");

            // Exceptie de la `--hidden`: la prima pornire baza nu exista inca,
            // iar schema o creeaza migrarile din interfata. Daca am ramane
            // ascunsi, aplicatia n-ar avea niciodata tabele.
            let prima_pornire = db::db_path(&handle).map(|p| !p.exists()).unwrap_or(true);

            if !ascuns || prima_pornire {
                arata_fereastra(&handle, None);
            }

            scheduler::porneste(handle.clone());
            backup::porneste(handle);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("eroare la construirea aplicatiei")
        .run(|_app, event| {
            // Fara asta, aplicatia s-ar inchide complet in clipa in care fereastra
            // e distrusa — adica exact ce facem noi la apasarea pe X. Tauri iese
            // implicit cand dispare ultima fereastra.
            //
            // `code` e None cand ies ferestrele si Some(_) cand cineva a cerut
            // explicit inchiderea (meniul „Ieșire", care apeleaza `app.exit(0)`).
            // Blocam doar primul caz, altfel n-am mai putea inchide aplicatia.
            if let tauri::RunEvent::ExitRequested { code: None, api, .. } = event {
                api.prevent_exit();
            }
        });
}
