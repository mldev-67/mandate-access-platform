#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod crypto;
mod enroll;
mod tunnel;

use crypto::{
    AppState, VpnProfile, load_state, parse_wg_conf, save_state, storage_backend_label,
};
use eframe::egui::{
    self, Align, Align2, Color32, CornerRadius, FontData, FontDefinitions, FontFamily, FontId,
    Frame, Label, Layout, Margin, Pos2, Rect, RichText, Sense, Shape, Stroke, Vec2,
};
use std::fs;
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};
use tunnel::DiagResult;

const FONT_MEDIUM: &[u8] = include_bytes!("../assets/Manrope-Medium.ttf");
const FONT_BOLD: &[u8] = include_bytes!("../assets/Manrope-Bold.ttf");
const APP_ICON_RGBA: &[u8] = include_bytes!("../assets/icon-128.rgba");

#[derive(Clone, Copy, PartialEq)]
enum Tab {
    Vpn,
    Profiles,
    Network,
    Settings,
}

#[derive(Clone, Copy, PartialEq)]
enum ConnState {
    Disconnected,
    Connecting,
    Connected,
}

enum WorkerMsg {
    Enrolled(Result<VpnProfile, String>),
    Connected(Result<String, String>),
    Disconnected(Result<String, String>),
    Diag(DiagResult),
    CaResult(Result<String, String>),
    WgInstalled(Result<String, String>),
}

struct SeverVpnApp {
    state: AppState,
    tab: Tab,
    conn: ConnState,
    connected_at: Option<Instant>,
    status_msg: Option<(bool, String)>,
    busy: bool,
    rx: Option<Receiver<WorkerMsg>>,
    enroll_code: String,
    device_name: String,
    show_enroll_form: bool,
    show_paste_conf: bool,
    paste_conf_text: String,
    paste_conf_label: String,
    diag: DiagResult,
    ca_trusted: bool,
    show_mac_ca_cmd: bool,
    last_probe: Instant,
}

impl SeverVpnApp {
    fn new(cc: &eframe::CreationContext<'_>) -> Self {
        install_fonts(&cc.egui_ctx);
        let state = load_state();
        let host_label = std::env::var("COMPUTERNAME")
            .or_else(|_| std::env::var("HOSTNAME"))
            .unwrap_or_else(|_| {
                if cfg!(windows) {
                    "Windows ПК".into()
                } else {
                    "MacBook".into()
                }
            });
        let wg_ok = tunnel::wireguard_available();
        let ca_trusted = tunnel::is_ca_trusted();
        let diag = DiagResult {
            wireguard_installed: wg_ok,
            wireguard_detail: if wg_ok {
                if cfg!(windows) {
                    "wireguard.exe".into()
                } else {
                    "wg-quick".into()
                }
            } else if cfg!(windows) {
                "Вшит в клиент".into()
            } else {
                "Нужен wg-quick".into()
            },
            gateway_ok: false,
            gateway_detail: "198.51.100.10".into(),
            tunnel_https_ok: false,
            tunnel_https_detail: "portal.sever.net".into(),
            ca_saved: true,
        };
        Self {
            state,
            tab: Tab::Vpn,
            conn: ConnState::Disconnected,
            connected_at: None,
            status_msg: None,
            busy: false,
            rx: None,
            enroll_code: String::new(),
            device_name: host_label,
            show_enroll_form: false,
            show_paste_conf: false,
            paste_conf_text: String::new(),
            paste_conf_label: String::new(),
            diag,
            ca_trusted,
            show_mac_ca_cmd: false,
            last_probe: Instant::now() - Duration::from_secs(10),
        }
    }

    fn selected_profile(&self) -> Option<&VpnProfile> {
        let id = self.state.selected_id.as_deref()?;
        self.state.profiles.iter().find(|p| p.id == id)
    }

    fn persist(&mut self) {
        if let Err(e) = save_state(&self.state) {
            self.status_msg = Some((true, e));
        }
    }

    fn spawn<F>(&mut self, f: F)
    where
        F: FnOnce() -> WorkerMsg + Send + 'static,
    {
        let (tx, rx) = mpsc::channel();
        self.busy = true;
        self.rx = Some(rx);
        std::thread::spawn(move || {
            let _ = tx.send(f());
        });
    }

    fn poll_worker(&mut self) {
        let msg = self.rx.as_ref().and_then(|rx| rx.try_recv().ok());
        if let Some(m) = msg {
            self.busy = false;
            self.rx = None;
            match m {
                WorkerMsg::Enrolled(Ok(profile)) => {
                    let id = profile.id.clone();
                    let label = profile.label.clone();
                    self.state.profiles.retain(|p| p.id != id);
                    self.state.profiles.insert(0, profile);
                    self.state.selected_id = Some(id);
                    self.enroll_code.clear();
                    self.show_enroll_form = false;
                    self.diag.ca_saved = true;
                    self.persist();
                    self.tab = Tab::Vpn;
                    self.status_msg = Some((false, format!("Ключ выпущен: {label}")));
                }
                WorkerMsg::Enrolled(Err(e)) => self.status_msg = Some((true, e)),
                WorkerMsg::Connected(Ok(text)) => {
                    self.conn = ConnState::Connected;
                    self.connected_at = Some(Instant::now());
                    self.diag.tunnel_https_ok = true;
                    self.diag.tunnel_https_detail = "10.77.0.1:443 отвечает".into();
                    self.status_msg = Some((false, text));
                    if self.state.auto_open_portal
                        && let Some(p) = self.selected_profile()
                    {
                        tunnel::open_portal(&p.portal_url);
                    }
                }
                WorkerMsg::Connected(Err(e)) => {
                    self.conn = ConnState::Disconnected;
                    self.connected_at = None;
                    self.status_msg = Some((true, e));
                }
                WorkerMsg::Disconnected(Ok(text)) => {
                    self.conn = ConnState::Disconnected;
                    self.connected_at = None;
                    self.diag.tunnel_https_ok = false;
                    self.diag.tunnel_https_detail = "portal.sever.net".into();
                    self.status_msg = Some((false, text));
                }
                WorkerMsg::Disconnected(Err(e)) => self.status_msg = Some((true, e)),
                WorkerMsg::Diag(d) => {
                    self.diag = d;
                    self.ca_trusted = tunnel::is_ca_trusted();
                    self.status_msg = Some((false, "Диагностика обновлена".into()));
                }
                WorkerMsg::CaResult(Ok(msg)) => {
                    self.ca_trusted = tunnel::is_ca_trusted();
                    self.show_mac_ca_cmd = false;
                    self.status_msg = Some((false, msg));
                }
                WorkerMsg::CaResult(Err(e)) => {
                    #[cfg(target_os = "macos")]
                    {
                        self.show_mac_ca_cmd = true;
                    }
                    self.status_msg = Some((true, e));
                }
                WorkerMsg::WgInstalled(Ok(msg)) => {
                    self.diag.wireguard_installed = tunnel::wireguard_available();
                    self.diag.wireguard_detail = if self.diag.wireguard_installed {
                        "Установлен".into()
                    } else {
                        "Не найден".into()
                    };
                    self.ca_trusted = tunnel::is_ca_trusted();
                    self.status_msg = Some((false, msg));
                }
                WorkerMsg::WgInstalled(Err(e)) => self.status_msg = Some((true, e)),
            }
        }
    }

