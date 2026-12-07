# AGENTS.md

Operational guide for automated coding or deployment agents working in `luci-theme-omarchy-personal`.

## Repository Map

- `ucode/template/themes/omarchy/`
  - `header.ut` — pre-paint bootstrap (`data-palette`, `data-darkmode`, `data-o-wall`, `data-o-lock-bg/card`, `--o-radius`, `?o_app=1` embed mode, desktop mode `data-o-desktop`).
  - `footer.ut` — status bar footer and `L.require('menu-omarchy')` entrypoint (`blank_page` pages skip footer chrome).
  - `sysauth.ut` — unauthenticated lock screen with sampled-wallpaper Canvas 2D dot matrix (`Dots`, `Cutout`, `Mono`, `Plain`), card styles (`ASCII`, `Minimal`, `Pill`), XHR login wave, and top-right `#o-lock-tune` live customizer button.
- `htdocs/luci-static/omarchy/`
  - `omarchy.css` — main theme stylesheet (CSS variables `--o-*`, desktop HUD, floating dock, modals, lock screen, Overview dashboard).
  - `palettes.css` — **generated** by `tools/gen-palettes.py`; do not hand-edit.
  - `icons.css` & `icons/{dark,light}/*.svg` — Omarchy vector icon overrides for stock LuCI views.
  - `omarchy-<palette>` — symlinks to `omarchy` (may appear as plain placeholder files on Windows checkouts; `setup/install.sh` recreates symlinks on the router).
- `htdocs/luci-static/resources/`
  - `menu-omarchy.js` — navigation, workspace bar, launcher (`Ctrl+K`), palette switching (`STORE = 'omarchy.palette'`).
  - `omarchy-settings.js` — `#o-settings` drawer (`Themes` & `Settings`, wallpapers in `localStorage`, dock/radius/lockscreen/chart toggles); dispatches `o-lock-change` for live lock screen previews.
  - `omarchy-telemetry.js` — standard `ubus` collector + 5-minute `sessionStorage` series + Experience scoring + Bezier wire layout.
  - `omarchy-home.js` — Overview dashboard (`Network Path`, `System & Identity`, `Throughput & Switch`, `Radios & Spectrum`, `Top Talkers`, `Clients`, Inspector triggers).
  - `omarchy-drawer.js` — slide-out `#o-drawer` inspector (`client`, `radio`, `lan`, `uplink`, `device`, `adguard`, `tailscale`).
  - `omarchy-dock.js` — bottom dock & `?o_app=1` floating `#o-app-win` modal manager with `o-dock-open` / `o-dock-close` messaging and `←` history stack.
  - `omarchy-palettes.js` — **generated** palette metadata; do not hand-edit.
- `setup/`
  - `install.sh` — portable SSH installer (`--router`, `--packages`, `--guest-wifi`, `--hwnat`, `--tailscale`, `--net-led`, `--adguard-init`, `--wwan-watchdog`, `--bbr`, `--doh`, `--all`).
  - `router-init.sh` — modular on-router UCI/firewall/service configurator.
  - `adguard-doh.sh` — `dnsmasq` -> AdGuard Home -> `https-dns-proxy` DoH wiring.
  - `packages.txt` — OpenWrt 25.12 `apk` package manifest.
  - `apps/` — router overlay (`usr/bin/*.sh`, `usr/libexec/rpcd/*`, `etc/health.services`, `usr/share/{luci/menu.d,rpcd/acl.d}/*.json`, `www/luci-static/resources/view/*.js`).

## Non-Negotiable Constraints & Pitfalls

1. **No secrets in git:** Never commit router root passwords, Wi-Fi PSKs, Tailscale auth keys, `/etc/adguardhome/.ui_auth`, or live UCI backups/dumps containing keys.
2. **Do not push unprompted:** Keep changes in the local working tree unless the user explicitly asks to commit/push to GitHub.
3. **BusyBox `ash` compatibility (`#!/bin/sh`):**
   - Every script under `setup/apps/` runs under OpenWrt BusyBox `ash`, NOT `bash`. Use POSIX `[ ... ]`, avoid bash arrays/`[[ ]]`/`(( ))`/`local` quirks, and always keep **LF (`\n`)** line endings (zero `\r\n`).
