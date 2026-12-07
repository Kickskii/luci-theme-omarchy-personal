#!/usr/bin/env bash
# ==============================================================================
# luci-theme-omarchy-personal — Reproducible OpenWrt 25.12 Setup Installer
# Installs the customized Omarchy desktop UI, local WebP wallpapers,
# Guest Wi-Fi, Health Monitor, Speed Test, Alerts & Quick Panel over SSH.
# ==============================================================================

set -euo pipefail

ROUTER_IP="192.168.1.1"
WITH_PACKAGES=0
WITH_BBR=0
WITH_DOH=0
WITH_GUEST=0
WITH_HWNAT=0
WITH_TAILSCALE=0
WITH_NETLED=0
WITH_AG_INIT=0
WITH_WWAN=0
ADGUARD_AUTH=""
GUEST_SSID=""

while [ $# -gt 0 ]; do
	case "$1" in
		--packages) WITH_PACKAGES=1 ;;
		--bbr) WITH_BBR=1 ;;
		--doh) WITH_DOH=1 ;;
		--guest-wifi) WITH_GUEST=1 ;;
		--hwnat) WITH_HWNAT=1 ;;
		--tailscale) WITH_TAILSCALE=1 ;;
		--net-led) WITH_NETLED=1 ;;
		--adguard-init) WITH_AG_INIT=1 ;;
		--wwan-watchdog) WITH_WWAN=1 ;;
		--router)
			WITH_PACKAGES=1; WITH_GUEST=1; WITH_HWNAT=1
			WITH_TAILSCALE=1; WITH_NETLED=1; WITH_AG_INIT=1; WITH_WWAN=1
			;;
		--all) WITH_PACKAGES=1; WITH_BBR=1; WITH_DOH=1 ;;
		--adguard-auth)
			shift
			ADGUARD_AUTH="${1:-}"
			;;
		--guest-ssid)
			shift
			GUEST_SSID="${1:-}"
			;;
		-h|--help)
			echo "Usage: $0 [router_ip] [--packages] [--bbr] [--doh] [--all] [--guest-wifi] [--hwnat] [--tailscale] [--net-led] [--adguard-init] [--wwan-watchdog] [--router] [--adguard-auth user:pass] [--guest-ssid name]"
			exit 0
			;;
		*)
			ROUTER_IP="$1"
			;;
	esac
	shift
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
SSH_OPTS="-o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=5"

echo "======================================================================"
echo "  Omarchy Desktop + Apps Installer -> root@${ROUTER_IP}"
echo "======================================================================"

if ! ssh ${SSH_OPTS} "root@${ROUTER_IP}" "uptime" >/dev/null 2>&1; then
	echo "[-] Cannot reach root@${ROUTER_IP} via SSH."
	exit 1
fi

if [ "$WITH_PACKAGES" = "1" ]; then
	echo "[*] Installing OpenWrt add-on packages from setup/packages.txt..."
	PKGS=$(grep -vE '^\s*(#|$)' "${SCRIPT_DIR}/packages.txt" | tr '\n' ' ')
	if [ "$WITH_HWNAT" = "1" ]; then
		echo "[*] Skipping sqm-scripts/luci-app-sqm/kmod-tcp-bbr (HWNAT enabled)."
		PKGS=$(printf '%s' "$PKGS" | tr ' ' '\n' | grep -vxE 'sqm-scripts|luci-app-sqm|kmod-tcp-bbr' | tr '\n' ' ')
	fi
	ssh ${SSH_OPTS} "root@${ROUTER_IP}" "apk update && apk add ${PKGS}" || true
fi

echo "[*] Staging theme, wallpapers, custom apps & rpcd services..."
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "${STAGE}/www" "${STAGE}/usr/share/ucode/luci" "${STAGE}/etc/uci-defaults"
cp -a "${REPO_DIR}/htdocs/luci-static" "${STAGE}/www/"
cp -a "${REPO_DIR}/ucode/template" "${STAGE}/usr/share/ucode/luci/"
cp -a "${REPO_DIR}/root/etc/uci-defaults/." "${STAGE}/etc/uci-defaults/"
cp -a "${SCRIPT_DIR}/apps/." "${STAGE}/"

if [ "$WITH_BBR" = "1" ]; then
	mkdir -p "${STAGE}/etc/sysctl.d"
	cp "${SCRIPT_DIR}/sysctl-bbr.conf" "${STAGE}/etc/sysctl.d/99-omarchy-bbr.conf"
fi

if [ -n "$ADGUARD_AUTH" ]; then
	mkdir -p "${STAGE}/etc/adguardhome"
	printf '%s\n' "${ADGUARD_AUTH}" > "${STAGE}/etc/adguardhome/.ui_auth"
	chmod 600 "${STAGE}/etc/adguardhome/.ui_auth"
fi

# Strip Windows CRLF from staged scripts so ash/sysctl on OpenWrt never chokes
for f in "${STAGE}/etc/uci-defaults/"* "${STAGE}/usr/bin/"* "${STAGE}/usr/libexec/rpcd/"* "${STAGE}/etc/sysctl.d/"*; do
	if [ -f "$f" ]; then
		sed 's/\r$//' "$f" > "$f.tmp" && mv "$f.tmp" "$f"
	fi