    fn toggle_connect(&mut self) {
        if self.busy {
            return;
        }
        match self.conn {
            ConnState::Disconnected => {
                let Some(profile) = self.selected_profile().cloned() else {
                    self.tab = Tab::Profiles;
                    self.status_msg = Some((true, "Сначала добавьте .conf или код активации".into()));
                    return;
                };
                self.conn = ConnState::Connecting;
                self.status_msg = None;
                self.spawn(move || WorkerMsg::Connected(tunnel::connect(&profile)));
            }
            ConnState::Connecting | ConnState::Connected => {
                self.spawn(|| WorkerMsg::Disconnected(tunnel::disconnect()));
            }
        }
    }

    fn import_conf_dialog(&mut self) {
        if let Some(path) = rfd::FileDialog::new()
            .add_filter("WireGuard config", &["conf"])
            .pick_file()
        {
            match fs::read_to_string(&path) {
                Ok(content) => {
                    let stem = path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("Импорт");
                    match parse_wg_conf(&content, stem) {
                        Ok(profile) => {
                            let id = profile.id.clone();
                            let lbl = profile.label.clone();
                            self.state.profiles.retain(|p| p.id != id);
                            self.state.profiles.insert(0, profile);
                            self.state.selected_id = Some(id);
                            self.persist();
                            self.tab = Tab::Vpn;
                            self.status_msg = Some((false, format!("Профиль добавлен: {lbl}")));
                        }
                        Err(e) => self.status_msg = Some((true, e)),
                    }
                }
                Err(e) => self.status_msg = Some((true, format!("Ошибка чтения: {e}"))),
            }
        }
    }

    fn palette(&self) -> Palette {
        if self.state.theme_dark {
            Palette {
                bg: Color32::from_rgb(18, 27, 40),
                surface: Color32::from_rgb(27, 39, 56),
                rail: Color32::from_rgb(14, 22, 34),
                line: Color32::from_rgba_unmultiplied(185, 209, 255, 36),
                text: Color32::from_rgb(241, 246, 255),
                subtle: Color32::from_rgb(158, 176, 201),
                accent: Color32::from_rgb(44, 123, 229),
                tint: Color32::from_rgba_unmultiplied(48, 136, 255, 46),
                ok: Color32::from_rgb(48, 209, 88),
                bad: Color32::from_rgb(255, 123, 130),
                bad_bg: Color32::from_rgba_unmultiplied(255, 123, 130, 30),
                ok_bg: Color32::from_rgba_unmultiplied(48, 209, 88, 26),
            }
        } else {
            Palette {
                bg: Color32::from_rgb(245, 249, 254),
                surface: Color32::WHITE,
                rail: Color32::from_rgb(236, 243, 251),
                line: Color32::from_rgba_unmultiplied(27, 69, 118, 30),
                text: Color32::from_rgb(21, 32, 52),
                subtle: Color32::from_rgb(85, 102, 126),
                accent: Color32::from_rgb(9, 94, 200),
                tint: Color32::from_rgba_unmultiplied(14, 107, 239, 25),
                ok: Color32::from_rgb(31, 157, 85),
                bad: Color32::from_rgb(181, 37, 49),
                bad_bg: Color32::from_rgba_unmultiplied(181, 37, 49, 20),
                ok_bg: Color32::from_rgba_unmultiplied(31, 157, 85, 20),
            }
        }
    }

