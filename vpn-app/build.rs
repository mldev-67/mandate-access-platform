use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo::rustc-check-cfg=cfg(has_embedded_ca)");
    println!("cargo::rustc-check-cfg=cfg(has_embedded_wg_msi)");
    println!("cargo:rerun-if-changed=assets/app.ico");
    println!("cargo:rerun-if-changed=assets/app.rc");
    println!("cargo:rerun-if-changed=assets/SeverLabCA.crt");
    println!("cargo:rerun-if-changed=assets/win/wireguard-amd64.msi");

    if std::path::Path::new("assets/SeverLabCA.crt").exists() {
        println!("cargo:rustc-cfg=has_embedded_ca");
    }
    if std::path::Path::new("assets/win/wireguard-amd64.msi").exists() {
        println!("cargo:rustc-cfg=has_embedded_wg_msi");
    }

    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
        let res_path = out_dir.join("app_icon.o");
        let status = Command::new("x86_64-w64-mingw32-windres")
            .args(["assets/app.rc", "-O", "coff", "-o"])
            .arg(&res_path)
            .status();
        match status {
            Ok(s) if s.success() => {
                println!("cargo:rustc-link-arg={}", res_path.display());
            }
            Ok(s) => panic!("windres failed with status {s}"),
            Err(e) => panic!("failed to run x86_64-w64-mingw32-windres: {e}"),
        }
    }
}
