# Sever

Corporate authority, mandate (MChD), seal, and access management platform for multi-entity holdings.

> **Disclaimer:** This is a demonstration and training platform using synthetic data. Integrations with the Federal Tax Service (FNS), certification authorities, and external document management systems are simulated. The service does not transmit documents to government agencies or issue legally binding qualified electronic signatures.

---

## Key Capabilities

- **Multi-entity holding & PostgreSQL RLS:** Models holding companies with multiple legal entities, departments, and cross-company employment (separating the person, employment contract, and individual position assignments). Tenant isolation is enforced directly at the database level via PostgreSQL Row-Level Security (`portal_web` runs without superuser or `BYPASSRLS` privileges).
- **Digital Mandates (MChD):** End-to-end approval workflow (`Employee → Department Manager → Legal Counsel → Director → FNS receipt simulation`). Direct return-for-revision to the employee skips redundant re-approvals; server-side XML generation; no direct reissue of active mandates.
- **Smart Dismissal & Revocation:** Dismissals route to the director **only** when the employee holds active or pending mandates; otherwise offboarding starts automatically. Internal access and seals are blocked immediately even during FNS outages, with idempotency keys and optimistic locking (`version`) preventing duplicates and race conditions. Includes single-page printable **Form T-8** PDF generation and a progressive **interactive authority graph**.
- **HR & Employee Workflows:**
  - Leave requests (**vacation, maternity, sick leave**) from the personal cabinet for all roles except `director`, `hr`, and `legal` — confirming scans (PDF/PNG/JPEG, verified via magic bytes, max 2 MiB) are **required** for sick and maternity leave. HR approves or rejects with a mandatory reason.
  - Authority withdrawal requests (`request-revoke` / `revoke-reject`) sent by HR directly from the employee card to the director without dismissing the employee.
  - Physical seal custody tracking (legal department storage, employee seal requests, HR handoff/return, legal confirmation, discrepancy and loss statuses).
  - Eight career-move workflows (position changes, cross-company transfers, additional positions) with strict prohibition on self-approval.
- **Exception-Based Security (InfoSec):** Unified holding-wide view across all legal entities without re-authentication and without exposing private VPN keys. Clean dismissals complete automatically; InfoSec receives alerts and manual confirmation tasks **only** on real failures or discrepancies (mail delivery failure, FNS outage/lost response, missing/lost seal).
- **N.I.K.A. AI Assistant:** Local `Qwen 3.5 (4B)` via Ollama + ChromaDB RAG. Strictly separates public knowledge-base Q&A (`mode: qa`, returning clickable document links without exposing internal `KB-`/`LAW-` IDs) from server-side private register checks (`mode: topic`). No personal data, mandates, or chat history are sent to the LLM.
- **Append-Only Audit Log & Incremental Archive:** Separate `security_log.audit` schema with read-only `audit_reader` and append-only `audit_writer` roles. `audit-copy` performs incremental binary `COPY` (`WHERE id > last_id`) every 5 seconds with automatic count-mismatch fallback and periodic full integrity reconciliation.
- **Mobile Client & VPN App:** Cross-platform **Expo 52 / React Native** app (`mobile/`) with fail-closed biometric/PIN lock, demo mode, and live API client aligned with backend routes, plus a **WireGuard** desktop VPN client (`vpn-app/`).

---

## Architecture

| Layer | Technology |
| --- | --- |
| **Backend API** | Rust, Axum 0.8, Tokio (minimal feature set), SQLx, Reqwest (shared `OnceLock` pool) |
| **Database** | PostgreSQL with Row-Level Security (`portal_web` non-superuser role) |
| **Identity & 2FA** | Keycloak 26 (non-root `uid=1000`), OpenID Connect, mandatory TOTP (`CONFIGURE_TOTP`) |
| **Network & Proxy** | WireGuard VPN (`10.77.0.1`), NGINX with CSP, HSTS, XFO, Permissions-Policy, privacy-safe access logs |
| **Web Frontend** | React 19, TypeScript (`strict`, zero `any`), Vite 7 (`manualChunks`: `vendor`, `icons`, lazy routes), Manrope font |
| **Mobile App** | Expo SDK 52, React Native 0.76, TypeScript (`mobile/`) |
| **AI Assistant** | Local Qwen 3.5 (4B) via Ollama + ChromaDB RAG (or built-in rule fallback) |
| **Observability & Backup** | Prometheus, Grafana (12 panels), Mailpit, automated `pg_dump` backups with restore rehearsal |