    fn render_vpn_tab(&mut self, ui: &mut egui::Ui, p: &Palette) {
        // Brand header (exact match to mockup)
        ui.horizontal(|ui| {
            let (rect, _) = ui.allocate_exact_size(Vec2::splat(36.0), Sense::hover());
            let mark_col = if self.state.theme_dark {
                Color32::from_rgb(111, 179, 255)
            } else {
                p.accent
            };
            let s = rect.width() / 100.0;
            let pt = |x: f32, y: f32| Pos2::new(rect.left() + x * s, rect.top() + y * s);
            // Open C-ring from top (~-75°) counter-clockwise around left/bottom to right (~+8°)
            let ring_c = pt(44.0, 56.5);
            let ring_r = 31.5 * s;
            let start_a = -1.32_f32;
            let end_a = -6.14_f32;
            let arc_pts: Vec<Pos2> = (0..=36)
                .map(|i| {
                    let t = i as f32 / 36.0;
                    let a = start_a + (end_a - start_a) * t;
                    ring_c + Vec2::new(a.cos() * ring_r, a.sin() * ring_r)
                })
                .collect();
            ui.painter()
                .add(Shape::line(arc_pts, Stroke::new(11.5 * s, mark_col)));
            // Sharp northeast compass arrow matching the new Sever logo
            let arrow = vec![
                pt(37.0, 64.0),
                pt(57.5, 30.5),
                pt(92.0, 9.0),
                pt(66.5, 45.0),
            ];
            ui.painter()
                .add(Shape::convex_polygon(arrow, mark_col, Stroke::NONE));

            ui.add_space(2.0);
            ui.vertical(|ui| {
                ui.spacing_mut().item_spacing.y = 0.0;
                ui.label(
                    RichText::new("Север")
                        .font(FontId::new(16.0, FontFamily::Name("bold".into())))
                        .color(p.text),
                );
                ui.label(RichText::new("Защищённый вход").size(11.0).color(p.subtle));
            });

            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let elapsed = match (self.conn, self.connected_at) {
                    (ConnState::Connected, Some(t)) => {
                        let s = t.elapsed().as_secs();
                        format!("{:02}:{:02}:{:02}", s / 3600, (s % 3600) / 60, s % 60)
                    }
                    _ => "00:00:00".into(),
                };
                let dot_col = match self.conn {
                    ConnState::Connected => p.ok,
                    ConnState::Connecting => p.accent,
                    ConnState::Disconnected => p.subtle,
                };
                Frame::new()
                    .fill(p.surface)
                    .stroke(Stroke::new(1.0_f32, p.line))
                    .corner_radius(CornerRadius::same(20))
                    .inner_margin(Margin::symmetric(9, 4))
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = 5.0;
                            let (r, _) = ui.allocate_exact_size(Vec2::splat(7.0), Sense::hover());
                            ui.painter().circle_filled(r.center(), 3.5, dot_col);
                            ui.label(RichText::new(elapsed).size(11.0).color(p.subtle));
                        });
                    });
            });
        });

        ui.add_space(18.0);

        // Center circular power button (128x128)
        ui.vertical_centered(|ui| {
            let btn_size = 128.0_f32;
            let (rect, resp) = ui.allocate_exact_size(Vec2::splat(btn_size + 26.0), Sense::click());
            let center = rect.center();
            let base_col = match self.conn {
                ConnState::Connected => p.ok,
                ConnState::Connecting => p.accent,
                ConnState::Disconnected => p.accent,
            };

            // Subtle soft shadow halo
            ui.painter().circle_filled(
                center + Vec2::new(0.0, 6.0),
                btn_size * 0.49,
                Color32::from_rgba_unmultiplied(base_col.r(), base_col.g(), base_col.b(), 36),
            );

            if self.conn != ConnState::Disconnected {
                let t = ui.input(|i| i.time) as f32;
                let phase = (t * 0.85).fract();
                let rad = btn_size * 0.5 + phase * 18.0;
                let alpha = ((1.0 - phase) * 90.0) as u8;
                ui.painter().circle_filled(
                    center,
                    rad,
                    Color32::from_rgba_unmultiplied(base_col.r(), base_col.g(), base_col.b(), alpha),
                );
                ui.ctx().request_repaint_after(Duration::from_millis(45));
            }

            let radius = if resp.is_pointer_button_down_on() {
                btn_size * 0.47
            } else {
                btn_size * 0.5
            };
            ui.painter().circle_filled(center, radius, base_col);

            // Power icon
            let icon_c = center + Vec2::new(0.0, -11.0);
            let stroke = Stroke::new(2.8_f32, Color32::WHITE);
            let r_icon = 15.0_f32;
            let pts: Vec<Pos2> = (0..=28)
                .map(|i| {
                    let a = -std::f32::consts::FRAC_PI_2
                        + 0.55
                        + (i as f32 / 28.0) * (std::f32::consts::TAU - 1.10);
                    icon_c + Vec2::new(a.cos() * r_icon, a.sin() * r_icon)
                })
                .collect();
            ui.painter().add(Shape::line(pts, stroke));
            ui.painter().line_segment(
                [icon_c + Vec2::new(0.0, -18.0), icon_c + Vec2::new(0.0, -2.0)],
                stroke,
            );

            let label = match self.conn {
                ConnState::Connected => "Отключить",
                ConnState::Connecting => "Связь…",
                ConnState::Disconnected => "Подключить",
            };
            ui.painter().text(
                center + Vec2::new(0.0, 24.0),
                Align2::CENTER_CENTER,
                label,
                FontId::new(12.5, FontFamily::Name("bold".into())),
                Color32::WHITE,
            );

            if resp.clicked() {
                self.toggle_connect();
            }

            ui.add_space(6.0);
            let status_title = match self.conn {
                ConnState::Connected => "Подключено",
                ConnState::Connecting => "Подключение…",
                ConnState::Disconnected => "Отключено",
            };
            ui.label(
                RichText::new(status_title)
                    .font(FontId::new(18.0, FontFamily::Name("bold".into())))
                    .color(p.text),
            );
            ui.label(
                RichText::new("portal.sever.net доступен только через VPN")
                    .size(11.5)
                    .color(p.subtle),
            );
        });

        ui.add_space(18.0);

        // Compact driver hint if missing
        if !self.diag.wireguard_installed {
            card(ui, p, |ui| {
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.label(
                            RichText::new(if cfg!(windows) {
                                "Драйвер вшит в клиент"
                            } else {
                                "Нужен wg-quick"
                            })
                            .font(FontId::new(12.0, FontFamily::Name("bold".into())))
                            .color(p.text),
                        );
                        ui.label(
                            RichText::new(if cfg!(windows) {
                                "Поставится сам при подключении"
                            } else {
                                "brew install wireguard-tools"
                            })
                            .size(10.5)
                            .color(p.subtle),
                        );
                    });
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if cfg!(windows) && pill_button(ui, p, "Поставить", false, !self.busy) {
                            self.status_msg = Some((false, "Ставим WireGuard и CA…".into()));
                            self.spawn(|| {
                                WorkerMsg::WgInstalled(tunnel::install_embedded_wireguard().map(|m| {
                                    let _ = tunnel::install_ca_cert(None);
                                    format!("{m} · CA готов")
                                }))
                            });
                        }
                    });
                });
            });
            ui.add_space(8.0);
        }

        // Profile selector card
        let active_label = self
            .selected_profile()
            .map(|pr| format!("{} · {}", pr.label, pr.ip))
            .unwrap_or_else(|| "Выбрать профиль".into());
        let resp = card_clickable(ui, p, |ui| {
            ui.horizontal(|ui| {
                ui.vertical(|ui| {
                    ui.spacing_mut().item_spacing.y = 1.0;
                    ui.label(RichText::new("Профиль").size(10.5).color(p.subtle));
                    ui.label(
                        RichText::new(active_label)
                            .font(FontId::new(12.5, FontFamily::Name("bold".into())))
                            .color(p.text),
                    );
                });
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.label(
                        RichText::new("Сменить ›")
                            .font(FontId::new(12.0, FontFamily::Name("bold".into())))
                            .color(p.accent),
                    );
                });
            });
        });
        if resp.clicked() {
            self.tab = Tab::Profiles;
        }

        ui.add_space(8.0);

        // 2x2 Info grid
        let (gw, ip, hs, hs_col, ca_txt, ca_col) = if let Some(pr) = self.selected_profile() {
            let host = pr.endpoint.split(':').next().unwrap_or(&pr.endpoint);
            (
                host.to_string(),
                pr.ip.clone(),
                if self.conn == ConnState::Connected {
                    "Активно"
                } else {
                    "Нет"
                },
                if self.conn == ConnState::Connected {
                    p.ok
                } else {
                    p.subtle
                },
                if self.ca_trusted {
                    "Доверен"
                } else {
                    "Вшит"
                },
                if self.ca_trusted { p.ok } else { p.subtle },
            )
        } else {
            (
                "198.51.100.10".into(),
                "—".into(),
                "Нет",
                p.subtle,
                if self.ca_trusted {
                    "Доверен"
                } else {
                    "Вшит"
                },
                if self.ca_trusted { p.ok } else { p.subtle },
            )
        };

        card(ui, p, |ui| {
            ui.columns(2, |cols| {
                info_cell(&mut cols[0], p, "Шлюз", &gw, p.text);
                info_cell(&mut cols[1], p, "Адрес VPN", &ip, p.text);
            });
            ui.add_space(8.0);
            ui.columns(2, |cols| {
                info_cell(&mut cols[0], p, "Рукопожатие", hs, hs_col);
                info_cell(&mut cols[1], p, "Сертификат CA", ca_txt, ca_col);
            });
        });

        ui.add_space(10.0);

        // Full-width primary portal button
        let portal_url = self
            .selected_profile()
            .map(|pr| pr.portal_url.clone())
            .unwrap_or_else(|| "https://portal.sever.net/".into());
        let enabled = self.conn == ConnState::Connected;
        let fill = if enabled {
            p.accent
        } else {
            Color32::from_rgba_unmultiplied(p.accent.r(), p.accent.g(), p.accent.b(), 125)
        };
        let btn = egui::Button::new(
            RichText::new("Открыть портал «Север» ↗")
                .font(FontId::new(12.5, FontFamily::Name("bold".into())))
                .color(Color32::WHITE),
        )
        .fill(fill)
        .stroke(Stroke::NONE)
        .corner_radius(CornerRadius::same(12))
        .min_size(Vec2::new(ui.available_width(), 40.0));
        if ui.add_enabled(enabled, btn).clicked() {
            tunnel::open_portal(&portal_url);
        }
    }

    fn render_profiles_tab(&mut self, ui: &mut egui::Ui, p: &Palette) {
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("Профили устройств")
                    .font(FontId::new(14.5, FontFamily::Name("bold".into())))
                    .color(p.text),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if pill_button(ui, p, "+ .conf", true, true) {
                    self.import_conf_dialog();
                }
                if pill_button(ui, p, "+ Код", false, true) {
                    self.show_enroll_form = !self.show_enroll_form;
                    self.show_paste_conf = false;
                }
            });
        });
        ui.add_space(10.0);

        if self.show_enroll_form {
            card(ui, p, |ui| {
                ui.label(
                    RichText::new("Активация по коду")
                        .font(FontId::new(12.5, FontFamily::Name("bold".into())))
                        .color(p.text),
                );
                ui.add(
                    Label::new(
                        RichText::new("Ключ рождается на этом ПК. На сервер уходит только публичный ключ.")
                            .size(10.5)
                            .color(p.subtle),
                    )
                    .wrap(),
                );
                ui.add_space(6.0);
                ui.label(RichText::new("Сервер выдачи").size(10.5).color(p.subtle));
                ui.add(
                    egui::TextEdit::singleline(&mut self.state.enroll_server)
                        .desired_width(f32::INFINITY),
                );
                ui.add_space(4.0);
                ui.label(RichText::new("Одноразовый код").size(10.5).color(p.subtle));
                ui.add(
                    egui::TextEdit::singleline(&mut self.enroll_code)
                        .hint_text("SVR-XXXX-XXXX-XXXX-XXXX")
                        .desired_width(f32::INFINITY),
                );
                ui.add_space(4.0);
                ui.label(RichText::new("Устройство").size(10.5).color(p.subtle));
                ui.add(
                    egui::TextEdit::singleline(&mut self.device_name)
                        .desired_width(f32::INFINITY),
                );
                ui.add_space(6.0);
                let submit = egui::Button::new(
                    RichText::new(if self.busy {
                        "Регистрация…"
                    } else {
                        "Выпустить ключ"
                    })
                    .font(FontId::new(12.0, FontFamily::Name("bold".into())))
                    .color(Color32::WHITE),
                )
                .fill(p.accent)
                .stroke(Stroke::NONE)
                .corner_radius(CornerRadius::same(10))
                .min_size(Vec2::new(ui.available_width(), 34.0));
                if ui.add_enabled(!self.busy, submit).clicked() {
                    let srv = self.state.enroll_server.clone();
                    let code = self.enroll_code.clone();
                    let dev = self.device_name.clone();
                    let lab = self.state.allow_lab_tls;
                    self.persist();
                    self.spawn(move || {
                        WorkerMsg::Enrolled(enroll::enroll_device(&srv, &code, &dev, lab))
                    });
                }
            });
            ui.add_space(8.0);
        }

        if self.show_paste_conf {
            card(ui, p, |ui| {
                ui.label(RichText::new("Имя профиля").size(10.5).color(p.subtle));
                ui.add(
                    egui::TextEdit::singleline(&mut self.paste_conf_label)
                        .hint_text("pl_hr")
                        .desired_width(f32::INFINITY),
                );
                ui.add_space(4.0);
                ui.label(RichText::new("Текст .conf").size(10.5).color(p.subtle));
                ui.add(
                    egui::TextEdit::multiline(&mut self.paste_conf_text)
                        .desired_rows(4)
                        .desired_width(f32::INFINITY),
                );
                ui.add_space(6.0);
                if pill_button(ui, p, "Сохранить", true, true) {
                    match parse_wg_conf(&self.paste_conf_text, &self.paste_conf_label) {
                        Ok(pr) => {
                            let id = pr.id.clone();
                            self.state.profiles.retain(|x| x.id != id);
                            self.state.profiles.insert(0, pr);
                            self.state.selected_id = Some(id);
                            self.paste_conf_text.clear();
                            self.show_paste_conf = false;
                            self.persist();
                            self.tab = Tab::Vpn;
                            self.status_msg = Some((false, "Профиль добавлен".into()));
                        }
                        Err(e) => self.status_msg = Some((true, e)),
                    }
                }
            });
            ui.add_space(8.0);
        }

        if self.state.profiles.is_empty() {
            card(ui, p, |ui| {
                ui.label(
                    RichText::new("Пока нет профилей")
                        .font(FontId::new(12.5, FontFamily::Name("bold".into())))
                        .color(p.text),
                );
                ui.add_space(2.0);
                ui.add(
                    Label::new(
                        RichText::new("Перетащите файл .conf прямо в это окно или нажмите «+ .conf» / «+ Код».")
                            .size(11.0)
                            .color(p.subtle),
                    )
                    .wrap(),
                );
            });
        } else {
            let mut select_id = None;
            let mut remove_id = None;
            for pr in &self.state.profiles {
                let is_sel = self.state.selected_id.as_deref() == Some(pr.id.as_str());
                let stroke = Stroke::new(
                    if is_sel { 1.4_f32 } else { 1.0_f32 },
                    if is_sel { p.accent } else { p.line },
                );
                Frame::new()
                    .fill(p.surface)
                    .stroke(stroke)
                    .corner_radius(CornerRadius::same(14))
                    .inner_margin(Margin::symmetric(13, 10))
                    .show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        ui.horizontal(|ui| {
                            let r = ui
                                .vertical(|ui| {
                                    ui.spacing_mut().item_spacing.y = 1.0;
                                    ui.label(
                                        RichText::new(&pr.label)
                                            .font(FontId::new(12.5, FontFamily::Name("bold".into())))
                                            .color(p.text),
                                    );
                                    ui.label(
                                        RichText::new(format!("{}/32", pr.ip))
                                            .size(10.5)
                                            .color(p.subtle),
                                    );
                                })
                                .response
                                .interact(Sense::click());
                            if r.clicked() {
                                select_id = Some(pr.id.clone());
                            }
                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                if ui
                                    .add(
                                        egui::Button::new(
                                            RichText::new("×").size(13.0).color(p.subtle),
                                        )
                                        .fill(Color32::TRANSPARENT)
                                        .stroke(Stroke::NONE),
                                    )
                                    .clicked()
                                {
                                    remove_id = Some(pr.id.clone());
                                }
                                if is_sel {
                                    status_pill(ui, p, "Актив", p.accent);
                                } else {
                                    status_pill(ui, p, "Готов", p.subtle);
                                }
                            });
                        });
                    });
                ui.add_space(6.0);
            }
            if let Some(id) = select_id {
                self.state.selected_id = Some(id);
                self.persist();
            }
            if let Some(id) = remove_id {
                self.state.profiles.retain(|x| x.id != id);
                if self.state.selected_id.as_deref() == Some(id.as_str()) {
                    self.state.selected_id = self.state.profiles.first().map(|x| x.id.clone());
                }
                self.persist();
            }
        }

        ui.add_space(6.0);
        if ui
            .link(
                RichText::new("Вставить текст .conf вручную")
                    .size(11.0)
                    .color(p.accent),
            )
            .clicked()
        {
            self.show_paste_conf = !self.show_paste_conf;
            self.show_enroll_form = false;
        }

        ui.add_space(6.0);
        ui.add(
            Label::new(
                RichText::new(format!(
                    "Ключи хранятся локально ({}). Пароли и TOTP не сохраняются.",
                    storage_backend_label()
                ))
                .size(10.5)
                .color(p.subtle),
            )
            .wrap(),
        );
    }

    fn render_network_tab(&mut self, ui: &mut egui::Ui, p: &Palette) {
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("Диагностика сети")
                    .font(FontId::new(14.5, FontFamily::Name("bold".into())))
                    .color(p.text),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if pill_button(ui, p, "Проверить", false, !self.busy) {
                    let pr = self.selected_profile().cloned();
                    self.spawn(move || WorkerMsg::Diag(tunnel::run_diagnostics(pr.as_ref())));
                }
            });
        });

        ui.add_space(10.0);
        card(ui, p, |ui| {
            diag_row(
                ui,
                p,
                "WireGuard",
                &self.diag.wireguard_detail,
                if self.diag.wireguard_installed {
                    "Ок"
                } else {
                    "Нет"
                },
                if self.diag.wireguard_installed {
                    p.ok
                } else {
                    p.bad
                },
            );
            hairline(ui, p);
            diag_row(
                ui,
                p,
                "Шлюз сервера",
                &self.diag.gateway_detail,
                if self.diag.gateway_ok { "Ок" } else { "Нет" },
                if self.diag.gateway_ok { p.ok } else { p.subtle },
            );
            hairline(ui, p);
            diag_row(
                ui,
                p,
                "DNS 10.77.0.1",
                &self.diag.tunnel_https_detail,
                if self.diag.tunnel_https_ok {
                    "Ок"
                } else {
                    "Оффлайн"
                },
                if self.diag.tunnel_https_ok {
                    p.ok
                } else {
                    p.subtle
                },
            );
            hairline(ui, p);
            ui.horizontal(|ui| {
                ui.vertical(|ui| {
                    ui.spacing_mut().item_spacing.y = 1.0;
                    ui.label(
                        RichText::new("Sever lab CA")
                            .font(FontId::new(12.0, FontFamily::Name("bold".into())))
                            .color(p.text),
                    );
                    ui.label(
                        RichText::new(if self.ca_trusted {
                            "В доверенных"
                        } else {
                            "Сертификат вшит в клиент"
                        })
                        .size(10.5)
                        .color(p.subtle),
                    );
                });
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if self.ca_trusted {
                        status_pill(ui, p, "Ок", p.ok);
                    } else if pill_button(ui, p, "Установить", false, !self.busy) {
                        self.spawn(|| WorkerMsg::CaResult(tunnel::install_ca_cert(None)));
                    }
                });
            });
        });

        #[cfg(target_os = "macos")]
        if self.show_mac_ca_cmd && !self.ca_trusted {
            ui.add_space(10.0);
            card(ui, p, |ui| {
                ui.label(
                    RichText::new("Установка CA через Терминал")
                        .font(FontId::new(12.0, FontFamily::Name("bold".into())))
                        .color(p.text),
                );
                ui.add_space(2.0);
                ui.add(
                    Label::new(
                        RichText::new("На новых macOS доверие корневого CA задаётся из Терминала:")
                            .size(10.5)
                            .color(p.subtle),
                    )
                    .wrap(),
                );
                ui.add_space(6.0);
                if pill_button(ui, p, "Скопировать команду", true, true) {
                    let _ = tunnel::ensure_embedded_ca_saved();
                    ui.ctx().copy_text(tunnel::macos_trust_command());
                    self.status_msg = Some((false, "Команда скопирована — вставьте в Терминал".into()));
                }
            });
        }
    }

    fn render_settings_tab(&mut self, ui: &mut egui::Ui, p: &Palette) {
        ui.label(
            RichText::new("Настройки")
                .font(FontId::new(14.5, FontFamily::Name("bold".into())))
                .color(p.text),
        );
        ui.add_space(10.0);
        card(ui, p, |ui| {
            let mut changed = false;
            if switch_row(
                ui,
                p,
                "Тёмная тема",
                "Переключение светлой и тёмной палитры",
                &mut self.state.theme_dark,
            ) {
                changed = true;
            }
            hairline(ui, p);
            if switch_row(
                ui,
                p,
                "Автооткрытие портала",
                "Открывать браузер после входа в VPN",
                &mut self.state.auto_open_portal,
            ) {
                changed = true;
            }
            hairline(ui, p);
            if switch_row(
                ui,
                p,
                "Учебный TLS",
                "Доверять стенду при выдаче по коду",
                &mut self.state.allow_lab_tls,
            ) {
                changed = true;
            }
            hairline(ui, p);
            ui.label(RichText::new("Сервер выдачи ключей").size(10.5).color(p.subtle));
            ui.add_space(2.0);
            if ui
                .add(
                    egui::TextEdit::singleline(&mut self.state.enroll_server)
                        .desired_width(f32::INFINITY),
                )
                .changed()
            {
                changed = true;
            }
            if changed {
                self.persist();
            }
        });

        ui.add_space(8.0);
        card(ui, p, |ui| {
            ui.columns(2, |cols| {
                info_cell(&mut cols[0], p, "Split-tunnel", "10.77.0.1/32", p.text);
                info_cell(&mut cols[1], p, "Версия", env!("CARGO_PKG_VERSION"), p.subtle);
            });
            ui.add_space(6.0);
            info_cell(ui, p, "Хранилище ключей", storage_backend_label(), p.text);
        });
    }
}

