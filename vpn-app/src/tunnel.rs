use crate::crypto::{VpnProfile, app_data_dir, build_wg_conf, set_private_permissions};
use std::fs;
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;

pub const TUNNEL_NAME: &str = "SeverVPN";
#[cfg(has_embedded_ca)]
pub const EMBEDDED_CA_PEM: &str = include_str!("../assets/SeverLabCA.crt");
#[cfg(not(has_embedded_ca))]
pub const EMBEDDED_CA_PEM: &str = "";
#[cfg(all(windows, has_embedded_wg_msi))]
const EMBEDDED_WG_MSI: &[u8] = include_bytes!("../assets/win/wireguard-amd64.msi");
#[cfg(all(windows, not(has_embedded_wg_msi)))]
const EMBEDDED_WG_MSI: &[u8] = &[];

#[derive(Debug, Clone, Default)]
pub struct DiagResult {
    pub wireguard_installed: bool,
    pub wireguard_detail: String,
    pub gateway_ok: bool,
    pub gateway_detail: String,
    pub tunnel_https_ok: bool,
    pub tunnel_https_detail: String,
    pub ca_saved: bool,
}

fn find_wireguard_exe() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        for candidate in [
            r"C:\Program Files\WireGuard\wireguard.exe",
            r"C:\Program Files (x86)\WireGuard\wireguard.exe",
        ] {
            let p = PathBuf::from(candidate);
            if p.exists() {
                return Some(p);
            }
        }
        None
    }
    #[cfg(not(windows))]
    {
        for candidate in [
            "/opt/homebrew/bin/wg-quick",
            "/usr/local/bin/wg-quick",
            "/usr/bin/wg-quick",
        ] {
            let p = PathBuf::from(candidate);
            if p.exists() {
                return Some(p);
            }
        }
        None
    }
}

pub fn wireguard_available() -> bool {
    find_wireguard_exe().is_some()
}

pub fn open_wireguard_download() {
    let _ = open::that("https://www.wireguard.com/install/");
}

#[cfg(windows)]
pub fn install_embedded_wireguard() -> Result<String, String> {
    if wireguard_available() {
        return Ok("WireGuard уже установлен".into());
    }
    let dir = app_data_dir().join("tmp");
    let _ = fs::create_dir_all(&dir);
    if EMBEDDED_WG_MSI.is_empty() {
        open_wireguard_download();
        return Err("В открытой сборке MSI не встроен — открыта официальная страница загрузки WireGuard".into());
    }
    let msi_path = dir.join("wireguard-amd64.msi");
    fs::write(&msi_path, EMBEDDED_WG_MSI)
        .map_err(|e| format!("Не удалось распаковать установщик WireGuard: {e}"))?;

    let msiexec = PathBuf::from(r"C:\Windows\System32\msiexec.exe");
    let args = format!(
        "/i \"{}\" /qn /norestart DO_NOT_LAUNCH=1",
        msi_path.to_string_lossy()
    );
    if let Err(e) = run_elevated(&msiexec, &args) {
        let _ = fs::remove_file(&msi_path);
        return Err(e);
    }

    // Wait up to 90s for silent MSI installation to finish.
    let mut installed = false;
    for _ in 0..180 {
        std::thread::sleep(Duration::from_millis(500));
        if wireguard_available() {
            installed = true;
            // Give msiexec a moment to finish cleanup/release file lock.
            std::thread::sleep(Duration::from_millis(1200));
            break;
        }
    }
    let _ = fs::remove_file(&msi_path);
    if installed {
        Ok("Драйвер WireGuard установлен".into())
    } else {
        Err("Установка WireGuard не завершилась за 90 сек. Подтвердите окно UAC и повторите.".into())
    }
}

#[cfg(not(windows))]
pub fn install_embedded_wireguard() -> Result<String, String> {
    if wireguard_available() {
        Ok("wg-quick уже установлен".into())
    } else {
        Err("На macOS установите wireguard-tools: brew install wireguard-tools".into())
    }
}

