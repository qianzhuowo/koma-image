//! Desktop default working folder. The user picks one ordinary folder; Koma reads and writes only inside it
//! (history and the other project files the web build writes through `writeProjectFiles`). The page never
//! sends absolute paths: it sends project-relative paths, and every command resolves them under the chosen
//! root and refuses anything that leaves it. The chosen path lives in `workdir.json` under the app config
//! directory, outside backups and history files.
use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// Lock file inside the folder: an OS file lock, so other processes and other windows see "occupied".
pub const LOCK_FILE: &str = ".koma-writer.lock";

#[derive(Default)]
pub struct Workdir {
    root: Mutex<Option<PathBuf>>,
    /// The held lock: window label, page token and the locked file. A reload of that window (a new page
    /// token) takes it over; a late unlock from the old page then no longer matches.
    lock: Mutex<Option<(String, String, File)>>,
}

#[derive(Serialize, Deserialize, Default)]
struct Saved {
    path: Option<String>,
}

#[derive(Serialize)]
pub struct State {
    /// Absolute path of the chosen folder; shown in settings only.
    path: Option<String>,
    name: String,
    /// Why the chosen folder cannot be used now; empty when it can.
    error: String,
}

fn config(app: &AppHandle<impl Runtime>) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建设置目录：{e}"))?;
    Ok(dir.join("workdir.json"))
}

fn load(app: &AppHandle<impl Runtime>) -> Option<PathBuf> {
    let text = fs::read_to_string(config(app).ok()?).ok()?;
    serde_json::from_str::<Saved>(&text).ok()?.path.map(PathBuf::from)
}

fn state_of(root: Option<&Path>) -> State {
    let Some(root) = root else { return State { path: None, name: String::new(), error: String::new() } };
    let name = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| root.display().to_string());
    let error = match fs::metadata(root) {
        Ok(m) if m.is_dir() => String::new(),
        Ok(_) => "不是文件夹".into(),
        Err(e) if e.kind() == ErrorKind::NotFound => "文件夹不存在".into(),
        Err(e) => e.to_string(),
    };
    State { path: Some(root.display().to_string()), name, error }
}

impl Workdir {
    fn root(&self, app: &AppHandle<impl Runtime>) -> Option<PathBuf> {
        let mut root = self.root.lock().unwrap();
        if root.is_none() {
            *root = load(app);
        }
        root.clone()
    }
    fn set(&self, app: &AppHandle<impl Runtime>, path: Option<PathBuf>) -> Result<(), String> {
        let saved = Saved { path: path.as_ref().map(|p| p.display().to_string()) };
        fs::write(config(app)?, serde_json::to_string(&saved).map_err(|e| e.to_string())?).map_err(|e| format!("无法保存默认工作目录：{e}"))?;
        *self.lock.lock().unwrap() = None;
        *self.root.lock().unwrap() = path;
        Ok(())
    }
    /// Commands that touch files need the lock: only the window holding it writes.
    fn held(&self, app: &AppHandle<impl Runtime>, window: &str) -> Result<PathBuf, String> {
        let root = self.root(app).ok_or("尚未选择默认工作目录")?;
        match &*self.lock.lock().unwrap() {
            Some((owner, _, _)) if owner == window => Ok(root),
            _ => Err("默认工作目录未被本窗口占用".into()),
        }
    }
}

/// `a/b/c.json` under `root`; empty, `.`, `..`, drive, backslash and control parts are refused, and the
/// deepest existing ancestor must still be inside the root after following links.
pub fn resolve(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let bad = || format!("路径超出默认工作目录：{relative}");
    if relative.is_empty() {
        return Err(bad());
    }
    let mut path = root.to_path_buf();
    for part in relative.split('/') {
        if part.is_empty() || part == "." || part == ".." || part.chars().any(|c| c == '\\' || c == ':' || c.is_control()) {
            return Err(bad());
        }
        let mut components = Path::new(part).components();
        if !matches!((components.next(), components.next()), (Some(Component::Normal(_)), None)) {
            return Err(bad());
        }
        path.push(part);
    }
    let base = fs::canonicalize(root).map_err(|e| format!("默认工作目录不可用：{e}"))?;
    let mut existing = path.as_path();
    while fs::symlink_metadata(existing).is_err() {
        existing = existing.parent().ok_or_else(bad)?;
    }
    if !fs::canonicalize(existing).map_err(|e| e.to_string())?.starts_with(&base) {
        return Err(bad());
    }
    Ok(path)
}