impl eframe::App for SeverVpnApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        self.poll_worker();

        // Drag-and-drop import for .conf / .crt
        let dropped = ctx.input(|i| i.raw.dropped_files.clone());
        for file in dropped {
            if let Some(path) = file.path {
                let ext = path
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if ext == "conf"
                    && let Ok(content) = fs::read_to_string(&path)
                {
                    let stem = path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("Импорт");
                    match parse_wg_conf(&content, stem) {
                        Ok(profile) => {
                            let id = profile.id.clone();
                            let lbl = profile.label.clone();
                            self.state.profiles.retain(|p| p.id != id);
                            self.state.profiles.insert(0, profile);
                            self.state.selected_id = Some(id);
                            self.persist();
                            self.tab = Tab::Vpn;
                            self.status_msg = Some((false, format!("Профиль добавлен: {lbl}")));
                        }
                        Err(e) => self.status_msg = Some((true, e)),
                    }
                } else if matches!(ext.as_str(), "crt" | "pem" | "cer")
                    && let Ok(pem) = fs::read_to_string(&path)
                {
                    self.spawn(move || WorkerMsg::CaResult(tunnel::install_ca_cert(Some(&pem))));
                }
            }
        }

        if self.conn == ConnState::Connected && self.last_probe.elapsed() > Duration::from_secs(5) {
            self.last_probe = Instant::now();
            self.diag.tunnel_https_ok = tunnel::probe_tcp("10.77.0.1:443", Duration::from_millis(250));
            ctx.request_repaint_after(Duration::from_secs(1));
        }

        let p = self.palette();
        let mut visuals = if self.state.theme_dark {
            egui::Visuals::dark()
        } else {
            egui::Visuals::light()
        };
        visuals.panel_fill = p.bg;
        visuals.override_text_color = Some(p.text);
        visuals.widgets.noninteractive.bg_fill = p.surface;
        visuals.widgets.noninteractive.bg_stroke = Stroke::new(1.0_f32, p.line);
        visuals.widgets.inactive.bg_fill = p.rail;
        visuals.widgets.inactive.corner_radius = CornerRadius::same(8);
        ctx.set_visuals(visuals);

        // Top compact header (40px)
        egui::TopBottomPanel::top("top")
            .exact_height(40.0)
            .frame(
                Frame::new()
                    .fill(p.rail)
                    .inner_margin(Margin::symmetric(14, 0))
                    .stroke(Stroke::new(1.0_f32, p.line)),
            )
            .show(ctx, |ui| {
                ui.horizontal_centered(|ui| {
                    ui.label(
                        RichText::new("Север VPN")
                            .font(FontId::new(12.0, FontFamily::Name("bold".into())))
                            .color(p.subtle),
                    );
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        let txt = if self.state.theme_dark {
                            "Светлая"
                        } else {
                            "Тёмная"
                        };
                        if pill_button(ui, &p, txt, false, true) {
                            self.state.theme_dark = !self.state.theme_dark;
                            self.persist();
                        }
                    });
                });
            });

        // Bottom 4-tab bar (60px) with custom vector icons
        egui::TopBottomPanel::bottom("tabs")
            .exact_height(60.0)
            .frame(
                Frame::new()
                    .fill(p.rail)
                    .inner_margin(Margin::symmetric(8, 6))
                    .stroke(Stroke::new(1.0_f32, p.line)),
            )
            .show(ctx, |ui| {
                ui.columns(4, |cols| {
                    if nav_tab(&mut cols[0], &p, "VPN", Tab::Vpn, self.tab == Tab::Vpn) {
                        self.tab = Tab::Vpn;
                    }
                    if nav_tab(
                        &mut cols[1],
                        &p,
                        "Профили",
                        Tab::Profiles,
                        self.tab == Tab::Profiles,
                    ) {
                        self.tab = Tab::Profiles;
                    }
                    if nav_tab(
                        &mut cols[2],
                        &p,
                        "Сеть",
                        Tab::Network,
                        self.tab == Tab::Network,
                    ) {
                        self.tab = Tab::Network;
                    }
                    if nav_tab(
                        &mut cols[3],
                        &p,
                        "Настройки",
                        Tab::Settings,
                        self.tab == Tab::Settings,
                    ) {
                        self.tab = Tab::Settings;
                    }
                });
            });

        // Central content strictly clamped to viewport width (no overflow ever!)
        egui::CentralPanel::default()
            .frame(Frame::new().fill(p.bg).inner_margin(Margin::same(16)))
            .show(ctx, |ui| {
                let max_w = ui.available_width();
                egui::ScrollArea::vertical()
                    .auto_shrink([false, false])
                    .show(ui, |ui| {
                        ui.set_max_width(max_w);
                        if let Some((is_err, msg)) = self.status_msg.clone() {
                            let fg = if is_err { p.bad } else { p.ok };
                            let bg = if is_err { p.bad_bg } else { p.ok_bg };
                            let mut dismiss = false;
                            Frame::new()
                                .fill(bg)
                                .stroke(Stroke::new(1.0_f32, fg))
                                .corner_radius(CornerRadius::same(12))
                                .inner_margin(Margin::symmetric(11, 8))
                                .show(ui, |ui| {
                                    ui.set_width(ui.available_width());
                                    ui.horizontal_top(|ui| {
                                        let text_w = (ui.available_width() - 22.0).max(120.0);
                                        ui.allocate_ui(Vec2::new(text_w, 0.0), |ui| {
                                            ui.add(
                                                Label::new(RichText::new(&msg).size(11.0).color(fg))
                                                    .wrap(),
                                            );
                                        });
                                        ui.with_layout(Layout::right_to_left(Align::TOP), |ui| {
                                            if ui
                                                .add(
                                                    egui::Button::new(
                                                        RichText::new("×").size(13.0).color(fg),
                                                    )
                                                    .fill(Color32::TRANSPARENT)
                                                    .stroke(Stroke::NONE),
                                                )
                                                .clicked()
                                            {
                                                dismiss = true;
                                            }
                                        });
                                    });
                                });
                            if dismiss {
                                self.status_msg = None;
                            }
                            ui.add_space(10.0);
                        }

                        match self.tab {
                            Tab::Vpn => self.render_vpn_tab(ui, &p),
                            Tab::Profiles => self.render_profiles_tab(ui, &p),
                            Tab::Network => self.render_network_tab(ui, &p),
                            Tab::Settings => self.render_settings_tab(ui, &p),
                        }
                    });
            });

        if self.busy {
            ctx.request_repaint_after(Duration::from_millis(80));
        }
    }
}

