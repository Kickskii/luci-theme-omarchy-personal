# luci-theme-omarchy-personal

An Omarchy-inspired desktop for the OpenWrt LuCI web interface. This personal fork builds on [luci-theme-omarchy](https://github.com/meerzulee/luci-theme-omarchy) and adds local wallpapers, desktop controls, router status tools, and an optional setup kit for router apps and network services.

This is an unofficial project and is not affiliated with or endorsed by OpenWrt or Omarchy.

https://github.com/user-attachments/assets/97c32d50-f086-4359-b69a-257715c344f0

## Preview

![Omarchy desktop with the calendar and reminders popup open](docs/screenshots/desktop-overview.jpg)

### More screenshots

| Overview Dashboard | Dock App Modal |
| --- | --- |
| ![Overhauled Overview dashboard with Network Path topology](docs/screenshots/overview-dashboard.jpg) | ![Overview dashboard open in the floating dock modal](docs/screenshots/dock-overview-modal.jpg) |

| Device Usage | System status widget |
| --- | --- |
| ![Per-device bandwidth history and speed limits](docs/screenshots/device-usage.jpg) | ![Router system status widget](docs/screenshots/system-status-widget.jpg) |

| Wallpaper gallery | Calendar and reminders |
| --- | --- |
| ![Wallpaper gallery](docs/screenshots/wallpaper-gallery.jpg) | ![Calendar and reminders popup](docs/screenshots/calendar-reminders.jpg) |

| Floating dock | Theme settings |
| --- | --- |
| ![Floating app dock](docs/screenshots/floating-dock.jpg) | ![Theme settings drawer](docs/screenshots/settings.jpg) |

| Guest Wi-Fi | Health monitor |
| --- | --- |
| ![Guest Wi-Fi app](docs/screenshots/guest-wifi.jpg) | ![Health monitor charts](docs/screenshots/health-monitor.jpg) |

| Speed Test | Realtime graphs |
| --- | --- |
| ![Router speed test](docs/screenshots/speed-test.jpg) | ![Router realtime graphs](docs/screenshots/realtime-graphs.jpg) |

| Quick settings | Theme palettes |
| --- | --- |
| ![Quick settings panel](docs/screenshots/quick-settings.jpg) | ![Theme palette selector](docs/screenshots/theme-palettes.jpg) |

| Lock screen (Dots) | Lock screen customizer (Cutout) |
| --- | --- |
| ![OpenWrt dot-matrix lock screen](docs/screenshots/login-screen.jpg) | ![OpenWrt lock screen with live customizer panel open](docs/screenshots/login-screen-alt.jpg) |

## What it does

### The LuCI theme

- **Desktop home:** A clean landing page with router time, date, uptime, and live CPU, memory, and disk usage.
- **Top bar and calendar:** A clock opens a calendar and reminders popup; status controls provide quick access to router actions.
- **Floating dock and app windows:** LuCI apps can open in centered windows (`#o-app-win`) while the dock stays available, with an in-modal `←` Back history button when drilling from Overview into linked settings pages. Choose square, rounded, or pill dock shapes.
- **Theme settings:** Change palettes, corner radius, dock shape, and wallpaper blur. The theme includes 78 locally hosted, compressed WebP wallpapers.
- **Quick settings:** View wireless status and control Guest Wi-Fi, AdGuard Home, and Tailscale (when installed), or restart and log out of the router.
- **Notifications:** A notification center surfaces service changes, resource thresholds, WAN and Wi-Fi status, and selected system events.
- **Overview dashboard:** Interactive Network Path topology with live bitrates, System + Fastfetch telemetry (per-core CPU, segmented RAM, storage), multi-style Throughput charts (`Overlaid`, `Log`, `Mirrored`, `Separate Lanes`), switch port status, Radio channel spectrum bars, Top Talkers, sortable Clients table with Experience scoring, and a slide-out Inspector Drawer (including quick AdGuard protection and Tailscale controls from the health chips) — adapted for both full-page view and floating dock modals (`#o-app-win`).
- **Login screen:** Mix-and-match dot-matrix backgrounds (`Dots`, `Cutout`, `Mono`, `Plain`) paired independently with login card styles (`ASCII`, `Minimal`, `Pill`), a live top-right **Theme** customizer (`#o-lock-tune`) for instant pre-login previewing (palette, wallpaper, dot grid density/blur/opacity, UI roundness), and a radial emerald wallpaper-reveal login wave.

### Router apps and setup kit

The [`setup/`](setup/) directory includes an SSH installer, LuCI apps, and optional network configuration:

- **Guest Wi-Fi:** Guest passes with time, data, and speed limits, QR codes, and Wallet or Dashboard layouts. Use `--guest-wifi` to provision the isolated `guest` network, firewall, and WPA2 interfaces.
- **Health Monitor:** Per-core CPU, memory, temperature, and storage charts, with service monitoring.
- **Speed Test:** Router-side speed tests and history.
- **Device Usage (`devlog`):** Per-device minute/hourly download bandwidth history and optional HTB per-device speed limits.
- **Tailscale controls:** Top-bar popover, Quick Panel tile, and dock shortcut when `tailscale` / `luci-app-tailscale-community` is installed (backed by `omarchy-tailscale` RPCD).
- **WWAN STA+AP watchdog ([`wwan-watchdog.sh`](setup/apps/usr/bin/wwan-watchdog.sh)):** Cron-driven watchdog (`--wwan-watchdog` / `--router`) for single-channel radios (`#channels <= 1`) where an enabled client (`sta`) interface shares a phy with a LAN AP. Automatically pauses an absent target SSID after a debounce window so the AP recovers, probes periodically via quick AP-side `iw scan`, and resumes the STA link when the upstream SSID returns (while respecting manual disables in LuCI).
- **Optional packages:** [`setup/packages.txt`](setup/packages.txt) lists OpenWrt 25.12 packages such as AdGuard Home, HTTPS DNS Proxy, SQM, `kmod-ifb`/`kmod-sched-core`, `tc-tiny`, and `usteer`.
- **Optional router setup ([`setup/router-init.sh`](setup/router-init.sh)):** Isolated Guest Wi-Fi across all detected wireless radios (`--guest-wifi`), HWNAT + `irqbalance` + kernel tuning (`--hwnat`), AdGuard Home + `dnsmasq` failover watchdog + DoH (`--adguard-init` / `--doh`), Tailscale with `GOMEMLIMIT=50MiB` (`--tailscale`), WAN status LED (`--net-led`), WWAN watchdog (`--wwan-watchdog`), and BBR sysctl (`--bbr`).

Personal credentials, Wi-Fi keys, and Tailscale auth keys are not included.

## Documentation & Agent Guide

- [`CONTRIBUTING.md`](CONTRIBUTING.md) — development layout, code style, palette/icon regeneration, and verification steps.
- [`AGENTS.md`](AGENTS.md) — repository invariants, pitfalls, and reproducible deployment instructions for automated agents.

## Requirements

- OpenWrt 25.12 with LuCI and `apk`.
- SSH access to the router as `root` for the setup script.
- Linux, macOS, WSL, or Git Bash to run the installer.
- A recent browser with support for `:has()` and `backdrop-filter`.

## Install

Connect your computer to the router's LAN, then run:

```bash
chmod +x setup/install.sh

# Install the theme, local wallpapers, and LuCI apps (default)
./setup/install.sh 192.168.1.1

# Also install optional packages, enable BBR, and configure AdGuard Home / DoH
./setup/install.sh 192.168.1.1 --all --adguard-auth admin:YOUR_ADGUARD_PASSWORD

# Configure a router from scratch (theme + packages + Guest Wi-Fi + HWNAT + AdGuard + Tailscale + net-led + WWAN watchdog)
./setup/install.sh 192.168.1.1 --router --adguard-auth admin:YOUR_ADGUARD_PASSWORD
```

The router address defaults to `192.168.1.1`. Individual modules can be enabled with `--packages`, `--bbr`, `--doh`, `--guest-wifi`, `--guest-ssid <name>`, `--hwnat`, `--tailscale`, `--net-led`, `--adguard-init`, and `--wwan-watchdog`. `--router` enables `--packages` (skipping SQM/BBR in favor of HWNAT), `--guest-wifi`, `--hwnat`, `--tailscale`, `--net-led`, `--adguard-init`, and `--wwan-watchdog`. Installed apps and theme templates are automatically registered in `/etc/sysupgrade.conf` and `/etc/crontabs/root`.

Do not commit passwords. `--adguard-auth` writes the supplied credentials to `/etc/adguardhome/.ui_auth` on the router (`chmod 600`) so LuCI controls can read AdGuard Home status, and initializes AdGuard Home (`:8080` UI / `:53` DNS) when paired with `--adguard-init`.

## Build the package

Build the `.apk` with the OpenWrt 25.12 SDK. The GitHub Actions workflow builds `luci-theme-omarchy-0.2.0-r2.apk` on pushes to `master` and on `v*` tags.

## Credits and licences

- **Theme:** Based on [`meerzulee/luci-theme-omarchy`](https://github.com/meerzulee/luci-theme-omarchy). The theme and this repository's original files are covered by the Apache License 2.0; see [`LICENSE`](LICENSE).
- **Guest Wi-Fi, Health Monitor, Speed Test, and Device Usage:** Adapted from Prateek Agrawal's [Jio-6J11 OpenWrt LuCI extras](https://github.com/devprateekagrawal/Jio-6J11-openwrt-luci-extras), licensed under MIT. Copyright and source notices are retained in the adapted files.
- **Lock Screen & Dashboard Inspiration:** Wallpaper-sampling dot-matrix lock screen inspired by `luci-theme-homa` / `luci-theme-limcore`; real-time Network Path, multi-link throughput graphs, client Experience scoring, inspector drawer, and SVG LuCI status icon overrides inspired by `luci-theme-vantage` / `luci-app-vantage`.
- **Router setup & optimization guide:** `router-init.sh` (HWNAT, `irqbalance`, `net-led`, `GOMEMLIMIT=50MiB` Tailscale, AdGuard watchdog, and `omarchy-tailscale` RPCD) adapted from [`joker-commits-896/jidu6401-openwrt-guide`](https://github.com/joker-commits-896/jidu6401-openwrt-guide).
- **Bundled components:** See [`LICENSE.omarchy`](LICENSE.omarchy), [`LICENSE.fastfetch`](LICENSE.fastfetch), and [`LICENSE.nerd-fonts`](LICENSE.nerd-fonts) for their respective notices.
