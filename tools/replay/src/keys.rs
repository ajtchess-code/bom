//! The clip hotkey: any key, mouse side button, or group of keys held together.
//!
//! System shortcuts only allow Ctrl, Alt and Shift plus one key, and they take that
//! key away from the game. Reading which keys are down allows any mix and leaves
//! the game's own controls alone.
use std::{sync::{atomic::{AtomicBool, Ordering}, Mutex}, thread, time::{Duration, Instant}};

pub const MOST: usize = 5;
#[cfg(windows)]
pub const DEFAULT: [u16; 3] = [0x11, 0x10, 0x78]; // Ctrl, Shift, F9
#[cfg(target_os = "linux")]
pub const DEFAULT: [u16; 3] = [37, 50, 75];
#[cfg(target_os = "macos")]
pub const DEFAULT: [u16; 3] = [59, 56, 101];

/// Left and right Ctrl, Shift, Alt and Win count as the same key.
fn same(key: u16) -> u16 {
    #[cfg(target_os = "linux")]
    return match key { 105 => 37, 62 => 50, 108 => 64, 134 => 133, k => k };
    #[cfg(target_os = "macos")]
    return match key { 62 => 59, 60 => 56, 61 => 58, 54 => 55, k => k };
    #[cfg(windows)]
    return match key { 0xA2 | 0xA3 => 0x11, 0xA0 | 0xA1 => 0x10, 0xA4 | 0xA5 => 0x12, 0x5C => 0x5B, k => k };
}
fn order(key: u16) -> (u8, u16) { (DEFAULT_ORDER.iter().position(|&k| k == key).unwrap_or(9) as u8, key) }
#[cfg(windows)]
const DEFAULT_ORDER: [u16; 4] = [0x11, 0x12, 0x10, 0x5B];
#[cfg(target_os = "linux")]
const DEFAULT_ORDER: [u16; 4] = [37, 64, 50, 133];
#[cfg(target_os = "macos")]
const DEFAULT_ORDER: [u16; 4] = [59, 58, 56, 55];

#[cfg(windows)]
pub struct Reader;
#[cfg(windows)]
impl Reader {
    pub fn open() -> Option<Reader> { Some(Reader) }
    /// Asks only about the keys of the hotkey. The whole keyboard is read only while the player sets a new one.
    pub fn down(&self, only: Option<&[u16]>) -> Vec<u16> {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
        let held = |k: u16| unsafe { GetAsyncKeyState(k as i32) } as u16 & 0x8000 != 0;
        if let Some(keys) = only { return keys.iter().copied().filter(|&k| held(k)).collect(); }
        // 4 is the middle mouse button, 5 and 6 are the side buttons. 0x15 to 0x1A and 0xE5 are input-method states.
        (4u16..=0xFE).filter(|k| ![7, 0xE5, 0xE7, 0xFF].contains(k) && !(0x15..=0x1A).contains(k) && !(0xA0..=0xA5).contains(k))
            .filter(|&k| held(k)).map(same).collect()
    }
    pub fn name(&self, key: u16) -> String {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetKeyNameTextW, MapVirtualKeyW};
        let fixed = match key {
            4 => "Middle mouse", 5 => "Mouse 4", 6 => "Mouse 5", 0x10 => "Shift", 0x11 => "Ctrl", 0x12 => "Alt", 0x5B => "Win", 0x20 => "Space",
            0x21 => "Page Up", 0x22 => "Page Down", 0x23 => "End", 0x24 => "Home", 0x25 => "Left", 0x26 => "Up", 0x27 => "Right", 0x28 => "Down",
            0x2C => "Print Screen", 0x2D => "Insert", 0x2E => "Delete", 0x13 => "Pause", 0x90 => "Num Lock", 0x6F => "Num /", _ => "",
        };
        if !fixed.is_empty() { return fixed.into(); }
        if (0x70..=0x87).contains(&key) { return format!("F{}", key - 0x6F); }
        if (0x30..=0x39).contains(&key) || (0x41..=0x5A).contains(&key) { return (key as u8 as char).to_string(); }
        let mut text = [0u16; 40];
        let n = unsafe { GetKeyNameTextW((MapVirtualKeyW(key as u32, 0) << 16) as i32, text.as_mut_ptr(), 40) };
        if n > 0 { String::from_utf16_lossy(&text[..n as usize]) } else { format!("Key {key}") }
    }
}