struct Palette {
    bg: Color32,
    surface: Color32,
    rail: Color32,
    line: Color32,
    text: Color32,
    subtle: Color32,
    accent: Color32,
    tint: Color32,
    ok: Color32,
    bad: Color32,
    bad_bg: Color32,
    ok_bg: Color32,
}

fn card(ui: &mut egui::Ui, p: &Palette, add: impl FnOnce(&mut egui::Ui)) {
    Frame::new()
        .fill(p.surface)
        .stroke(Stroke::new(1.0_f32, p.line))
        .corner_radius(CornerRadius::same(14))
        .inner_margin(Margin::symmetric(14, 12))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            add(ui);
        });
}

fn card_clickable(
    ui: &mut egui::Ui,
    p: &Palette,
    add: impl FnOnce(&mut egui::Ui),
) -> egui::Response {
    Frame::new()
        .fill(p.surface)
        .stroke(Stroke::new(1.0_f32, p.line))
        .corner_radius(CornerRadius::same(14))
        .inner_margin(Margin::symmetric(14, 12))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            add(ui);
        })
        .response
        .interact(Sense::click())
}

fn hairline(ui: &mut egui::Ui, p: &Palette) {
    ui.add_space(7.0);
    let (rect, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 1.0), Sense::hover());
    ui.painter().rect_filled(rect, CornerRadius::ZERO, p.line);
    ui.add_space(7.0);
}

