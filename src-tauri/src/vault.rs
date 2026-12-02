//! Desktop credential vault. The system keychain holds only a random 32-byte master key
//! (Windows Credential Manager limits one entry to 2560 bytes); the credential record itself
//! is AES-256-GCM encrypted into `credentials.bin` under the app data directory.
use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const SERVICE: &str = "app.koma.image";
const ACCOUNT: &str = "credentials-master-key";
const NONCE: usize = 12;

#[derive(serde::Serialize)]
pub struct Loaded {
    text: Option<String>,
    /// The previous file could not be decrypted and was kept aside instead of being overwritten.
    discarded: bool,
}

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建数据目录：{e}"))?;
    Ok(dir.join("credentials.bin"))
}

fn master(create: bool) -> Result<Option<Aes256Gcm>, String> {
    let entry = keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| format!("无法打开系统钥匙串：{e}"))?;
    match entry.get_secret() {
        Ok(bytes) if bytes.len() == 32 => Ok(Some(Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&bytes)))),
        Ok(_) => Err("系统钥匙串中的主密钥格式无效".into()),
        Err(keyring::Error::NoEntry) if create => {
            let key = Aes256Gcm::generate_key(OsRng);
            entry.set_secret(key.as_slice()).map_err(|e| format!("无法写入系统钥匙串：{e}"))?;
            Ok(Some(Aes256Gcm::new(&key)))
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("无法读取系统钥匙串：{e}")),
    }
}

#[tauri::command]
pub fn vault_read(app: AppHandle) -> Result<Loaded, String> {
    let path = file(&app)?;
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Loaded { text: None, discarded: false }),
        Err(e) => return Err(format!("无法读取凭据文件：{e}")),
    };
    // A keychain access error is reported as is; only a missing key or bad ciphertext discards.
    let text = master(false)?.and_then(|cipher| {
        if bytes.len() <= NONCE {
            return None;
        }
        let (nonce, body) = bytes.split_at(NONCE);
        let plain = cipher.decrypt(Nonce::from_slice(nonce), body).ok()?;
        String::from_utf8(plain).ok()
    });
    if text.is_some() {
        return Ok(Loaded { text, discarded: false });
    }
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    fs::rename(&path, path.with_extension(format!("unreadable-{stamp}.bin")))
        .map_err(|e| format!("无法保留无法解密的凭据文件：{e}"))?;
    Ok(Loaded { text: None, discarded: true })
}

#[tauri::command]
pub fn vault_write(app: AppHandle, text: String) -> Result<(), String> {
    let cipher = master(true)?.ok_or("系统钥匙串主密钥不可用")?;
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    let body = cipher.encrypt(&nonce, text.as_bytes()).map_err(|_| "凭据加密失败".to_string())?;
    let path = file(&app)?;
    let staged = path.with_extension("tmp");
    fs::write(&staged, [nonce.as_slice(), &body].concat()).map_err(|e| format!("无法写入凭据文件：{e}"))?;
    fs::rename(&staged, &path).map_err(|e| format!("无法写入凭据文件：{e}"))
}

#[tauri::command]
pub fn vault_clear(app: AppHandle) -> Result<(), String> {
    match fs::remove_file(file(&app)?) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(format!("无法删除凭据文件：{e}")),
        _ => Ok(()),
    }
}
