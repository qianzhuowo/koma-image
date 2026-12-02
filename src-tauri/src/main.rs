// Koma Image desktop shell: serves the same `dist/` build as the static site.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod vault;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![vault::vault_read, vault::vault_write, vault::vault_clear])
        .run(tauri::generate_context!())
        .expect("Koma Image desktop failed to start");
}