fn info_cell(ui: &mut egui::Ui, p: &Palette, k: &str, v: &str, col: Color32) {
    ui.vertical(|ui| {
        ui.spacing_mut().item_spacing.y = 1.0;
        ui.label(RichText::new(k).size(10.5).color(p.subtle));
        ui.label(
            RichText::new(v)
                .font(FontId::new(12.0, FontFamily::Name("bold".into())))
                .color(col),
        );
    });
}

fn status_pill(ui: &mut egui::Ui, p: &Palette, text: &str, color: Color32) {
    Frame::new()
        .fill(Color32::TRANSPARENT)
        .stroke(Stroke::new(1.0_f32, p.line))
        .corner_radius(CornerRadius::same(20))
        .inner_margin(Margin::symmetric(9, 3))
        .show(ui, |ui| {
            ui.label(
                RichText::new(text)
                    .font(FontId::new(10.5, FontFamily::Name("bold".into())))
                    .color(color),
            );
        });
}

fn pill_button(
    ui: &mut egui::Ui,
    p: &Palette,
    text: &str,
    primary: bool,
    enabled: bool,
) -> bool {
    let fill = if primary { p.accent } else { p.surface };
    let fg = if primary { Color32::WHITE } else { p.accent };
    let stroke = if primary {
        Stroke::NONE
    } else {
        Stroke::new(1.0_f32, p.line)
    };
    let btn = egui::Button::new(
        RichText::new(text)
            .font(FontId::new(11.0, FontFamily::Name("bold".into())))
            .color(fg),
    )
    .fill(fill)
    .stroke(stroke)
    .corner_radius(CornerRadius::same(10))
    .min_size(Vec2::new(0.0, 26.0));
    ui.add_enabled(enabled, btn).clicked()
}

