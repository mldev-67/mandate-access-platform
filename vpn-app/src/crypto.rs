use base64::{Engine, engine::general_purpose::STANDARD as B64};
use rand_core::OsRng;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use x25519_dalek::{PublicKey, StaticSecret};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VpnProfile {
    pub id: String,
    pub label: String,
    pub login: String,
    pub ip: String,
    pub address: String,
    pub dns: String,
    pub allowed_ips: String,
    pub endpoint: String,
    pub server_public_key: String,
    /// Encrypted (Windows DPAPI + base64) or raw base64 private key (protected by 0600 on Unix).
    pub private_key_protected: String,
    pub dpapi: bool,
    pub source: String, // "enrolled" | "imported"
    pub portal_url: String,
    #[serde(default)]
    pub ca_cert_pem: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppState {
    pub theme_dark: bool,
    pub enroll_server: String,
    pub auto_open_portal: bool,
    pub allow_lab_tls: bool,
    pub selected_id: Option<String>,
    pub profiles: Vec<VpnProfile>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            theme_dark: false,
            enroll_server: "https://portal.sever.net".into(),
            auto_open_portal: false,
            allow_lab_tls: false,
            selected_id: None,
            profiles: Vec::new(),
        }
    }
}

pub fn generate_wireguard_keypair() -> (String, String) {
    let secret = StaticSecret::random_from_rng(OsRng);
    let public = PublicKey::from(&secret);
    let priv_b64 = B64.encode(secret.to_bytes());
    let pub_b64 = B64.encode(public.as_bytes());
    (priv_b64, pub_b64)
}

pub fn validate_key_b64(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let bytes = B64
        .decode(trimmed)
        .map_err(|_| "Ключ WireGuard должен быть в формате Base64".to_string())?;
    if bytes.len() != 32 || bytes.iter().all(|&b| b == 0) {
        return Err("Ключ WireGuard должен быть длиной 32 байта".into());
    }
    Ok(B64.encode(bytes))
}

#[cfg(windows)]
pub fn protect_secret(plain: &str) -> (String, bool) {
    use std::ptr;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData,
    };

    let input = plain.as_bytes();
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: input.len() as u32,
        pbData: input.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &in_blob,
            ptr::null(),
            ptr::null(),
            ptr::null_mut(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok != 0 && !out_blob.pbData.is_null() {
        let slice = unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) };
        let encoded = B64.encode(slice);
        unsafe { LocalFree(out_blob.pbData as _) };
        (encoded, true)
    } else {
        (plain.to_string(), false)
    }
}

#[cfg(windows)]
pub fn unprotect_secret(stored: &str, dpapi: bool) -> Result<String, String> {
    if !dpapi {
        return Ok(stored.to_string());
    }
    use std::ptr;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptUnprotectData,
    };

    let bytes = B64
        .decode(stored.trim())
        .map_err(|_| "Не удалось декодировать защищённый ключ".to_string())?;
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &in_blob,
            ptr::null_mut(),
            ptr::null(),
            ptr::null_mut(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 || out_blob.pbData.is_null() {
        return Err("Не удалось расшифровать ключ через Windows DPAPI".into());
    }
    let slice = unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) };
    let res = String::from_utf8(slice.to_vec())
        .map_err(|_| "Повреждённые данные ключа".to_string());
    unsafe { LocalFree(out_blob.pbData as _) };
    res
}

#[cfg(not(windows))]
pub fn protect_secret(plain: &str) -> (String, bool) {
    (plain.to_string(), false)
}

#[cfg(not(windows))]
pub fn unprotect_secret(stored: &str, _dpapi: bool) -> Result<String, String> {
    Ok(stored.to_string())
}

pub fn storage_backend_label() -> &'static str {
    if cfg!(windows) {
        "Windows DPAPI"
    } else {
        "Локальный файл (0600)"
    }
}

pub fn app_data_dir() -> PathBuf {
    if let Some(proj) = directories::ProjectDirs::from("ru", "Sever", "SeverVPN") {
        let dir = proj.data_local_dir().to_path_buf();
        let _ = fs::create_dir_all(&dir);
        dir
    } else {
        let dir = std::env::temp_dir().join("sever-vpn");
        let _ = fs::create_dir_all(&dir);
        dir
    }
}

fn state_path() -> PathBuf {
    app_data_dir().join("state.json")
}

pub fn load_state() -> AppState {
    let path = state_path();
    let mut state: AppState = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let mut migrated = false;
    if state.enroll_server.contains(":8443") || state.enroll_server.contains("sever.test") {
        state.enroll_server = "https://portal.sever.net".into();
        migrated = true;
    }
    for p in &mut state.profiles {
        if p.portal_url.contains("sever.test") || p.portal_url.contains(":8443") {
            p.portal_url = "https://portal.sever.net/".into();
            migrated = true;
        }
    }
    if migrated {
        let _ = save_state(&state);
    }
    state
}

