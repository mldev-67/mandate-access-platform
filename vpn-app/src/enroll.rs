use crate::crypto::{VpnProfile, generate_wireguard_keypair, protect_secret};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, Error as RustlsError, RootCertStore, SignatureScheme};
use serde::Deserialize;
use std::sync::Arc;
use std::time::Duration;

#[derive(Debug)]
struct LabCertVerifier;

impl ServerCertVerifier for LabCertVerifier {
    fn verify_server_cert(
        &self,
        _end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, RustlsError> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, RustlsError> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, RustlsError> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        vec![
            SignatureScheme::ECDSA_NISTP256_SHA256,
            SignatureScheme::ECDSA_NISTP384_SHA384,
            SignatureScheme::RSA_PSS_SHA256,
            SignatureScheme::RSA_PSS_SHA384,
            SignatureScheme::RSA_PKCS1_SHA256,
            SignatureScheme::ED25519,
        ]
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EnrollResponse {
    profile: String,
    login: String,
    label: String,
    ip: String,
    address: String,
    dns: String,
    allowed_ips: String,
    endpoint: String,
    server_public_key: String,
    ca_cert_pem: Option<String>,
    portal_url: Option<String>,
}

fn build_agent(allow_lab_tls: bool) -> ureq::Agent {
    let provider = rustls::crypto::ring::default_provider();
    let tls_cfg = if allow_lab_tls {
        ClientConfig::builder_with_provider(Arc::new(provider))
            .with_safe_default_protocol_versions()
            .expect("tls versions")
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(LabCertVerifier))
            .with_no_client_auth()
    } else {
        let mut roots = RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        ClientConfig::builder_with_provider(Arc::new(provider))
            .with_safe_default_protocol_versions()
            .expect("tls versions")
            .with_root_certificates(roots)
            .with_no_client_auth()
    };

    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(12))
        .tls_config(Arc::new(tls_cfg))
        .build()
}

/// Zero-knowledge enrollment:
/// 1. Generates X25519 WireGuard keypair locally.
/// 2. Sends ONLY the public key + single-use activation code to server.
/// 3. Protects the private key locally via Windows DPAPI (or 0600 on Unix).
pub fn enroll_device(
    server_url: &str,
    code: &str,
    device_name: &str,
    allow_lab_tls: bool,
) -> Result<VpnProfile, String> {
    let base = server_url.trim().trim_end_matches('/');
    if base.is_empty()
        || (!base.starts_with("https://") && !(allow_lab_tls && base.starts_with("http://")))
    {
        return Err(
            "Требуется HTTPS-адрес сервера (http:// разрешён только в лабораторном режиме)".into(),
        );
    }
    if code.trim().len() < 8 {
        return Err("Введите одноразовый код активации (SVR-...)".into());
    }

    let (priv_key, pub_key) = generate_wireguard_keypair();
    let url = format!("{base}/enroll/vpn");
    let agent = build_agent(allow_lab_tls);

    let resp = agent
        .post(&url)
        .set("Content-Type", "application/json")
        .send_json(ureq::json!({
            "code": code.trim(),
            "publicKey": pub_key,
            "deviceName": device_name.trim()
        }));

    match resp {
        Ok(ok) => {
            let data: EnrollResponse = ok
                .into_json()
                .map_err(|e| format!("Некорректный ответ сервера: {e}"))?;
            let (private_key_protected, dpapi) = protect_secret(&priv_key);
            Ok(VpnProfile {
                id: data.profile,
                label: data.label,
                login: data.login,
                ip: data.ip,
                address: data.address,
                dns: data.dns,
                allowed_ips: data.allowed_ips,
                endpoint: data.endpoint,
                server_public_key: data.server_public_key,
                private_key_protected,
                dpapi,
                source: "enrolled".into(),
                portal_url: data
                    .portal_url
                    .unwrap_or_else(|| "https://portal.sever.net/".into()),
                ca_cert_pem: data.ca_cert_pem,
            })
        }
        Err(ureq::Error::Status(_, r)) => {
            let text = r.into_string().unwrap_or_default();
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text)
                && let Some(msg) = v["message"].as_str()
            {
                return Err(msg.to_string());
            }
            Err("Сервер отклонил код активации".into())
        }
        Err(ureq::Error::Transport(t)) => {
            Err(format!("Нет связи с сервером активации: {t}"))
        }
    }
}