/// Write beside the target and rename over it, so a failed write never leaves half a file.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = path.parent().ok_or("路径无效")?;
    fs::create_dir_all(dir).map_err(|e| format!("无法创建文件夹：{e}"))?;
    let name = path.file_name().ok_or("路径无效")?.to_string_lossy();
    let temp = dir.join(format!(".{name}.koma-{}.tmp", std::process::id()));
    let result = (|| {
        let mut file = File::create(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, path)
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&temp);
        return Err(format!("写入失败：{e}"));
    }
    Ok(())
}

fn not_found(e: &std::io::Error) -> bool {
    e.kind() == ErrorKind::NotFound
}

#[tauri::command]
pub fn workdir_state(app: AppHandle, workdir: tauri::State<Workdir>) -> State {
    state_of(workdir.root(&app).as_deref())
}

/// The native folder dialog; None when the user cancels.
#[tauri::command]
pub async fn workdir_pick(app: AppHandle, workdir: tauri::State<'_, Workdir>) -> Result<Option<State>, String> {
    let picked = app.dialog().file().set_title("选择 Koma 默认工作目录").blocking_pick_folder();
    let Some(picked) = picked else { return Ok(None) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    workdir.set(&app, Some(path.clone()))?;
    Ok(Some(state_of(Some(&path))))
}

#[tauri::command]
pub fn workdir_forget(app: AppHandle, workdir: tauri::State<Workdir>) -> Result<(), String> {
    workdir.set(&app, None)
}

/// Opens the folder in the system file manager.
#[tauri::command]
pub fn workdir_reveal(app: AppHandle, workdir: tauri::State<Workdir>) -> Result<(), String> {
    let root = workdir.root(&app).ok_or("尚未选择默认工作目录")?;
    let program = if cfg!(target_os = "windows") { "explorer" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::process::Command::new(program).arg(&root).spawn().map(|_| ()).map_err(|e| format!("无法打开文件夹：{e}"))
}

/// Take the writer lock for this window. False while another window or process holds it.
#[tauri::command]
pub fn workdir_lock(app: AppHandle, window: WebviewWindow, workdir: tauri::State<Workdir>, token: String) -> Result<bool, String> {
    let root = workdir.root(&app).ok_or("尚未选择默认工作目录")?;
    let mut held = workdir.lock.lock().unwrap();
    match held.as_mut() {
        // The same window again means it reloaded: the old page is gone.
        Some((owner, page, _)) if owner == window.label() => { *page = token; return Ok(true); }
        Some(_) => return Ok(false),
        None => {}
    }
    let file = OpenOptions::new().create(true).truncate(false).write(true).open(root.join(LOCK_FILE)).map_err(|e| format!("无法打开锁文件：{e}"))?;
    match file.try_lock() {
        Ok(()) => { *held = Some((window.label().to_string(), token, file)); Ok(true) }
        Err(fs::TryLockError::WouldBlock) => Ok(false),
        Err(fs::TryLockError::Error(e)) => Err(format!("无法加锁：{e}")),
    }
}

#[tauri::command]
pub fn workdir_unlock(window: WebviewWindow, workdir: tauri::State<Workdir>, token: String) {
    let mut held = workdir.lock.lock().unwrap();
    if matches!(&*held, Some((owner, page, _)) if owner == window.label() && *page == token) {
        *held = None;
    }
}

#[derive(Serialize)]
pub struct Text {
    text: String,
    version: String,
}

#[tauri::command]
pub fn workdir_read(app: AppHandle, window: WebviewWindow, workdir: tauri::State<Workdir>, path: String, limit: u64) -> Result<Option<Text>, String> {
    let file = resolve(&workdir.held(&app, window.label())?, &path)?;
    let meta = match fs::metadata(&file) { Ok(m) => m, Err(e) if not_found(&e) => return Ok(None), Err(e) => return Err(e.to_string()) };
    if meta.len() > limit {
        return Err(format!("文件超过 {} KB", limit / 1024));
    }
    let modified = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis());
    let text = fs::read_to_string(&file).map_err(|e| e.to_string())?;
    Ok(Some(Text { text, version: format!("{modified}:{}", meta.len()) }))
}

/// "file", "dir" or "none".
#[tauri::command]
pub fn workdir_kind(app: AppHandle, window: WebviewWindow, workdir: tauri::State<Workdir>, path: String) -> Result<&'static str, String> {
    let file = resolve(&workdir.held(&app, window.label())?, &path)?;
    Ok(match fs::metadata(&file) { Ok(m) if m.is_dir() => "dir", Ok(_) => "file", Err(e) if not_found(&e) => "none", Err(e) => return Err(e.to_string()) })
}