pub fn ensure_embedded_ca_saved() -> Result<PathBuf, String> {
    let p = ca_file_path();
    if !p.exists() {
        save_ca_cert(EMBEDDED_CA_PEM)?;
    }
    Ok(p)
}

#[cfg(windows)]
#[allow(dead_code)]
pub fn is_ca_installed_user() -> bool {
    Command::new("certutil")
        .args(["-user", "-verifystore", "Root", "Sever lab CA"])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(target_os = "macos")]
pub fn is_ca_trusted() -> bool {
    Command::new("/usr/bin/security")
        .args(["dump-trust-settings", "-d"])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).contains("Sever lab CA"))
        .unwrap_or(false)
}

#[cfg(not(target_os = "macos"))]
pub fn is_ca_trusted() -> bool {
    ca_file_path().exists()
}

pub fn macos_trust_command() -> String {
    let p = ca_file_path();
    format!(
        "sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain \"{}\"",
        p.display()
    )
}

pub fn open_portal(url: &str) {
    let normalized = url.replace("sever.test", "sever.net");
    let target = if normalized.starts_with("https://") && !normalized.contains(":8443") {
        normalized
    } else {
        "https://portal.sever.net/".to_string()
    };
    let _ = open::that(&target);
}

fn temp_conf_path() -> PathBuf {
    let dir = app_data_dir().join("tmp");
    let _ = fs::create_dir_all(&dir);
    dir.join(format!("{TUNNEL_NAME}.conf"))
}

pub fn wipe_temp_conf() {
    let path = temp_conf_path();
    if path.exists() {
        if let Ok(len) = fs::metadata(&path).map(|m| m.len() as usize) {
            let zeros = vec![0u8; len.min(65536)];
            let _ = fs::write(&path, zeros);
        }
        let _ = fs::remove_file(&path);
    }
}

pub fn ca_file_path() -> PathBuf {
    app_data_dir().join("SeverLabCA.crt")
}

pub fn save_ca_cert(pem: &str) -> Result<PathBuf, String> {
    if !pem.contains("BEGIN CERTIFICATE") {
        return Err("Некорректный формат сертификата CA".into());
    }
    let path = ca_file_path();
    fs::write(&path, pem).map_err(|e| format!("Не удалось сохранить CA: {e}"))?;
    Ok(path)
}

pub fn install_ca_cert(pem_opt: Option<&str>) -> Result<String, String> {
    let path = if let Some(pem) = pem_opt {
        save_ca_cert(pem)?
    } else {
        ensure_embedded_ca_saved()?
    };

    #[cfg(windows)]
    {
        let out = Command::new("certutil")
            .args(["-addstore", "-user", "Root", &path.to_string_lossy()])
            .output()
            .map_err(|e| format!("Не удалось запустить certutil: {e}"))?;
        if out.status.success() {
            Ok("Сертификат Sever lab CA установлен в доверенные".into())
        } else {
            Err("Установка сертификата отменена или отклонена".into())
        }
    }
    #[cfg(target_os = "macos")]
    {
        if is_ca_trusted() {
            return Ok("Сертификат Sever lab CA уже в доверенных".into());
        }
        let escaped = path.to_string_lossy().replace('\'', "'\\''");
        let script = format!(
            "do shell script \"/usr/bin/security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain '{escaped}'\" with administrator privileges"
        );
        let out = Command::new("osascript")
            .args(["-e", &script])
            .output()
            .map_err(|e| format!("Ошибка запуска osascript: {e}"))?;
        if out.status.success() {
            Ok("Sever lab CA добавлен в доверенные".into())
        } else {
            let err = String::from_utf8_lossy(&out.stderr);
            if err.contains("SecTrustSettings") {
                Err("macOS требует выполнить команду в Терминале (кнопка «Скопировать» ниже)".into())
            } else {
                Err("Установка сертификата отменена".into())
            }
        }
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Ok(format!("Сертификат сохранён: {}", path.display()))
    }
}