### Repository Layout

```text
.
├── .github/workflows/ci.yml   # CI: rustfmt, clippy -D warnings, cargo test, web/mobile checks, hygiene
├── Cargo.toml / Cargo.lock    # Rust API workspace
├── compose.yaml               # Local 11-service stack (12 with optional local model)
├── compose.meridian.yaml      # Multi-entity holding dataset override
├── docs/verification.md       # Verification & acceptance log
├── infra/                     # Dockerfiles, NGINX config, Keycloak theme, audit sync, backup, monitoring
├── mobile/                    # Expo / React Native mobile app (Android, iOS, Web)
├── src/
│   ├── main.rs                # Router, shared HTTP client, startup
│   ├── core/                  # Core infra (auth.rs, read.rs, worker.rs, metrics.rs, notify.rs)
│   ├── sql/                   # Schema, RLS policies, and seed datasets (7 .sql files)
│   ├── commands/              # Domain handlers (mod.rs, validate.rs, office.rs, cases.rs, tests.rs)
│   ├── hr_moves/              # Personal cards & career moves (mod.rs, personal_cards.rs, moves.rs, tests.rs)
│   ├── leave.rs               # Vacation/maternity/sick requests with magic-byte scan validation
│   ├── assistant.rs           # N.I.K.A. RAG & private portal check routing
│   ├── enroll.rs              # One-time VPN invite activation with bounded rate limiting
│   ├── counterparty.rs        # Art. 189 Civil Code counterparty notices & RPA revocation tasks
│   ├── workspace.rs           # Internal mail, chats, meetings, and file sharing
│   └── admin.rs               # Admin account/session management
├── tests/
│   ├── accept / accept-meridian / demo.mjs
│   ├── e2e/                   # 13 Playwright & integration .mjs scripts
│   └── checks/                # 5 shell scripts (RLS, audit SQL, VPN client, offices)
├── vpn-app/                   # Desktop WireGuard VPN client (Rust)
└── web/src/                   # React + TypeScript + Vite web portal
    ├── main.tsx               # Entry point and routing
    ├── api/                   # http.ts, http.test.ts, model.ts
    ├── app/                   # chrome.tsx, ErrorBoundary.tsx, themeWave.ts
    ├── components/            # Shared UI (ui, formFields, NotificationsBell, Notify, Fns)
    ├── features/              # Domain views (mandates, dismissal, seals, hr, security, dashboards, workspace, assistant, ops)
    └── styles/                # style.css, administration.css, audit.css, workspace.css
```

---

## Quick Start (Local Stack)

### Prerequisites

- Docker with Compose and Linux WireGuard kernel support (on macOS, provided by Docker Desktop)
- Node.js 22+ and npm
- OpenSSL 3
- Rust toolchain (only needed for local builds/tests outside Docker)

### Launch

```sh
./run
(cd web && npx playwright install chromium)
./run ps
node tests/demo.mjs irina
```

Each `node tests/demo.mjs <login>` command opens Chromium through an isolated WireGuard profile. On first login, scan the QR code in an authenticator app (TOTP) and enter the generated 6-digit code. Generated credentials are stored strictly inside `.local/passwords.json` (never committed).

- `./run up -d` — restart services without rebuilding.
- `./run stop` — stop services while preserving volumes.
- Never commit or publish `.local/`, QR codes, session cookies, or database dumps.

### Optional Local Model

```sh
./infra/fetch-model && ./run up -d
```

Verifies model weight checksums and launches the local model inside an isolated network. If the model is unavailable, built-in rule routing and private portal checks remain operational.

---

## Demo Roles (Base 3-Entity Dataset)

| Login | Role | Key Flows |
| --- | --- | --- |
| `maria` | Employee (Tomsk) | Mandate requests, leave requests, seal requests, Contract #18 |
| `lawyer` | Legal Counsel | Review wording, return directly to employee, or approve for director |
| `mikhail` | Director | One-click XML mandate signing, revocation, dismissal approval |
| `irina` | HR | Registry, hiring, dismissal, T-8 PDF, leave queue, seal handoff, power revoke requests |
| `denis` | InfoSec | Holding-wide oversight, audit log, devices, FNS outage simulator |
| `anna` | Procurement | Active MChD-2048, seal PC-017, signing and approval |
| `ivan` | Dual-Employer User | Two legal entities with isolated permissions |
| `support` | IT Support | Tickets and equipment |
| `pavel`, `olga`, `lawyer2` | Novosibirsk Entity | Logistics shipment and entity-scoped rights |
| `vera`, `lidia`, `ilya`, `lawyer3` | Kemerovo Entity | Receiving and accounting reconciliation |
| `staff10` | Sysadmin | Accounts, session termination, device key revocation |
| `staff11` | DBA | PostgreSQL health, backup reports, Grafana |
| `staff12` | Dept. Manager | Team overview and access request approval |
| `auditor` | Auditor | Read-only event log within role scope |