/// Raw bytes; a missing file is the error `NotFound`.
#[tauri::command]
pub fn workdir_bytes(app: AppHandle, window: WebviewWindow, workdir: tauri::State<Workdir>, path: String) -> Result<Response, String> {
    let file = resolve(&workdir.held(&app, window.label())?, &path)?;
    match fs::read(&file) { Ok(bytes) => Ok(Response::new(bytes)), Err(e) if not_found(&e) => Err("NotFound".into()), Err(e) => Err(e.to_string()) }
}

/// Body: the raw bytes. Header `x-koma-path`: the percent-encoded relative path.
#[tauri::command]
pub fn workdir_write(app: AppHandle, window: WebviewWindow, workdir: tauri::State<Workdir>, request: Request<'_>) -> Result<(), String> {
    let encoded = request.headers().get("x-koma-path").and_then(|v| v.to_str().ok()).ok_or("缺少路径")?;
    let path = percent_decode(encoded)?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err("写入内容必须是二进制".into()) };
    write_atomic(&resolve(&workdir.held(&app, window.label())?, &path)?, bytes)
}

#[tauri::command]
pub fn workdir_remove(app: AppHandle, window: WebviewWindow, workdir: tauri::State<Workdir>, path: String, recursive: bool) -> Result<(), String> {
    let file = resolve(&workdir.held(&app, window.label())?, &path)?;
    let result = match fs::symlink_metadata(&file) {
        Ok(m) if m.is_dir() => if recursive { fs::remove_dir_all(&file) } else { fs::remove_dir(&file) },
        Ok(_) => fs::remove_file(&file),
        Err(e) => Err(e),
    };
    match result { Ok(()) => Ok(()), Err(e) if not_found(&e) => Ok(()), Err(e) => Err(e.to_string()) }
}

/// Names directly inside a folder: its files, or its folders with `folders`; a missing folder lists nothing.
#[tauri::command]
pub fn workdir_list(app: AppHandle, window: WebviewWindow, workdir: tauri::State<Workdir>, path: String, folders: bool) -> Result<Vec<String>, String> {
    let dir = resolve(&workdir.held(&app, window.label())?, &path)?;
    let entries = match fs::read_dir(&dir) { Ok(e) => e, Err(e) if not_found(&e) => return Ok(vec![]), Err(e) => return Err(e.to_string()) };
    let mut names: Vec<String> = entries.filter_map(|e| e.ok()).filter(|e| e.file_type().map_or(false, |t| if folders { t.is_dir() } else { t.is_file() }))
        .map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    Ok(names)
}

pub fn percent_decode(text: &str) -> Result<String, String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = text.get(i + 1..i + 3).ok_or("路径编码无效")?;
            out.push(u8::from_str_radix(hex, 16).map_err(|_| "路径编码无效")?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "路径编码无效".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("koma-workdir-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn resolve_stays_inside_the_root() {
        let root = temp("resolve");
        assert_eq!(resolve(&root, "history/ask/a.json").unwrap(), root.join("history").join("ask").join("a.json"));
        assert!(resolve(&root, "history/图.png").is_ok());
        for bad in ["", "/etc", "a//b", "../x", "a/../../x", "a/./b", "C:/x", "a\\b", "a/b:c", "a\u{0}b"] {
            assert!(resolve(&root, bad).is_err(), "{bad:?}");
        }
        let outside = temp("outside");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_dir(&outside, root.join("link")).is_ok();
        #[cfg(unix)]
        let linked = true;
        if linked {
            assert!(resolve(&root, "link/x.json").is_err(), "a link out of the root is refused");
        }
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn atomic_write_replaces_whole_and_leaves_no_temp() {
        let root = temp("write");
        let file = root.join("history").join("a.json");
        write_atomic(&file, b"old").unwrap();
        write_atomic(&file, b"new").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"new");
        // A target that is a folder cannot be replaced; the folder stays and no temp file is left.
        fs::create_dir_all(root.join("history").join("d.json")).unwrap();
        assert!(write_atomic(&root.join("history").join("d.json"), b"x").is_err());
        let names: Vec<_> = fs::read_dir(root.join("history")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        assert!(names.iter().all(|n| !n.ends_with(".tmp")), "{names:?}");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn lock_file_excludes_a_second_holder() {
        let root = temp("lock");
        let open = || OpenOptions::new().create(true).truncate(false).write(true).open(root.join(LOCK_FILE)).unwrap();
        let first = open();
        first.try_lock().unwrap();
        assert!(matches!(open().try_lock(), Err(fs::TryLockError::WouldBlock)));
        drop(first);
        let again = open();
        again.try_lock().unwrap();
        drop(again);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn percent_decoding() {
        assert_eq!(percent_decode("history%2Fask%2F%E5%9B%BE.png").unwrap(), "history/ask/图.png");
        assert!(percent_decode("%zz").is_err());
        assert!(percent_decode("%E5").is_err());
    }
}