4. **Symlink placeholders on Windows:** On Windows NTFS checkouts without symlinks, `omarchy-<palette>` entries look like tiny text files containing `"omarchy"`. Do NOT bundle those placeholder files as directories/regular files when staging custom tarballs; always preserve or run `ln -s omarchy "$f"` on the target router.
5. **CSS specificity & theme token traps:**
   - `--o-fill` is ~4% alpha translucent surface tint (`--bg2` in views like `devlog.js` / `health.js`). Never use `--bg2` for foreground text or icon strokes over solid `--label` (`--o-bright`) or `currentColor`; always use opaque `--bg` (`--o-surface`).
   - `#view .cbi-section:not(.cbi-section .cbi-section):not([data-tab-title]):not(.o-d-card) > .cbi-title:first-child` has high specificity; keep `:not(.o-d-card)` intact so `.o-d-card > .cbi-title` remains `position: static; margin: 0` without negative margins clipping dashboard cards.
   - Use `overflow: clip;` (never `overflow: hidden;`) on generic `#view .cbi-section` and tabbed containers so `border-radius: var(--o-radius)` clips `.cbi-title` headers without breaking `position: sticky`.
6. **Lock screen unauthenticated boundary (`sysauth.ut`):**
   - Never add authenticated `ubus` RPC calls to `sysauth.ut` or preload scripts invoked on the lock screen (would trigger `403` / "Session expired").
   - `#o-lock-tune` primes `omarchy-settings.js` via `{ cache: 'reload' }` and pairs `o-lock-change` / `MutationObserver` so settings changes render live without reload.

## Deploying to Another OpenWrt 25.12 Router

### Option A: Automated (`setup/install.sh`, Linux/macOS/WSL/Git Bash)
1. Confirm SSH connectivity to the target router (`ssh root@<ROUTER_IP> "ubus call system board"`).
2. Run a minimal theme + apps deploy:
   ```bash
   ./setup/install.sh <ROUTER_IP>
   ```
   Or provision a full router setup (packages, Guest Wi-Fi, HWNAT + `irqbalance`, AdGuard Home + `dns-watchdog`, Tailscale + `GOMEMLIMIT=50MiB`, WAN LEDs if `red:status`/`green:status` exist, WWAN STA+AP watchdog, and `/etc/sysupgrade.conf` persistence):
   ```bash
   ./setup/install.sh <ROUTER_IP> --router --adguard-auth admin:STRONG_PASSWORD --guest-ssid "Guest WiFi"
   ```

### Option B: Manual / Dropbear Tarball Deploy (when OpenWrt lacks `sftp-server`)
Do not use `scp` / SFTP subsystems blindly; stream a POSIX tarball with LF line endings and mode `0755` for `usr/bin/*` and `usr/libexec/rpcd/*`:
```bash
tar -C <STAGE_DIR> -czf - . | ssh root@<ROUTER_IP> 'tar -C / -xzf -'
```
Then on the router:
1. Run `sh /etc/uci-defaults/30_luci-theme-omarchy` and commit `luci.main.mediaurlbase='/luci-static/omarchy'`.
2. Recreate palette symlinks for any non-symlink `omarchy-*` files.
3. Ensure crontabs exist in `/etc/crontabs/root` (`health.sh`, `guestwifi.sh tick`, `devlog.sh`, `wwan-watchdog.sh`).
4. Clear `/tmp/luci-indexcache* /tmp/luci-modulecache` and restart `rpcd`, `cron`, `uhttpd`.
5. Run `fw4 check` before reloading firewall rules (`50-guest-dns.nft`).

## Verification Checklist After Any Edit

Run these before reporting completion:
1. **JS syntax:** `node --check` on modified files in `htdocs/luci-static/resources/*.js` and `setup/apps/www/luci-static/resources/view/*.js`.
2. **Shell syntax & LF endings:** Verify zero `\r\n` and `sh -n` / `bash -n` on every script under `setup/` (`install.sh`, `router-init.sh`, `adguard-doh.sh`, `setup/apps/usr/bin/*`, `setup/apps/usr/libexec/rpcd/*`).
3. **JSON validity:** Parse `setup/apps/usr/share/{luci/menu.d,rpcd/acl.d}/*.json`.
4. **CSS brace balance:** Confirm `{` count equals `}` count in `htdocs/luci-static/omarchy/omarchy.css`.
5. **Live smoke test on router:**
   - HTTP `200` on `/cgi-bin/luci/`, `/luci-static/omarchy/icons.css`, `/luci-static/resources/omarchy-*.js`, and `/luci-static/resources/view/*.js`.
   - `ubus call devlog get '{"hours":24}'`, `ubus call guestwifi status`, `ubus call health get`.
   - `sh -n /usr/bin/wwan-watchdog.sh && /usr/bin/wwan-watchdog.sh`.
   - Verify no router secrets exist anywhere in `git status` / `git diff`.
