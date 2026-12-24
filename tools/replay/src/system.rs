//! Small jobs that every system does in its own way.
use crate::capture::command;
use std::{path::Path, process::Command};

#[cfg(windows)]
fn shell(target: &str, arguments: Option<&str>) {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (verb, file, args) = (wide("open"), wide(target), arguments.map(wide));
    unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), args.as_ref().map_or(std::ptr::null(), |a| a.as_ptr()), std::ptr::null(), SW_SHOWNORMAL); }
}
#[allow(dead_code)]
fn start(c: &mut Command) { if let Ok(mut child) = c.spawn() { std::thread::spawn(move || { let _ = child.wait(); }); } }
/// Opens a web page, a video or a folder in the program the player uses for it.
pub fn open(target: &str) {
    #[cfg(windows)]
    shell(target, None);
    #[cfg(target_os = "macos")]
    start(command("open").arg(target));
    #[cfg(target_os = "linux")]
    start(command("xdg-open").arg(target).env_remove("LD_LIBRARY_PATH"));
}
/// The tray menu is dark or light like the window. Without this it is always light.
#[cfg_attr(not(windows), allow(unused_variables))]
pub fn menus(theme: &str) {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32};
        let name: Vec<u16> = "uxtheme.dll\0".encode_utf16().collect();
        let library = LoadLibraryExW(name.as_ptr(), std::ptr::null_mut(), LOAD_LIBRARY_SEARCH_SYSTEM32);
        if library.is_null() { return; }
        // Known by number only: 135 sets the mode, and 136 makes menus that exist already follow it.
        if let Some(mode) = GetProcAddress(library, 135 as *const u8) {
            let mode: extern "system" fn(i32) -> i32 = std::mem::transmute(mode);
            mode(match theme { "light" => 3, "system" => 1, _ => 2 });
        }
        if let Some(flush) = GetProcAddress(library, 136 as *const u8) {
            let flush: extern "system" fn() = std::mem::transmute(flush);
            flush();
        }
    }
}
pub fn reveal(path: &Path) {
    #[cfg(windows)]
    shell("explorer.exe", Some(&format!("/select,\"{}\"", path.display())));
    #[cfg(target_os = "macos")]
    start(command("open").arg("-R").arg(path));
    #[cfg(target_os = "linux")]
    open(&path.parent().unwrap_or(path).to_string_lossy());
}
/// Tells the player that the clip is safe without looking away from the battle.
pub fn chime() {
    #[cfg(windows)]
    unsafe { windows_sys::Win32::System::Diagnostics::Debug::MessageBeep(0x40); }
    #[cfg(target_os = "macos")]
    start(command("afplay").arg("/System/Library/Sounds/Glass.aiff"));
    #[cfg(target_os = "linux")]
    start(command("paplay").arg("/usr/share/sounds/freedesktop/stereo/complete.oga"));
}
fn escape(text: &str) -> String { text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;") }

/// Starts with the computer. On Windows a task is used, because it can start as administrator without asking each time.
#[cfg(windows)]
pub fn autostart(on: bool) -> Result<(), String> {
    let run = |args: &[&std::ffi::OsStr]| match command("schtasks").args(args).status() { Ok(s) if s.success() => Ok(()), _ => Err("Windows refused the start-up setting.".to_string()) };
    if !on { let _ = run(&["/Delete".as_ref(), "/F".as_ref(), "/TN".as_ref(), "Misfit Replay".as_ref()]); return Ok(()); }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let user = format!("{}\\{}", std::env::var("USERDOMAIN").unwrap_or_default(), std::env::var("USERNAME").unwrap_or_default());
    let xml = format!(r#"<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
<Triggers><LogonTrigger><Enabled>true</Enabled><UserId>{u}</UserId></LogonTrigger></Triggers>
<Principals><Principal id="Author"><UserId>{u}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
<Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Priority>5</Priority></Settings>
<Actions Context="Author"><Exec><Command>{}</Command><Arguments>--hidden</Arguments></Exec></Actions>
</Task>"#, escape(&exe.to_string_lossy()), u = escape(&user));
    let path = crate::config::data().join("start.xml");
    let bytes: Vec<u8> = [0xFEFFu16].into_iter().chain(xml.encode_utf16()).flat_map(u16::to_le_bytes).collect();
    crate::config::write(&path, &bytes).map_err(|e| e.to_string())?;
    let result = run(&["/Create".as_ref(), "/F".as_ref(), "/TN".as_ref(), "Misfit Replay".as_ref(), "/XML".as_ref(), path.as_os_str()]);
    let _ = std::fs::remove_file(path);
    result
}
#[cfg(unix)]
pub fn autostart(on: bool) -> Result<(), String> {
    let home = std::path::PathBuf::from(std::env::var_os("HOME").ok_or("No home folder")?);
    // An AppImage runs from a temporary folder, but says where its own file is.
    let exe = std::env::var("APPIMAGE").or_else(|_| std::env::current_exe().map(|p| p.to_string_lossy().into_owned())).map_err(|e| e.to_string())?;
    let (path, text) = if cfg!(target_os = "macos") {
        (home.join("Library/LaunchAgents/org.bandofmisfits.replay.plist"), format!(r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Label</key><string>org.bandofmisfits.replay</string><key>ProgramArguments</key><array><string>{}</string><string>--hidden</string></array><key>RunAtLoad</key><true/></dict></plist>
"#, escape(&exe)))
    } else {
        let config = std::env::var_os("XDG_CONFIG_HOME").map_or(home.join(".config"), Into::into);
        (config.join("autostart/misfit-replay.desktop"), format!("[Desktop Entry]\nType=Application\nName=Misfit Replay\nExec=\"{}\" --hidden\n", exe.replace(['"', '`', '$', '\\'], "")))
    };
    if on { crate::config::write(&path, text.as_bytes()).map_err(|e| e.to_string()) } else { let _ = std::fs::remove_file(path); Ok(()) }
}
