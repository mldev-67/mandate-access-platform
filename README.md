# Mandate Access Platform

Self-hosted corporate platform for managing **machine-readable powers of attorney (MChD / PoA)**, employee lifecycle and offboarding workflows, counterparty revocation notices, RPA/API-key revocation controls, and **Zero-Trust WireGuard VPN access**.

> All seed data in this repository is strictly synthetic and fictional (`example.test`, `+7900000xxxx`). No production secrets, certificates, VPN keys, personal data, or reports are included.

## Architecture

The stack runs as 11 isolated Docker Compose services. Only the WireGuard tunnel (`UDP 51828`) is exposed externally; application services live on internal Docker networks (`edge`, `data`, `vault`, `monitor`, `inference`).

| Service | Stack | Role |
| --- | --- | --- |
| `api` | Rust, Axum 0.8, Tokio, SQLx 0.8 | REST API, MChD lifecycle, Zero-Knowledge `/enroll/vpn`, counterparty notice workflow, RPA control, background workers |
| `nginx` | NGINX, TLS | Reverse proxy bound strictly to `10.77.0.1:443` (`portal.sever.net`, `office.sever.net`, `login.sever.net`, `/enroll/vpn`) |
| `vpn` | WireGuard `wg0`, `dnsmasq`, `iptables` | Encrypted tunnel (`10.77.0.1/24`), internal DNS `*.sever.net`, peer sync every 2 s from `GET /internal/peers` |
| `db` | PostgreSQL 18 | Primary `portal` DB (24 tables under Row-Level Security) + Keycloak `identity` DB; runtime role `portal_web` without `BYPASSRLS` |
| `keycloak` | Keycloak 26.4 (OIDC) | PKCE S256 auth, TOTP, step-up (`428`), registration disabled |
| `mail` | Mailpit v1.27 | Local SMTP/HTTP mailbox (`:8025`) for offboarding and counterparty notifications (with simulated SMS) |
| `archive` | PostgreSQL 18 | Isolated append-only security audit vault |
| `audit-copy` | PostgreSQL 18 + `sync.sh` | Replicates `security_log.audit` into `archive` (~5 s interval) |
| `backup` | PostgreSQL 18 + `snapshot.sh` | Periodic DB snapshots with verification every 10 min |
| `prometheus` | Prometheus v3.5.0 | Scrapes `/internal/metrics` on the internal network |
| `grafana` | Grafana 12.3.3 | Monitoring UI at `/monitor/` gated by `auth_request /internal/monitor` (`security`, `dba`) |

## Port & Access Control Model

1. **Host perimeter (Docker Compose + `.local/env`)**: exposes only `${VPN_BIND}:${VPN_PORT}:51828/udp`. All other networks use `internal: true`.
2. **Container firewall (`infra/net.sh`)**: `FORWARD DROP`; from `wg0` to `10.77.0.1` allows only TCP `443` and TCP/UDP `53`; non-`wg0` traffic to `10.77.0.1` is dropped.
3. **Reverse proxy (`infra/nginx.conf`)**: listens only on `10.77.0.1:443`; unknown SNI hosts get `ssl_reject_handshake`.
4. **Application layer (Rust API)**: listens internally on `0.0.0.0:8080` (never exposed publicly), syncs active WireGuard public keys via `GET /internal/peers` (`GW_TOKEN`), validates `X-Device`, `Host`, session, roles, and PostgreSQL RLS.

## Key Features

- **Zero-Knowledge VPN Enrollment (`POST /enroll/vpn`)**: client generates X25519 keypair locally and redeems a single-use `SVR-XXXX-XXXX-XXXX-XXXX` invite code (stored as SHA-256 hash). `SECURITY DEFINER` function `public.consume_vpn_invite` allocates `10.77.0.2–10.77.0.254` under an advisory lock and writes an audit record.
- **Revocation & Counterparty Notices (Civil Code Art. 189 workflow)**: offboarding creates notification records strictly for counterparties linked to the departing employee (`employee_counterparty`), executed by the `legal` role (email via Mailpit, simulated SMS, or EDO/letter with mandatory `evidenceRef`), plus automated employee notice and a mandatory `revoke_automation` task for RPA/API-key signers.
- **Compact Desktop VPN Client (`vpn-app/`)**: pure Rust `eframe`/`egui` client (`360×610`) for Windows and macOS (split-DNS `/etc/resolver/sever.net`, DPAPI / `0600` key storage, drag-and-drop `.conf`/`.crt`).
  - Prebuilt installers (`wireguard-amd64.msi`) and lab CA certs are intentionally excluded from git. To embed them in a local build, place `assets/SeverLabCA.crt` and `assets/win/wireguard-amd64.msi` before compiling (official signed WireGuard v0.5.3 MSI SHA-256: `76fcec042c5989c5b816cd32eaed1e5b1c3b998a4b1c9eca55f299e3314ef7e4`).

## Project Layout

```text
.
├── src/                  # Rust Axum API, workers, SQL schema, RLS policies, synthetic seeds
├── web/                  # React 19 + TypeScript + Vite 7 portal frontend
├── vpn-app/              # Cross-platform WireGuard desktop client (Rust / egui)
├── infra/                # Dockerfiles, nginx.conf, net.sh, init.mjs, Keycloak theme, audit/backup/monitoring
├── tests/                # Integration & E2E test scripts
├── compose.yaml          # Base multi-service stack
└── compose.meridian.yaml # Extended holding-structure override
```

## Quick Start (Local)

```sh
# 1. Generate local secrets, WireGuard server keys, and lab CA into .local/ (gitignored)
node infra/init.mjs

# 2. Build frontend
cd web && npm ci && npm run build && cd ..

# 3. Start stack
docker compose -f compose.yaml --env-file .local/env up -d --build
```

## Verification

```sh
cargo fmt --check && cargo test --locked && cargo clippy --locked --all-targets -- -D warnings
cd web && npm run build
cd ../vpn-app && cargo test
```