#[cfg(windows)]
fn run_elevated(exe: &PathBuf, args: &str) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    let verb = to_wide("runas");
    let file = to_wide(&exe.to_string_lossy());
    let params = to_wide(args);

    let res = unsafe {
        ShellExecuteW(
            ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            params.as_ptr(),
            ptr::null(),
            SW_HIDE,
        )
    };
    if (res as isize) <= 32 {
        return Err("Не удалось получить права администратора (UAC отменён)".into());
    }
    Ok(())
}

pub fn connect(profile: &VpnProfile) -> Result<String, String> {
    // 1. Auto-install embedded official WireGuard driver on Windows if missing (zero manual downloads).
    if !wireguard_available() {
        install_embedded_wireguard()?;
    }

    #[allow(unused_variables)]
    let exe = find_wireguard_exe().ok_or_else(|| {
        if cfg!(windows) {
            "WireGuard for Windows не установлен. Попробуйте кнопку «Установить всё»".to_string()
        } else {
            "wg-quick не найден. Установите wireguard-tools (brew install wireguard-tools)".to_string()
        }
    })?;

    // 2. Ensure public Sever lab CA certificate is saved and trusted on Windows.
    if let Some(ca) = &profile.ca_cert_pem {
        let _ = save_ca_cert(ca);
    } else {
        let _ = ensure_embedded_ca_saved();
    }
    #[cfg(windows)]
    if !is_ca_installed_user() {
        let _ = install_ca_cert(None);
    }

    let conf = build_wg_conf(profile)?;
    let path = temp_conf_path();
    fs::write(&path, conf).map_err(|e| format!("Ошибка записи конфига: {e}"))?;
    set_private_permissions(&path);

    #[cfg(windows)]
    {
        let args = format!("/installtunnelservice \"{}\"", path.to_string_lossy());
        let res = run_elevated(&exe, &args);
        if res.is_err() {
            wipe_temp_conf();
            return res.map(|_| String::new());
        }
        // Wait briefly for tunnel interface to come up so we can safely wipe plaintext conf.
        for _ in 0..16 {
            std::thread::sleep(Duration::from_millis(500));
            if probe_tcp("10.77.0.1:443", Duration::from_millis(400)) {
                wipe_temp_conf();
                return Ok("Туннель активен · portal.sever.net доступен".into());
            }
        }
        wipe_temp_conf();
        Ok("Команда запуска туннеля отправлена в WireGuard".into())
    }

    #[cfg(target_os = "macos")]
    {
        // On macOS, avoid letting wg-quick hijack global DNS (dnsmasq only serves *.sever.net).
        // Instead strip DNS= from the wg-quick config and install a scoped /etc/resolver/sever.net.
        let mac_conf: String = build_wg_conf(profile)?
            .lines()
            .filter(|l| !l.trim_start().to_ascii_lowercase().starts_with("dns"))
            .collect::<Vec<_>>()
            .join("\n")
            + "\n";
        fs::write(&path, mac_conf).map_err(|e| format!("Ошибка записи конфига macOS: {e}"))?;
        set_private_permissions(&path);

        let escaped = path.to_string_lossy().replace('\'', "'\\''");
        let script = format!(
            "do shell script \"export PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/sbin:/usr/sbin; mkdir -p /etc/resolver; rm -f /etc/resolver/sever.test; printf 'nameserver 10.77.0.1\\\\n' > /etc/resolver/sever.net; wg-quick up '{escaped}'\" with administrator privileges"
        );
        let out = Command::new("osascript")
            .args(["-e", &script])
            .output()
            .map_err(|e| format!("Ошибка запуска osascript: {e}"))?;
        if out.status.success() {
            Ok("Туннель активен · portal.sever.net (split-DNS)".into())
        } else {
            wipe_temp_conf();
            let err = String::from_utf8_lossy(&out.stderr);
            Err(format!("Не удалось поднять туннель: {}", err.trim()))
        }
    }

    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        let out = Command::new(&exe)
            .args(["up", &path.to_string_lossy()])
            .output()
            .map_err(|e| format!("Ошибка запуска wg-quick: {e}"))?;
        if out.status.success() {
            Ok("Туннель активен · portal.sever.net доступен".into())
        } else {
            wipe_temp_conf();
            let err = String::from_utf8_lossy(&out.stderr);
            Err(format!("Не удалось поднять туннель: {}", err.trim()))
        }
    }
}