done

tar -C "${STAGE}" -czf - . | ssh ${SSH_OPTS} "root@${ROUTER_IP}" 'tar -C / -xzf -'

if [ "$WITH_DOH" = "1" ]; then
	echo "[*] Configuring AdGuard Home + https-dns-proxy DoH chain..."
	sed 's/\r$//' "${SCRIPT_DIR}/adguard-doh.sh" | ssh ${SSH_OPTS} "root@${ROUTER_IP}" 'sh -s'
fi

ROUTER_ARGS=""
[ "$WITH_GUEST" = "1" ] && ROUTER_ARGS="${ROUTER_ARGS} --guest-wifi"
[ "$WITH_HWNAT" = "1" ] && ROUTER_ARGS="${ROUTER_ARGS} --hwnat"
[ "$WITH_TAILSCALE" = "1" ] && ROUTER_ARGS="${ROUTER_ARGS} --tailscale"
[ "$WITH_NETLED" = "1" ] && ROUTER_ARGS="${ROUTER_ARGS} --net-led"
[ "$WITH_AG_INIT" = "1" ] && ROUTER_ARGS="${ROUTER_ARGS} --adguard-init"
[ "$WITH_WWAN" = "1" ] && ROUTER_ARGS="${ROUTER_ARGS} --wwan-watchdog"
if [ -n "$ROUTER_ARGS" ]; then
	[ -n "$ADGUARD_AUTH" ] && ROUTER_ARGS="${ROUTER_ARGS} --adguard-auth '${ADGUARD_AUTH}'"
	[ -n "$GUEST_SSID" ] && ROUTER_ARGS="${ROUTER_ARGS} --guest-ssid '${GUEST_SSID}'"
	sed 's/\r$//' "${SCRIPT_DIR}/router-init.sh" | ssh ${SSH_OPTS} "root@${ROUTER_IP}" "sh -s -- ${ROUTER_ARGS}"
fi

echo "[*] Activating theme, permissions, crontabs & restarting services..."
ssh ${SSH_OPTS} "root@${ROUTER_IP}" 'sh -s' << 'EOF'
set -e

chmod 755 /usr/bin/health.sh /usr/bin/guestwifi.sh /usr/bin/speedtest.sh /usr/bin/devlog.sh /usr/bin/wwan-watchdog.sh
chmod 755 /usr/libexec/rpcd/guestwifi /usr/libexec/rpcd/health /usr/libexec/rpcd/speedtest /usr/libexec/rpcd/devlog /usr/libexec/rpcd/omarchy-*
chmod 755 /etc/uci-defaults/30_luci-theme-omarchy

# Register theme and set Omarchy as active theme
sh /etc/uci-defaults/30_luci-theme-omarchy
uci set luci.main.mediaurlbase='/luci-static/omarchy'
uci commit luci

# Recreate palette symlinks for Windows-checked-out repos
for f in /www/luci-static/omarchy-* /usr/share/ucode/luci/template/themes/omarchy-*; do
	[ -f "$f" ] && [ ! -L "$f" ] && rm -f "$f" && ln -s omarchy "$f"
done

# Ensure Health, Guest Wi-Fi & Device Usage crontabs are present
mkdir -p /etc/crontabs
touch /etc/crontabs/root
grep -q '/usr/bin/health.sh' /etc/crontabs/root || echo '* * * * * /usr/bin/health.sh' >> /etc/crontabs/root
grep -q '/usr/bin/guestwifi.sh tick' /etc/crontabs/root || echo '* * * * * /usr/bin/guestwifi.sh tick' >> /etc/crontabs/root
grep -q '/usr/bin/devlog.sh' /etc/crontabs/root || echo '* * * * * /usr/bin/devlog.sh' >> /etc/crontabs/root
grep -q '/usr/bin/wwan-watchdog.sh' /etc/crontabs/root || echo '* * * * * /usr/bin/wwan-watchdog.sh' >> /etc/crontabs/root

# Preserve installed scripts and theme templates across OpenWrt sysupgrade
for p in /www/luci-static /usr/share/ucode/luci/template/themes/omarchy /etc/health.services \
	/usr/bin/health.sh /usr/bin/guestwifi.sh /usr/bin/speedtest.sh /usr/bin/devlog.sh /usr/bin/wwan-watchdog.sh \
	/usr/libexec/rpcd/health /usr/libexec/rpcd/guestwifi /usr/libexec/rpcd/speedtest /usr/libexec/rpcd/devlog \
	/usr/libexec/rpcd/omarchy-adguard /usr/libexec/rpcd/omarchy-alerts /usr/libexec/rpcd/omarchy-tailscale; do
	grep -qxF "$p" /etc/sysupgrade.conf 2>/dev/null || echo "$p" >> /etc/sysupgrade.conf
done

[ -f /etc/sysctl.d/99-omarchy-bbr.conf ] && sysctl -p /etc/sysctl.d/99-omarchy-bbr.conf >/dev/null 2>&1 || true

rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
/etc/init.d/rpcd restart
/etc/init.d/cron restart
/etc/init.d/uhttpd restart
EOF

echo "[+] Done! Open https://${ROUTER_IP}/ and hard-refresh your browser."
