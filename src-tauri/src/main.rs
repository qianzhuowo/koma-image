// Koma Image desktop shell: serves the same `dist/` build as the static site.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod vault;
mod workdir;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(workdir::Workdir::default())
        .invoke_handler(tauri::generate_handler![
            vault::vault_read,
            vault::vault_write,
            vault::vault_clear,
            workdir::workdir_state,
            workdir::workdir_pick,
            workdir::workdir_forget,
            workdir::workdir_reveal,
            workdir::workdir_lock,
            workdir::workdir_unlock,
            workdir::workdir_read,
            workdir::workdir_kind,
            workdir::workdir_bytes,
            workdir::workdir_write,
            workdir::workdir_remove,
            workdir::workdir_list
        ])
        .run(tauri::generate_context!())
        .expect("Koma Image desktop failed to start");
}
