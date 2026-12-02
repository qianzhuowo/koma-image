// Koma Image desktop shell: serves the same `dist/` build as the static site.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .run(tauri::generate_context!())
        .expect("Koma Image desktop failed to start");
}
