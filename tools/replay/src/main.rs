#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod app;
#[cfg(windows)]
mod audio;
mod capture;
mod config;
mod game;
mod keys;
mod media;
mod share;
mod system;
mod timeline;
mod update;

use app::{App, Outside};
use serde_json::Value;
use std::{io::BufRead, sync::{atomic::Ordering, Arc, OnceLock}, time::Duration};
use tauri::{menu::{Menu, MenuItem}, tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent}, AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_clipboard_manager::ClipboardExt;

struct Desktop(Arc<OnceLock<AppHandle>>);
impl Outside for Desktop {
    fn copy(&self, text: &str) { if let Some(h) = self.0.get() { let _ = h.clipboard().write_text(text); } }
    fn open(&self, target: &str) { system::open(target); }
    fn changed(&self) { if let Some(h) = self.0.get() { let _ = h.emit("changed", ()); } }
    fn close(&self) { if let Some(h) = self.0.get() { finish(&h.state::<Arc<App>>()); h.exit(0); } }
    fn notify(&self, message: &str) {
        let Some(h) = self.0.get() else { return };
        let _ = h.emit("message", message);
        if ["link", "saved"].contains(&message) { system::chime(); }
        let handle = h.clone();
        let message = message.to_string();
        let _ = h.run_on_main_thread(move || { let _ = toast(&handle, &message); });
    }
}
/// A small note at the top of the screen that never takes the keyboard from the game.
fn toast(h: &AppHandle, message: &str) -> tauri::Result<()> {
    let window = match h.get_webview_window("toast") {
        Some(w) => w,
        None => {
            let builder = WebviewWindowBuilder::new(h, "toast", WebviewUrl::App("toast.html".into())).title("Misfit Replay").inner_size(380.0, 64.0)
                .decorations(false).resizable(cfg!(target_os = "linux")).always_on_top(true).skip_taskbar(true).focused(false).focusable(false).shadow(false).visible(false);
            builder.build()?
        }
    };
    if let Some(m) = h.primary_monitor()? {
        let (size, at, scale) = (m.size(), m.position(), m.scale_factor());
        window.set_position(tauri::PhysicalPosition::new(at.x + (size.width as i32 - (380.0 * scale) as i32) / 2, at.y + (24.0 * scale) as i32))?;
    }
    window.show()?;
    let _ = window.set_ignore_cursor_events(true); // GTK can only do this once the window is on the screen
    static TURN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    let stay = if message == "saving" { 30 } else { 5 };
    std::thread::spawn(move || { std::thread::sleep(Duration::from_secs(stay)); if TURN.load(Ordering::SeqCst) == turn { let _ = window.hide(); } });
    Ok(())
}
/// Title bars and menus follow the chosen look. The pages do it themselves, in look.js.
fn look(h: &AppHandle) {
    let theme = h.state::<Arc<App>>().settings.lock().unwrap().theme.clone();
    system::menus(&theme);
    h.set_theme(match theme.as_str() { "light" => Some(tauri::Theme::Light), "system" => None, _ => Some(tauri::Theme::Dark) });
}
fn window(h: &AppHandle, shown: bool) {
    if let Some(w) = h.get_webview_window("main") {
        if shown { let _ = w.show(); let _ = w.unminimize(); let _ = w.set_focus(); }
        return;
    }
    look(h);
    let ground = if h.state::<Arc<App>>().settings.lock().unwrap().theme == "light" { tauri::window::Color(0xff, 0xff, 0xff, 255) } else { tauri::window::Color(0x31, 0x33, 0x38, 255) };
    let _ = WebviewWindowBuilder::new(h, "main", WebviewUrl::App("index.html".into())).title("Misfit Replay").inner_size(760.0, 760.0).min_inner_size(520.0, 480.0)
        .background_color(ground).visible(shown).build();
}

