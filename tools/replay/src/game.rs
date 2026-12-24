//! Finds the World of Sea Battle window.
#[derive(Clone, PartialEq, Debug)]
pub struct Window { pub id: u64, pub width: u32, pub height: u32 }

const TITLE: &str = "world of sea battle";
#[allow(dead_code)]
const PROGRAMS: [&str; 4] = ["worldofseabattleclient.exe", "worldofseabattle.exe", "world of sea battle.exe", "wosb.exe"];

/// `extra` is the program name or window title typed into the settings.
#[allow(dead_code)]
fn wanted(title: &str, program: &str, extra: &str) -> bool {
    let (title, program, extra) = (title.trim().to_lowercase(), program.to_lowercase(), extra.trim().to_lowercase());
    // A browser tab or folder with the game's name is not the game.
    // Nor is Explorer showing the game's folder.
    let files = ["explorer.exe", "org.gnome.nautilus", "dolphin", "nemo", "thunar", "finder"].contains(&program.as_str());
    PROGRAMS.contains(&program.as_str()) || title == TITLE && !files || title.starts_with(&format!("{TITLE} -")) && program.is_empty()
        || !extra.is_empty() && (program == extra || title == extra)
}

/// Whether the game is open at all, minimised or not.
pub fn running(extra: &str) -> bool {
    #[cfg(windows)]
    return look(extra, true).is_some();
    #[cfg(not(windows))]
    find(extra).is_some()
}
#[cfg(windows)]
pub fn find(extra: &str) -> Option<Window> { look(extra, false) }
#[cfg(windows)]
fn look(extra: &str, minimised: bool) -> Option<Window> {
    use windows_sys::Win32::{Foundation::*, System::Threading::*, UI::WindowsAndMessaging::*};
    struct Search { extra: String, minimised: bool, best: Option<Window> }
    unsafe extern "system" fn each(hwnd: HWND, data: LPARAM) -> BOOL {
        let search = &mut *(data as *mut Search);
        let mut r: RECT = std::mem::zeroed();
        let small = GetClientRect(hwnd, &mut r) == 0 || r.right < 320 || r.bottom < 240;
        if IsWindowVisible(hwnd) == 0 || !search.minimised && (IsIconic(hwnd) != 0 || small) { return 1; }
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        let mut path = [0u16; 1024];
        let mut length = path.len() as u32;
        if !process.is_null() {
            if QueryFullProcessImageNameW(process, 0, path.as_mut_ptr(), &mut length) == 0 { length = 0; }
            CloseHandle(process);
        } else { length = 0; }
        let path = String::from_utf16_lossy(&path[..length as usize]);
        let program = path.rsplit('\\').next().unwrap_or("");
        let mut title = [0u16; 256];
        let n = GetWindowTextW(hwnd, title.as_mut_ptr(), 256).max(0) as usize;
        if wanted(&String::from_utf16_lossy(&title[..n]), if program.is_empty() { "?" } else { program }, &search.extra) {
            let found = Window { id: hwnd as usize as u64, width: r.right as u32, height: r.bottom as u32 };
            if search.best.as_ref().is_none_or(|b| b.width * b.height < found.width * found.height) { search.best = Some(found); }
        }
        1
    }
    let mut search = Search { extra: extra.into(), minimised, best: None };
    unsafe { EnumWindows(Some(each), &mut search as *mut Search as LPARAM); }
    search.best
}

#[cfg(target_os = "linux")]
pub fn find(extra: &str) -> Option<Window> {
    // The game runs through Proton, which draws an X11 window on Wayland desktops too.
    use x11rb::{connection::Connection, protocol::xproto::{AtomEnum, ConnectionExt, MapState}, rust_connection::RustConnection};
    let (x, screen) = RustConnection::connect(None).ok()?;
    let root = x.setup().roots[screen].root;
    let atom = |name: &str| Some(x.intern_atom(false, name.as_bytes()).ok()?.reply().ok()?.atom);
    let (list, name, utf8) = (atom("_NET_CLIENT_LIST")?, atom("_NET_WM_NAME")?, atom("UTF8_STRING")?);
    let read = |window, property, kind| x.get_property(false, window, property, kind, 0, 1024).ok()?.reply().ok();
    let mut windows: Vec<u32> = read(root, list, AtomEnum::WINDOW.into()).and_then(|r| r.value32().map(|v| v.collect())).unwrap_or_default();
    if windows.is_empty() { windows = x.query_tree(root).ok()?.reply().ok()?.children; }
    windows.into_iter().filter_map(|w| {
        let title = read(w, name, utf8).filter(|r| !r.value.is_empty()).or_else(|| read(w, AtomEnum::WM_NAME.into(), 0))?;
        let class = read(w, AtomEnum::WM_CLASS.into(), AtomEnum::STRING.into()).map(|r| r.value).unwrap_or_default();
        let program = String::from_utf8_lossy(class.split(|&b| b == 0).next().unwrap_or(&[])).into_owned();
        let title = String::from_utf8_lossy(&title.value).into_owned();
        // Proton reports the game's .exe name, or steam_app_ and a number.
        let shown = if program.starts_with("steam_app_") { String::new() } else { program };
        if !wanted(&title, &shown, extra) { return None; }
        if x.get_window_attributes(w).ok()?.reply().ok()?.map_state != MapState::VIEWABLE { return None; }
        let g = x.get_geometry(w).ok()?.reply().ok()?;
        (g.width >= 320 && g.height >= 240).then_some(Window { id: w as u64, width: g.width as u32, height: g.height as u32 })
    }).max_by_key(|w| w.width * w.height)
}

#[cfg(target_os = "macos")]
pub fn find(extra: &str) -> Option<Window> {
    let out = std::process::Command::new(crate::capture::tool("replay-capture")).args(["find", TITLE, extra]).output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let mut n = text.split_whitespace().filter_map(|s| s.parse::<u64>().ok());
    Some(Window { id: n.next()?, width: n.next()? as u32, height: n.next()? as u32 })
}
#[cfg(test)]
mod tests {
    use super::wanted;
    #[test]
    fn only_the_game_itself_is_recorded() {
        assert!(wanted("anything", "WorldOfSeaBattleClient.exe", ""));
        assert!(wanted("World of Sea Battle", "", ""));
        assert!(!wanted("World of Sea Battle - Google Chrome", "chrome.exe", ""));
        assert!(!wanted("World of Sea Battle", "explorer.exe", ""));
        assert!(!wanted("World of Sea Battle wiki", "firefox", ""));
        assert!(wanted("Sea", "custom.exe", " Custom.exe "));
        assert!(!wanted("", "", ""));
    }
}