#[cfg(target_os = "linux")]
pub struct Reader { x: x11rb::rust_connection::RustConnection, root: u32, names: Vec<u32>, wide: usize }
#[cfg(target_os = "linux")]
impl Reader {
    // The game is an X11 window under Proton, so this also works on Wayland while the game has the keyboard.
    pub fn open() -> Option<Reader> {
        use x11rb::{connection::Connection, protocol::xproto::ConnectionExt};
        let (x, screen) = x11rb::rust_connection::RustConnection::connect(None).ok()?;
        let (root, low, high) = (x.setup().roots[screen].root, x.setup().min_keycode, x.setup().max_keycode);
        let map = x.get_keyboard_mapping(low, high - low + 1).ok()?.reply().ok()?;
        let wide = map.keysyms_per_keycode as usize;
        let mut names = vec![0; low as usize * wide];
        names.extend(map.keysyms);
        Some(Reader { x, root, names, wide })
    }
    pub fn down(&self, _only: Option<&[u16]>) -> Vec<u16> {
        use x11rb::protocol::xproto::{ConnectionExt, KeyButMask};
        let Some(state) = self.x.query_keymap().ok().and_then(|c| c.reply().ok()) else { return Vec::new() };
        let mut keys: Vec<u16> = (8u16..256).filter(|&k| state.keys[k as usize / 8] >> (k % 8) & 1 == 1).map(same).collect();
        // Core X11 only reports the middle button; side buttons are not in its button state.
        if self.x.query_pointer(self.root).ok().and_then(|c| c.reply().ok()).is_some_and(|p| p.mask.contains(KeyButMask::BUTTON2)) { keys.push(1002); }
        keys
    }
    pub fn name(&self, key: u16) -> String {
        if key == 1002 { return "Middle mouse".into(); }
        let sym = self.names.get(key as usize * self.wide).copied().unwrap_or(0);
        match sym {
            0x21..=0x7E => (sym as u8 as char).to_uppercase().to_string(),
            0x6C1..=0x6DF => char::from_u32(sym).map(|_| cyrillic(sym)).unwrap_or_default(),
            0xFFBE..=0xFFDB => format!("F{}", sym - 0xFFBD),
            0xFFB0..=0xFFB9 => format!("Num {}", sym - 0xFFB0),
            _ => match sym {
                0x20 => "Space", 0xFF08 => "Backspace", 0xFF09 => "Tab", 0xFF0D => "Enter", 0xFF13 => "Pause", 0xFF14 => "Scroll Lock", 0xFF1B => "Esc",
                0xFF50 => "Home", 0xFF51 => "Left", 0xFF52 => "Up", 0xFF53 => "Right", 0xFF54 => "Down", 0xFF55 => "Page Up", 0xFF56 => "Page Down",
                0xFF57 => "End", 0xFF61 => "Print Screen", 0xFF63 => "Insert", 0xFF7F => "Num Lock", 0xFFFF => "Delete", 0xFF8D => "Num Enter",
                0xFFAA => "Num *", 0xFFAB => "Num +", 0xFFAD => "Num -", 0xFFAF => "Num /", 0xFFE5 => "Caps Lock",
                0xFFE1 | 0xFFE2 => "Shift", 0xFFE3 | 0xFFE4 => "Ctrl", 0xFFE9 | 0xFFEA | 0xFE03 => "Alt", 0xFFEB | 0xFFEC => "Super",
                _ => return format!("Key {key}"),
            }.into(),
        }
    }
}
/// KOI8 letters, as X11 numbers them.
#[cfg(target_os = "linux")]
fn cyrillic(sym: u32) -> String {
    let all: Vec<char> = "ЮАБЦДЕФГХИЙКЛМНОПЯРСТУЖВЬЫЗШЭЩЧЪ".chars().collect();
    all.get((sym - 0x6C0) as usize).map_or_else(String::new, |c| c.to_string())
}