pub fn disconnect() -> Result<String, String> {
    let res = if let Some(exe) = find_wireguard_exe() {
        #[cfg(windows)]
        {
            let args = format!("/uninstalltunnelservice {TUNNEL_NAME}");
            run_elevated(&exe, &args).map(|_| "Туннель отключён".to_string())
        }
        #[cfg(target_os = "macos")]
        {
            let _ = exe;
            let path = temp_conf_path();
            if path.exists() {
                let script = format!(
                    "do shell script \"export PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/sbin:/usr/sbin; wg-quick down '{escaped}'; rm -f /etc/resolver/sever.net /etc/resolver/sever.test\" with administrator privileges",
                    escaped = path.to_string_lossy().replace('\'', "'\\''")
                );
                let out = Command::new("osascript")
                    .args(["-e", &script])
                    .output()
                    .map_err(|e| format!("Ошибка остановки wg-quick: {e}"))?;
                if out.status.success() {
                    Ok("Туннель отключён".to_string())
                } else {
                    let err = String::from_utf8_lossy(&out.stderr);
                    Err(format!("Не удалось остановить туннель: {}", err.trim()))
                }
            } else {
                Ok("Туннель отключён".to_string())
            }
        }
        #[cfg(all(not(windows), not(target_os = "macos")))]
        {
            let path = temp_conf_path();
            if path.exists() {
                let out = Command::new(&exe)
                    .args(["down", &path.to_string_lossy()])
                    .output()
                    .map_err(|e| format!("Ошибка остановки wg-quick: {e}"))?;
                if out.status.success() {
                    Ok("Туннель отключён".to_string())
                } else {
                    Err("Не удалось остановить туннель".to_string())
                }
            } else {
                Ok("Туннель отключён".to_string())
            }
        }
    } else {
        Ok("Туннель отключён".to_string())
    };
    wipe_temp_conf();
    res
}

pub fn probe_tcp(addr: &str, timeout: Duration) -> bool {
    let Ok(iter) = addr.to_socket_addrs() else {
        return false;
    };
    for sa in iter {
        if TcpStream::connect_timeout(&sa, timeout).is_ok() {
            return true;
        }
    }
    false
}

pub fn run_diagnostics(profile: Option<&VpnProfile>) -> DiagResult {
    let wg_ok = wireguard_available();
    let endpoint = profile
        .map(|p| p.endpoint.clone())
        .unwrap_or_else(|| "203.0.113.10:51828".into());
    let host = endpoint.split(':').next().unwrap_or("203.0.113.10");
    let gw_resolved = format!("{host}:22").to_socket_addrs().ok().and_then(|mut i| i.next());
    let gw_ok = match gw_resolved {
        Some(sa) => {
            let ssh_addr = SocketAddr::new(sa.ip(), 22);
            let https_addr = SocketAddr::new(sa.ip(), 8443);
            TcpStream::connect_timeout(&ssh_addr, Duration::from_millis(800)).is_ok()
                || TcpStream::connect_timeout(&https_addr, Duration::from_millis(800)).is_ok()
        }
        None => false,
    };

    let tunnel_ok = probe_tcp("10.77.0.1:443", Duration::from_millis(700));
    DiagResult {
        wireguard_installed: wg_ok,
        wireguard_detail: if wg_ok {
            "Найден"
        } else if cfg!(windows) {
            "Нужно установить WireGuard"
        } else {
            "Нужен wg-quick"
        }
        .into(),
        gateway_ok: gw_ok,
        gateway_detail: if gw_ok {
            format!("{host} доступен")
        } else {
            format!("{host} недоступен")
        },
        tunnel_https_ok: tunnel_ok,
        tunnel_https_detail: if tunnel_ok {
            "10.77.0.1:443 отвечает"
        } else {
            "Туннель не активен"
        }
        .into(),
        ca_saved: ca_file_path().exists(),
    }
}