pub fn save_state(state: &AppState) -> Result<(), String> {
    let path = state_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Не удалось создать папку данных: {e}"))?;
    }
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("Ошибка сериализации настроек: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Не удалось сохранить настройки: {e}"))?;
    set_private_permissions(&path);
    Ok(())
}

#[cfg(unix)]
pub fn set_private_permissions(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(meta) = fs::metadata(path) {
        let mut perms = meta.permissions();
        perms.set_mode(0o600);
        let _ = fs::set_permissions(path, perms);
    }
}

#[cfg(not(unix))]
pub fn set_private_permissions(_path: &Path) {}

pub fn build_wg_conf(profile: &VpnProfile) -> Result<String, String> {
    let priv_key = unprotect_secret(&profile.private_key_protected, profile.dpapi)?;
    let priv_key = validate_key_b64(&priv_key)?;
    let pub_key = validate_key_b64(&profile.server_public_key)?;
    Ok(format!(
        "[Interface]\nPrivateKey = {priv_key}\nAddress = {}\nDNS = {}\n\n[Peer]\nPublicKey = {pub_key}\nAllowedIPs = {}\nEndpoint = {}\nPersistentKeepalive = 25\n",
        profile.address, profile.dns, profile.allowed_ips, profile.endpoint
    ))
}

pub fn parse_wg_conf(content: &str, default_label: &str) -> Result<VpnProfile, String> {
    let mut section = String::new();
    let mut private_key = None;
    let mut address = None;
    let mut dns = Some("10.77.0.1".to_string());
    let mut server_pub = None;
    let mut allowed_ips = Some("10.77.0.1/32".to_string());
    let mut endpoint = None;

    for raw in content.lines() {
        let line = raw.split('#').next().unwrap_or("").trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line.to_ascii_lowercase();
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().to_string();
            match (section.as_str(), key.as_str()) {
                ("[interface]", "privatekey") => private_key = Some(val),
                ("[interface]", "address") => address = Some(val),
                ("[interface]", "dns") => dns = Some(val),
                ("[peer]", "publickey") => server_pub = Some(val),
                ("[peer]", "allowedips") => allowed_ips = Some(val),
                ("[peer]", "endpoint") => endpoint = Some(val),
                _ => {}
            }
        }
    }

    let priv_key = validate_key_b64(
        &private_key.ok_or_else(|| "В файле .conf не найден PrivateKey".to_string())?,
    )?;
    let address = address.ok_or_else(|| "В файле .conf не найден Address".to_string())?;
    let server_public_key = validate_key_b64(
        &server_pub.ok_or_else(|| "В файле .conf не найден [Peer] PublicKey".to_string())?,
    )?;
    let endpoint = endpoint.ok_or_else(|| "В файле .conf не найден Endpoint".to_string())?;

    let ip = address
        .split('/')
        .next()
        .unwrap_or(&address)
        .trim()
        .to_string();
    let (private_key_protected, dpapi) = protect_secret(&priv_key);
    let label = default_label.trim();
    let id = format!(
        "imp-{}",
        ip.replace('.', "-")
    );

    Ok(VpnProfile {
        id,
        label: if label.is_empty() {
            format!("Импорт · {ip}")
        } else {
            label.to_string()
        },
        login: label.to_string(),
        ip,
        address,
        dns: dns.unwrap_or_else(|| "10.77.0.1".into()),
        allowed_ips: allowed_ips.unwrap_or_else(|| "10.77.0.1/32".into()),
        endpoint,
        server_public_key,
        private_key_protected,
        dpapi,
        source: "imported".into(),
        portal_url: "https://portal.sever.net/".into(),
        ca_cert_pem: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keygen_produces_valid_wireguard_keys() {
        let (priv_k, pub_k) = generate_wireguard_keypair();
        assert_eq!(B64.decode(&priv_k).unwrap().len(), 32);
        assert_eq!(B64.decode(&pub_k).unwrap().len(), 32);
        assert_ne!(priv_k, pub_k);
    }

    #[test]
    fn parse_and_build_conf_roundtrip() {
        let (priv_k, _) = generate_wireguard_keypair();
        let (_, srv_pub) = generate_wireguard_keypair();
        let sample = format!(
            "[Interface]\nPrivateKey = {priv_k}\nAddress = 10.77.0.8/32\nDNS = 10.77.0.1\n\n[Peer]\nPublicKey = {srv_pub}\nAllowedIPs = 10.77.0.1/32\nEndpoint = 198.51.100.10:51828\n"
        );
        let p = parse_wg_conf(&sample, "pl_hr").unwrap();
        assert_eq!(p.ip, "10.77.0.8");
        let built = build_wg_conf(&p).unwrap();
        assert!(built.contains(&priv_k));
        assert!(built.contains(&srv_pub));
    }
}