---

## Key Workflows to Demo

1. **Mandate Lifecycle:** Submit a new mandate request as `maria`, return it with a remark as `lawyer`, fix it as `maria` (goes straight back to `lawyer`), approve, and sign as `mikhail`. FNS receipt confirmation arrives in ~3–5 seconds.
2. **FNS Outage & Resilience:** Switch FNS mode to *Lost response* or *Offline* as `denis` (InfoSec). Signing is blocked server-side, revocations queue safely with exponential backoff (`5s`, `30s`, `2m`, `10m`, `30m`), and switching back to *Online* reconciles pending operations automatically without duplicate execution.
3. **Dismissal & Authority Graph:** Initiate dismissal for `anna` as `irina`. If active mandates exist, the director receives the dismissal request; otherwise offboarding starts automatically. Open the **interactive authority graph** to watch permissions deactivate progressively and export **Form T-8** on a single A4 page.
4. **Leave Requests & Seal Requests:** Submit a sick or maternity leave request with a PDF/PNG/JPEG scan from an employee's cabinet; approve or reject (with reason) as HR. Request a free seal stored in the legal department from the **Seals** tab.
5. **InfoSec Exception Model:** Confirm that clean dismissals complete without requiring manual InfoSec approval, while mail failures, FNS outages, and seal discrepancies surface immediately in InfoSec alerts and control queues.

---

## Verification & Tests

### Fast Local Checks (matching CI)

```sh
# Backend (Rust)
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked

# Web Frontend
cd web && npm test && npm run lint && npm run build && cd ..

# Mobile Client
cd mobile && npm run typecheck && npm test && cd ..

# Audit Sync Script
sh -n infra/audit/sync.sh
```

Current automated unit test suite:
- **27** Rust unit tests (`commands`, `hr_moves`, `leave`, `assistant`, `enroll`, `read`, `worker`, `workspace`)
- **7** Web HTTP/error unit tests (`node:test`)
- **8** Mobile fail-closed biometric/PIN lock unit tests (`node:test`)

### Full Docker Integration Suite

```sh
./tests/accept quick       # Ephemeral isolated stack: RLS, audit, 3 offices, monitoring, backups
./tests/accept business    # MChD, shipment, VPN workflows
./tests/accept security    # HR moves, audit immutability, files, backup restore, RBAC
```

---

## Monitoring, Backups & Isolated Audit Host

- **Grafana:** `https://portal.sever.net/monitor/d/sever/overview` (accessible to DBA and InfoSec via active portal session, 12 dashboards).
- **Backups:** Automated PostgreSQL dumps every 10 minutes with integrity checksums and ~3-day retention. Run `./infra/backup/rehearse` to test non-destructive restore in an isolated offline container.
- **Isolated Audit Archive:** Deploy `infra/audit/isolated.yaml` on a separate InfoSec-owned host over VPN with its own secrets (`AUDIT_VPN_NETWORK`, `SOURCE_HOST`, `SEVER_DB`, `AUDIT_READER_PASS`, `ARCHIVE_ROOT_PASS`, `AUDIT_WRITER_PASS`):

```sh
docker compose --env-file /etc/sever/security.env -f infra/audit/isolated.yaml up -d --wait
```

---

## Known Boundaries (Demo Scope)

- Branch offices and workstations are modeled as isolated Docker networks and containers.
- FNS, certification authority, and external ECM/ELMA exchanges are simulated locally in PostgreSQL; production deployment requires certified CryptoPro / qualified signature integration and live SMEV/FNS gateways.
- The mobile client ships with a standalone Android APK build configuration (Expo SDK 52); native iOS IPA requires Apple Developer signing / EAS Build.
- Cross-server isolated audit hosting and WAL-level point-in-time recovery are documented for production hardening and not enabled in the single-host demo stack.
- Never deploy with `.local/` credentials from a demo setup; regenerate all secrets and distribute device keys per user.