type Shared<'a> = State<'a, Arc<App>>;
#[tauri::command]
fn view(app: Shared) -> Value { app.view() }
#[tauri::command]
fn change(app: Shared, handle: AppHandle, values: Value) -> Result<(), String> {
    let theme = values.get("theme").is_some();
    change_settings(&app, values)?;
    if theme { look(&handle); }
    Ok(())
}
fn change_settings(app: &App, values: Value) -> Result<(), String> {
    let old = app.settings.lock().unwrap().clone();
    let mut all = serde_json::to_value(&old).map_err(|e| e.to_string())?;
    if let (Some(all), Some(values)) = (all.as_object_mut(), values.as_object()) { for (k, v) in values { all.insert(k.clone(), v.clone()); } }
    let new: config::Settings = serde_json::from_value(all).map_err(|e| e.to_string())?;
    if new.start_with_computer != old.start_with_computer { system::autostart(new.start_with_computer)?; }
    app.change(new)
}
#[tauri::command]
fn learn(on: bool) { keys::SEEN.lock().unwrap().clear(); keys::LEARNING.store(on, Ordering::Relaxed); }
#[tauri::command]
async fn folder(app: Shared<'_>, handle: AppHandle) -> Result<(), String> {
    use tauri_plugin_dialog::DialogExt;
    let (tell, answer) = std::sync::mpsc::channel();
    handle.dialog().file().set_directory(&app.settings.lock().unwrap().folder).pick_folder(move |p| { let _ = tell.send(p); });
    let app = app.inner().clone();
    tauri::async_runtime::spawn_blocking(move || match answer.recv().ok().flatten().and_then(|p| p.into_path().ok()) {
        Some(path) => change_settings(&app, serde_json::json!({ "folder": path })),
        None => Ok(()),
    }).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn act(app: Shared<'_>, what: String, id: String) -> Result<(), String> {
    let app = app.inner().clone();
    tauri::async_runtime::spawn_blocking(move || perform(&app, &what, &id)).await.map_err(|e| e.to_string())?
}
fn perform(app: &Arc<App>, what: &str, id: &str) -> Result<(), String> {
    let clip = app.clips.lock().unwrap().iter().find(|c| c.id == id).cloned();
    match (what, clip) {
        ("clip", _) => app.clip(),
        ("connect", _) => app.connect()?,
        ("clips-folder", _) => { let f = app.settings.lock().unwrap().folder.clone(); let _ = std::fs::create_dir_all(&f); system::open(&f.to_string_lossy()); }
        ("privacy", _) => system::open("https://github.com/ajtchess-code/bom/blob/main/docs/APPS-PRIVACY.md"),
        ("update", _) => app.update()?,
        ("play", Some(c)) => system::open(&c.path.to_string_lossy()),
        ("show", Some(c)) => system::reveal(&c.path),
        ("copy", Some(c)) if !c.url.is_empty() => { app.outside.copy(&c.url); }
        ("web", Some(c)) if c.url.starts_with("http") => system::open(&c.url),
        ("review", Some(c)) if !c.url.is_empty() => app.review(&c, true)?,
        ("upload", Some(c)) if !c.url.is_empty() => app.review(&c, false)?,
        ("keep", Some(c)) => { app.edit(&c.id, |x| x.keep = !x.keep); }
        ("delete", Some(c)) => app.delete(&c.id)?,
        _ => {}
    }
    Ok(())
}
struct Items(Vec<MenuItem<tauri::Wry>>);
#[tauri::command]
fn labels(items: State<Items>, texts: Vec<String>) { for (item, text) in items.0.iter().zip(texts) { let _ = item.set_text(text); } }

fn main() {
    let words: Vec<String> = std::env::args().skip(1).collect();
    if words.iter().any(|w| w == "--headless") { return headless(); }
    let handle = Arc::new(OnceLock::new());
    let app = match App::new(Box::new(Desktop(handle.clone()))) { Ok(a) => a, Err(e) => { eprintln!("Misfit Replay cannot use its folder: {e}"); std::process::exit(1) } };
    let (first, hidden) = (app.clone(), words.iter().any(|w| w == "--hidden"));
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|h, args, _| {
            // Desktops that hide the keyboard from apps can run "misfit-replay clip" from their own shortcut.
            if args.iter().any(|a| a == "clip") { h.state::<Arc<App>>().clip(); } else { window(h, true); }
        }))
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(app)
        .invoke_handler(tauri::generate_handler![view, change, learn, folder, act, labels])
        .setup(move |a| {
            let h = a.handle().clone();
            let _ = handle.set(h.clone());
            let item = |id: &str, text: &str| MenuItem::with_id(a, id, text, true, None::<&str>);
            let items = vec![item("clip", "Save a clip")?, item("open", "Open Misfit Replay")?, item("pause", "Pause recording")?, item("quit", "Quit")?];
            let menu = Menu::with_items(a, &items.iter().map(|i| i as &dyn tauri::menu::IsMenuItem<_>).collect::<Vec<_>>())?;
            let mut tray = TrayIconBuilder::with_id("tray").menu(&menu).show_menu_on_left_click(false).tooltip("Misfit Replay");
            if let Some(icon) = a.default_window_icon() { tray = tray.icon(icon.clone()); }
            tray.on_menu_event(|h, e| {
                let app = h.state::<Arc<App>>();
                match e.id().as_ref() {
                    "clip" => app.clip(),
                    "open" => window(h, true),
                    "pause" => { let mut s = app.settings.lock().unwrap().clone(); s.paused = !s.paused; let _ = app.change(s); }
                    "quit" => { finish(&app); h.exit(0); }
                    _ => {}
                }
            }).on_tray_icon_event(|t, e| if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e { window(t.app_handle(), true) }).build(a)?;
            a.manage(Items(items));
            window(&h, !hidden);
            first.start();
            Ok(())
        })
        .on_window_event(|w, e| if let tauri::WindowEvent::CloseRequested { api, .. } = e { api.prevent_close(); let _ = w.hide(); })
        .build(tauri::generate_context!()).expect("Misfit Replay could not start")
        .run(|h, e| match e {
            tauri::RunEvent::ExitRequested { api, code: None, .. } => api.prevent_exit(),
            tauri::RunEvent::Exit => finish(&h.state::<Arc<App>>()),
            _ => {}
        });
}
/// Lets the recorder close its last piece.
fn finish(app: &App) {
    app.quit.store(true, Ordering::Relaxed);
    app.stop_recorder();
}

/// For tests and for people without a desktop: reads commands, one per line.
struct Terminal;
impl Outside for Terminal {
    fn close(&self) { println!("closing"); std::process::exit(0); }
    fn copy(&self, text: &str) { println!("copied {text}"); }
    fn open(&self, target: &str) { println!("open {target}"); }
    fn notify(&self, message: &str) { println!("message {message}"); }
}
fn headless() {
    let app = App::new(Box::new(Terminal)).expect("data folder");
    app.start();
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        let (what, rest) = line.trim().split_once(' ').unwrap_or((line.trim(), ""));
        match what {
            "view" => println!("view {}", app.view()),
            "set" => println!("set {:?}", serde_json::from_str(rest).map_err(|e| e.to_string()).and_then(|v| change_settings(&app, v))),
            "learn" => learn(true),
            "quit" => break,
            _ => println!("{what} {:?}", perform(&app, what, rest)),
        }
    }
    finish(&app);
}
