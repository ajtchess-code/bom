use std::{fs, path::Path};
fn main() {
    // The crest and fonts are the website's own. Copy them instead of keeping them twice.
    let site = Path::new("../../apps/dashboard/public");
    let _ = fs::create_dir_all("ui/assets");
    for file in ["misfit/crest.webp", "fonts/inter-latin-wght-normal.woff2", "fonts/inter-latin-ext-wght-normal.woff2", "fonts/inter-cyrillic-wght-normal.woff2", "fonts/fragment-mono-latin-400-normal.woff2"] {
        let from = site.join(file);
        println!("cargo:rerun-if-changed={}", from.display());
        fs::copy(&from, Path::new("ui/assets").join(from.file_name().unwrap())).unwrap_or_else(|e| panic!("{}: {e}", from.display()));
    }
    #[allow(unused_mut)]
    let mut attributes = tauri_build::Attributes::new();
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        attributes = attributes.windows_attributes(tauri_build::WindowsAttributes::new().app_manifest(include_str!("windows.manifest")));
    }
    tauri_build::try_build(attributes).expect("build");
}
