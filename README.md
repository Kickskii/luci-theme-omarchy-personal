# luci-theme-omarchy-personal

A personalized, desktop-style fork of [`meerzulee/luci-theme-omarchy`](https://github.com/meerzulee/luci-theme-omarchy) for **OpenWrt 25.12** (`apk` / LuCI), paired with a reproducible setup kit to turn a stock OpenWrt router into a complete Omarchy-styled desktop dashboard with local wallpapers and router utility apps *(Tailscale config intentionally omitted from the public repository)*.

---

## ✨ What's Included

### 1. Omarchy Desktop Rice (over `luci-theme-omarchy`)
- **Empty Desktop Mode & Top HUD Clock** ([`omarchy-clock.js`](htdocs/luci-static/resources/omarchy-clock.js), [`header.ut`](ucode/template/themes/omarchy/header.ut)):
  - Clean desktop landing view at `/cgi-bin/luci/` showing router local time (`HH:MM` + seconds), date, uptime, and live **CPU / MEM / DISK** resource bars in a bordered `>_ OPENWRT` widget.
  - Top bar center clock (`omarchy-clock.js`) opens an origin-anchored Calendar & Reminders popup.
- **Persistent macOS/Waybar Floating Dock & App Windows** ([`omarchy-dock.js`](htdocs/luci-static/resources/omarchy-dock.js)):
  - Floating magnification dock stays visible above the darkened desktop while apps are open in centered floating windows (`?o_app=1` / iframe embed support across sub-tabs).
  - Supports **Square / Rounded / Pill Dock** shapes via right-click or Settings, plus live window indicator dots.
  - Dynamically checks `ui.menu` `satisfied` flags (`admin/status/routesj`, `admin/network/usteer`, etc.) to prevent 404 entries.
- **Unified Settings Drawer** ([`omarchy-settings.js`](htdocs/luci-static/resources/omarchy-settings.js)):
  - Combines Theme **Palettes**, **UI Corner Radius** (`--o-radius`), **Dock Shape**, Wallpaper **Blur**, and **78 locally hosted compressed WebP wallpapers** (`1600px`, ~7.2 MB total in `htdocs/luci-static/omarchy/wallpapers/` — no external internet dependency).
- **GNOME-Style Quick Settings Pill** ([`omarchy-quick.js`](htdocs/luci-static/resources/omarchy-quick.js)):
  - Wide top-right status pill with one-click toggles for **Guest Wi-Fi**, **AdGuard Home** protection, **Tailscale** (when installed), wireless status, **Restart Router** (2-step confirm), and **Log Out**, complete with live spinning/transition states.
- **Router Notification Center & Live Alerts** ([`omarchy-notify.js`](htdocs/luci-static/resources/omarchy-notify.js), [`setup/apps/usr/libexec/rpcd/omarchy-alerts`](setup/apps/usr/libexec/rpcd/omarchy-alerts)):
  - Top-bar bell badge monitoring Health service watchdogs, 24h service events, temperature/RAM/overlay thresholds, WAN uplink, `dnsmasq`, AdGuard Home status, Wi-Fi radios, and filtered critical syslog events, with toast popups and DND toggle.
- **Login Screen** ([`sysauth.ut`](ucode/template/themes/omarchy/sysauth.ut)):
  - Embedded OpenWrt ASCII emblem inside the terminal login box.

### 2. Reproducible Router App & Network Kit (`setup/`)
Located in [`setup/`](setup/):
- **Guest Wi-Fi (`admin/services/guestwifi`)**: Per-guest time/data/speed passes with QR codes, Wallet/Dashboard layouts, and toggle progress banners.
- **Health Monitor (`admin/services/health`)**: 1-minute cron sampler, per-core CPU/RAM/Temp/Overlay charts, service watchdog with semantic green status indicators across every palette.
- **Speed Test (`admin/services/speedtest`)**: Router-side speed test runner & history log.
- **`setup/packages.txt`**: Non-proprietary OpenWrt 25.12 add-on packages (`adguardhome`, `https-dns-proxy`, `sqm-scripts`, `miniupnpd-nftables`, `usteer`, `kmod-tcp-bbr`, `kmod-usb-net*`, etc. — no Tailscale config).
- **`setup/sysctl-bbr.conf` & `setup/adguard-doh.sh`**: Optional TCP BBR tuning and `dnsmasq -> AdGuard (:5353) -> https-dns-proxy (:5053/:5054)` DoH wiring.

---

## 🚀 Deploying to a Fresh OpenWrt 25.12 Router

Run from Linux / macOS / WSL / Git Bash while connected to the router over LAN:

```bash
chmod +x setup/install.sh

# Theme + local wallpapers + Guest Wi-Fi + Health + Speedtest + Alerts UI only:
./setup/install.sh 192.168.1.1

# Full reproducible stack (also installs apk packages, enables BBR, and wires AdGuard + DoH):
./setup/install.sh 192.168.1.1 --all --adguard-auth admin:YOUR_ADGUARD_PASSWORD
```

> **Note on AdGuard Auth:** Do not commit passwords to this repo. Passing `--adguard-auth user:pass` writes `/etc/adguardhome/.ui_auth` (`chmod 600`) directly on the router so the Quick Settings toggle and Notification Center can read AdGuard Home status.

---

## 📦 Building the `.apk` Package (OpenWrt SDK)
This repository keeps the upstream `Makefile` and `.github/workflows/build.yml` intact (`PKG_VERSION:=0.2.0`). Any push to `master` or tag `v*` builds `luci-theme-omarchy-0.2.0-r1.apk` via GitHub Actions.