#[cfg(target_os = "macos")]
pub struct Reader;
#[cfg(target_os = "macos")]
impl Reader {
    pub fn open() -> Option<Reader> { Some(Reader) }
    pub fn down(&self, only: Option<&[u16]>) -> Vec<u16> {
        #[link(name = "ApplicationServices", kind = "framework")]
        extern "C" {
            fn CGEventSourceKeyState(source: i32, key: u16) -> bool;
            fn CGEventSourceButtonState(source: i32, button: u32) -> bool;
        }
        if let Some(keys) = only {
            // The right Ctrl, Shift, Option and Command keys count as the left ones.
            let twin = |k| match k { 59 => 62, 56 => 60, 58 => 61, 55 => 54, k => k };
            return keys.iter().copied().filter(|&k| unsafe { if k > 1000 { CGEventSourceButtonState(0, k as u32 - 1000) } else { CGEventSourceKeyState(0, k) || CGEventSourceKeyState(0, twin(k)) } }).collect();
        }
        let mut keys: Vec<u16> = (0u16..127).filter(|&k| unsafe { CGEventSourceKeyState(0, k) }).map(same).collect();
        keys.extend((2u16..5).filter(|&b| unsafe { CGEventSourceButtonState(0, b as u32) }).map(|b| 1000 + b));
        keys
    }
    pub fn name(&self, key: u16) -> String {
        const NAMES: &[(u16, &str)] = &[(59, "Control"), (58, "Option"), (56, "Shift"), (55, "Command"), (49, "Space"), (36, "Return"), (48, "Tab"),
            (51, "Delete"), (53, "Esc"), (57, "Caps Lock"), (63, "Fn"), (123, "Left"), (124, "Right"), (125, "Down"), (126, "Up"), (115, "Home"), (119, "End"),
            (116, "Page Up"), (121, "Page Down"), (117, "Forward Delete"), (122, "F1"), (120, "F2"), (99, "F3"), (118, "F4"), (96, "F5"), (97, "F6"),
            (98, "F7"), (100, "F8"), (101, "F9"), (109, "F10"), (103, "F11"), (111, "F12"), (105, "F13"), (107, "F14"), (113, "F15"), (106, "F16"),
            (64, "F17"), (79, "F18"), (80, "F19"), (1002, "Middle mouse"), (1003, "Mouse 4"), (1004, "Mouse 5")];
        if let Some((_, name)) = NAMES.iter().find(|(k, _)| *k == key) { return (*name).into(); }
        const LETTERS: &str = "ASDFHGZXCV§BQWERYT123465=97-80]OU[IP\nLJ'K;\\,/NM.";
        LETTERS.chars().nth(key as usize).filter(|c| !c.is_whitespace()).map_or(format!("Key {key}"), |c| c.to_string())
    }
}

/// Decides when a set of held keys counts as one press.
#[derive(Default)]
pub struct Trigger { held: bool }
impl Trigger {
    /// True once each time every wanted key becomes held. Other keys may be down too: people steer while they press it.
    pub fn step(&mut self, wanted: &[u16], down: &[u16]) -> bool {
        let all = !wanted.is_empty() && wanted.iter().all(|k| down.contains(k));
        let fire = all && !self.held;
        // All of them must be let go once, or one bouncing key would fire twice.
        if all { self.held = true } else if !wanted.iter().any(|k| down.contains(k)) { self.held = false }
        fire
    }
}
/// Learns a new hotkey: the largest group held together, taken when everything is let go.
#[derive(Default)]
pub struct Learner { ready: bool, best: Vec<u16> }
impl Learner {
    pub fn step(&mut self, down: &[u16]) -> Option<Vec<u16>> {
        if !self.ready { self.ready = down.is_empty(); return None; } // the click or key that started this
        if down.is_empty() { return (!self.best.is_empty()).then(|| std::mem::take(&mut self.best)); }
        if down.len() > self.best.len() {
            self.best = down.to_vec();
            self.best.sort_by_key(|&k| order(k));
            self.best.dedup();
            self.best.truncate(MOST);
        }
        None
    }
    pub fn so_far(&self) -> &[u16] { &self.best }
}