fn switch_row(ui: &mut egui::Ui, p: &Palette, title: &str, sub: &str, val: &mut bool) -> bool {
    let mut changed = false;
    ui.horizontal(|ui| {
        ui.vertical(|ui| {
            ui.spacing_mut().item_spacing.y = 1.0;
            ui.label(
                RichText::new(title)
                    .font(FontId::new(12.0, FontFamily::Name("bold".into())))
                    .color(p.text),
            );
            ui.label(RichText::new(sub).size(10.5).color(p.subtle));
        });
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            let (rect, resp) = ui.allocate_exact_size(Vec2::new(40.0, 22.0), Sense::click());
            if resp.clicked() {
                *val = !*val;
                changed = true;
            }
            let bg = if *val { p.accent } else { p.line };
            ui.painter()
                .rect_filled(rect, CornerRadius::same(11), bg);
            let knob_x = if *val {
                rect.right() - 11.0
            } else {
                rect.left() + 11.0
            };
            ui.painter()
                .circle_filled(Pos2::new(knob_x, rect.center().y), 8.0, Color32::WHITE);
        });
    });
    changed
}

fn diag_row(ui: &mut egui::Ui, p: &Palette, title: &str, detail: &str, pill: &str, col: Color32) {
    ui.horizontal(|ui| {
        ui.vertical(|ui| {
            ui.spacing_mut().item_spacing.y = 1.0;
            ui.label(
                RichText::new(title)
                    .font(FontId::new(12.0, FontFamily::Name("bold".into())))
                    .color(p.text),
            );
            ui.label(RichText::new(detail).size(10.5).color(p.subtle));
        });
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            status_pill(ui, p, pill, col);
        });
    });
}

