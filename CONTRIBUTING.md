# Contributing to `luci-theme-omarchy-personal`

Contributions, bug fixes, and cleanups are welcome. Please follow these conventions so changes remain portable across OpenWrt 25.12 routers and easy to maintain.

## Target Environment & Prerequisites

- **Target:** OpenWrt 25.12+ (LuCI ucode templates + JS views + `apk` package manager)
- **Local dev tools:** `Node.js` (syntax checks), `Python 3` (`tools/` generators), POSIX `sh`/`bash` (`-n` syntax checks), and a browser supporting `:has()`, CSS container queries, and `backdrop-filter`.

## Code & Style Guidelines

1. **Theme stylesheets & tokens (`htdocs/luci-static/omarchy/omarchy.css`):**
   - Always style via semantic theme variables (`--o-surface`, `--o-glass`, `--o-pop`, `--o-raised`, `--o-text`, `--o-bright`, `--o-dim`, `--o-line`, `--o-edge`, `--o-hot`, `--o-radius`) so both light and dark palettes render with proper contrast.
   - Avoid hardcoding pixel border radii or colors; use `var(--o-radius, 0)` (or `min(var(--o-radius, 0px), ...)` for buttons/inputs).
   - Generated files (`htdocs/luci-static/omarchy/palettes.css` and `htdocs/luci-static/resources/omarchy-palettes.js`) come from `tools/gen-palettes.py`; edit `palettes/*.toml` or the generator instead of modifying generated outputs by hand.
2. **Router scripts & RPCD plugins (`setup/`):**
   - Use `#!/bin/sh` (BusyBox `ash` POSIX shell) for all files deployed to `/usr/bin/` and `/usr/libexec/rpcd/`, with **LF (`\n`)** line endings.
   - Avoid device-specific assumptions (discover `wifi-device` radios and `phy` AP/STA interfaces dynamically via `uci` / `iw dev`).
   - Guard optional hardware features cleanly (for example, `red:status`/`green:status` LEDs or MediaTek `mt7915e` `wed_enable=N` checks).
   - Keep UCI/package additions idempotent so `setup/install.sh` and `setup/router-init.sh` can be re-run safely on an already-configured router.
3. **LuCI JS modules & app views:**
   - Follow standard LuCI `baseclass.extend(...)` / `view.extend(...)` patterns and avoid making privileged `ubus` RPC calls from unauthenticated templates (`sysauth.ut`).
   - Keep external third-party attribution and license headers intact on adapted scripts/views.
4. **Screenshots & documentation:**
   - When adding or updating UI screenshots under `docs/screenshots/`, capture crisp desktop views (clean state, balanced theme palettes with local wallpapers, compressed JPEGs) and remove temporary browser test artifacts.

## Before Submitting Changes

1. Run syntax checks on all edited JavaScript (`node --check`), JSON files, and shell scripts (`sh -n`, checking for zero CRLF endings).
2. Confirm CSS braces balance in `htdocs/luci-static/omarchy/omarchy.css`.
3. Verify changes live on an OpenWrt 25.12 router (`./setup/install.sh <router-ip>`) covering:
   - Lock screen (`sysauth.ut`) dot modes, card styles, and live `#o-lock-tune` customization without JS console errors.
   - Full-page Overview and floating dock Overview modal (`#o-app-win`), rounded sections (e.g. Status -> Firewall), and custom views (`devlog`, `guestwifi`, `health`, `speedtest`) across both dark and light palettes.
4. Ensure no credentials, SSH keys, or personal `.ui_auth` / UCI backups are included in commits.