pub static LEARNING: AtomicBool = AtomicBool::new(false);
pub static SEEN: Mutex<Vec<u16>> = Mutex::new(Vec::new());
pub fn names(keys: &[u16]) -> Vec<String> {
    static READER: Mutex<Option<Reader>> = Mutex::new(None);
    let mut reader = READER.lock().unwrap();
    if reader.is_none() { *reader = Reader::open(); }
    keys.iter().map(|&k| reader.as_ref().map_or(format!("Key {k}"), |r| r.name(k))).collect()
}

/// Watches the keyboard for as long as the app runs.
pub fn watch(wanted: impl Fn() -> Vec<u16> + Send + 'static, pressed: impl Fn() + Send + 'static, learned: impl Fn(Vec<u16>) + Send + 'static) {
    thread::spawn(move || loop {
        let Some(reader) = Reader::open() else { thread::sleep(Duration::from_secs(10)); continue };
        let (mut trigger, mut learner, mut since) = (Trigger::default(), None::<Learner>, Instant::now());
        loop {
            thread::sleep(Duration::from_millis(8));
            if LEARNING.load(Ordering::Relaxed) {
                let mut down = reader.down(None);
                down.dedup();
                let l = learner.get_or_insert_with(|| { since = Instant::now(); Learner::default() });
                let result = l.step(&down);
                *SEEN.lock().unwrap() = l.so_far().to_vec();
                if result.is_some() || since.elapsed() > Duration::from_secs(20) {
                    LEARNING.store(false, Ordering::Relaxed);
                    if let Some(keys) = result { if !is_escape(&keys) { learned(keys); } }
                }
                trigger.held = true; // setting the hotkey must not also save a clip
                continue;
            }
            learner = None;
            let keys = wanted();
            if trigger.step(&keys, &reader.down(Some(&keys))) { pressed(); }
        }
    });
}
fn is_escape(keys: &[u16]) -> bool { keys == [if cfg!(windows) { 0x1B } else if cfg!(target_os = "macos") { 53 } else { 9 }] }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn one_key_or_several_fire_once_per_press() {
        let mut t = Trigger::default();
        assert!(t.step(&[7], &[7]) && !t.step(&[7], &[7]) && !t.step(&[7], &[]) && t.step(&[7], &[7]));
        let mut t = Trigger::default();
        assert!(!t.step(&[30, 31, 32], &[30, 31]));
        assert!(t.step(&[30, 31, 32], &[17, 30, 31, 32]), "steering at the same time is fine");
        assert!(!t.step(&[30, 31, 32], &[30, 31]) && !t.step(&[30, 31, 32], &[30, 31, 32]), "a bouncing key is one press");
        t.step(&[30, 31, 32], &[17]);
        assert!(t.step(&[30, 31, 32], &[30, 31, 32]));
        assert!(!Trigger::default().step(&[], &[5]));
    }
    #[test]
    fn a_new_hotkey_is_the_largest_group_held_together() {
        let mut l = Learner::default();
        for down in [&[5][..], &[], &[], &[40], &[40, 41], &[40, 41, 42], &[41]] { assert_eq!(l.step(down), None); }
        assert_eq!(l.step(&[]), Some(vec![40, 41, 42]));
        let mut l = Learner::default();
        l.step(&[]); l.step(&[90]);
        assert_eq!(l.step(&[]), Some(vec![90]));
    }
    #[test]
    fn modifiers_come_first_in_the_name() {
        let mut l = Learner::default();
        let mut shown = DEFAULT.to_vec();
        shown.reverse();
        l.step(&[]); l.step(&shown);
        let keys = l.step(&[]).unwrap();
        assert_eq!(keys.last(), Some(&DEFAULT[2]));
    }
}