fn nav_tab(ui: &mut egui::Ui, p: &Palette, label: &str, kind: Tab, active: bool) -> bool {
    let w = ui.available_width();
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(w, 46.0), Sense::click());
    let fg = if active { p.accent } else { p.subtle };
    if active {
        ui.painter()
            .rect_filled(rect, CornerRadius::same(10), p.tint);
    } else if resp.hovered() {
        ui.painter().rect_filled(
            rect,
            CornerRadius::same(10),
            Color32::from_rgba_unmultiplied(p.accent.r(), p.accent.g(), p.accent.b(), 12),
        );
    }

    let c = Pos2::new(rect.center().x, rect.top() + 15.0);
    let st = Stroke::new(1.6_f32, fg);
    match kind {
        Tab::Vpn => {
            // Shield outline
            let pts = vec![
                c + Vec2::new(0.0, -7.5),
                c + Vec2::new(6.0, -5.0),
                c + Vec2::new(5.5, 1.0),
                c + Vec2::new(0.0, 7.0),
                c + Vec2::new(-5.5, 1.0),
                c + Vec2::new(-6.0, -5.0),
                c + Vec2::new(0.0, -7.5),
            ];
            ui.painter().add(Shape::line(pts, st));
        }
        Tab::Profiles => {
            // ID card
            let r = Rect::from_center_size(c, Vec2::new(14.0, 10.5));
            ui.painter().rect_stroke(r, CornerRadius::same(2), st, egui::StrokeKind::Middle);
            ui.painter().circle_stroke(c + Vec2::new(-3.0, -0.5), 2.0, st);
            ui.painter().line_segment(
                [c + Vec2::new(1.0, -1.5), c + Vec2::new(4.5, -1.5)],
                st,
            );
            ui.painter().line_segment(
                [c + Vec2::new(1.0, 1.8), c + Vec2::new(4.5, 1.8)],
                st,
            );
        }
        Tab::Network => {
            // Pulse wave
            let pts = vec![
                c + Vec2::new(-7.0, 0.0),
                c + Vec2::new(-3.8, 0.0),
                c + Vec2::new(-1.8, -5.5),
                c + Vec2::new(1.5, 5.5),
                c + Vec2::new(3.6, 0.0),
                c + Vec2::new(7.0, 0.0),
            ];
            ui.painter().add(Shape::line(pts, st));
        }
        Tab::Settings => {
            // Gear
            ui.painter().circle_stroke(c, 3.0, st);
            for i in 0..8 {
                let a = i as f32 * std::f32::consts::FRAC_PI_4;
                let p1 = c + Vec2::new(a.cos() * 4.5, a.sin() * 4.5);
                let p2 = c + Vec2::new(a.cos() * 6.8, a.sin() * 6.8);
                ui.painter().line_segment([p1, p2], st);
            }
        }
    }

    ui.painter().text(
        Pos2::new(rect.center().x, rect.bottom() - 10.0),
        Align2::CENTER_CENTER,
        label,
        FontId::new(10.0, FontFamily::Name("bold".into())),
        fg,
    );
    resp.clicked()
}

fn install_fonts(ctx: &egui::Context) {
    let mut fonts = FontDefinitions::default();
    fonts
        .font_data
        .insert("manrope_medium".into(), FontData::from_static(FONT_MEDIUM).into());
    fonts
        .font_data
        .insert("manrope_bold".into(), FontData::from_static(FONT_BOLD).into());
    fonts
        .families
        .entry(FontFamily::Proportional)
        .or_default()
        .insert(0, "manrope_medium".into());
    fonts
        .families
        .entry(FontFamily::Name("bold".into()))
        .or_default()
        .insert(0, "manrope_bold".into());
    ctx.set_fonts(fonts);
}

fn main() -> eframe::Result<()> {
    let icon = egui::IconData {
        rgba: APP_ICON_RGBA.to_vec(),
        width: 128,
        height: 128,
    };
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([360.0, 610.0])
            .with_min_inner_size([360.0, 610.0])
            .with_max_inner_size([360.0, 610.0])
            .with_resizable(false)
            .with_icon(icon)
            .with_title("Север VPN"),
        ..Default::default()
    };
    eframe::run_native(
        "Север VPN",
        options,
        Box::new(|cc| Ok(Box::new(SeverVpnApp::new(cc)))),
    )
}
