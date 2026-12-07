#!/bin/sh
# WWAN STA+AP watchdog for single-channel radios (e.g. MT7986 phy0).
# When an enabled STA target SSID vanishes, wpa_supplicant off-channel scans
# can starve/drop the sibling AP on the same phy. Pauses STA cleanly while
# target is absent and restores it once a fast AP-side scan sees it again.

LOCK_DIR="/tmp/wwan-watchdog.lock"
MISS_FILE="/tmp/wwan-watchdog.miss"
PROBE_FILE="/tmp/wwan-watchdog.probe"
FREQ_FILE="/tmp/wwan-watchdog.freq"
MAX_MISS=2

if ! mkdir "$LOCK_DIR" 2>/dev/null; then
	exit 0
fi
trap 'rmdir "$LOCK_DIR" 2>/dev/null' EXIT

STA_SEC=$(uci show wireless 2>/dev/null | sed -n "s/^wireless\.\([^.=]*\)\.mode='sta'/\1/p" | head -n1)
[ -z "$STA_SEC" ] && exit 0

RADIO=$(uci -q get "wireless.${STA_SEC}.device")
SSID=$(uci -q get "wireless.${STA_SEC}.ssid")
DISABLED=$(uci -q get "wireless.${STA_SEC}.disabled")
PAUSED=$(uci -q get "wireless.${STA_SEC}._watchdog_paused")
[ -z "$DISABLED" ] && DISABLED=0
[ -z "$PAUSED" ] && PAUSED=0
[ -z "$RADIO" ] || [ -z "$SSID" ] && exit 0

# Respect manual disable in LuCI when not paused by watchdog.
if [ "$DISABLED" = "1" ] && [ "$PAUSED" != "1" ]; then
	rm -f "$MISS_FILE" "$PROBE_FILE"
	exit 0
fi

PHY_NUM="${RADIO#radio}"
find_iface() {
	iw dev 2>/dev/null | awk -v phy="phy#${PHY_NUM}" -v want="$1" '
		/^phy#/ { in_phy = ($1 == phy); next }
		!in_phy { next }
		$1 == "Interface" { cur = $2; next }
		$1 == "type" && $2 == want && cur != "" { print cur; exit }
	'
}

scan_has_ssid() {
	scan_if="$1"
	freq="$2"
	[ -n "$scan_if" ] || return 1
	if [ -n "$freq" ]; then
		iw dev "$scan_if" scan freq "$freq" ssid "$SSID" 2>/dev/null
	else
		iw dev "$scan_if" scan ssid "$SSID" 2>/dev/null
	fi | awk -v target="SSID: $SSID" '
		/^[[:space:]]*SSID: / {
			sub(/^[[:space:]]*/, "")
			if ($0 == target) { found = 1; exit }
		}
		END { exit !found }
	'
}

AP_IF=$(find_iface "AP")
STA_IF=$(find_iface "managed")

if [ "$DISABLED" != "1" ]; then
	if [ "$PAUSED" = "1" ]; then
		uci -q delete "wireless.${STA_SEC}._watchdog_paused"
		uci commit wireless
	fi

	LINK=""
	[ -n "$STA_IF" ] && LINK=$(iw dev "$STA_IF" link 2>/dev/null)
	if printf '%s' "$LINK" | grep -q '^Connected to '; then
		FREQ=$(printf '%s\n' "$LINK" | awk '/^[[:space:]]*freq:/ { print int($2); exit }')
		[ -n "$FREQ" ] && printf '%s\n' "$FREQ" > "$FREQ_FILE"
		rm -f "$MISS_FILE" "$PROBE_FILE"
		exit 0
	fi

	MISS=0
	[ -f "$MISS_FILE" ] && MISS=$(cat "$MISS_FILE" 2>/dev/null || echo 0)
	case "$MISS" in ''|*[!0-9]*) MISS=0 ;; esac
	MISS=$((MISS + 1))
	printf '%s\n' "$MISS" > "$MISS_FILE"

	[ "$MISS" -lt "$MAX_MISS" ] && exit 0

	SCAN_IF="${AP_IF:-$STA_IF}"
	SAVED_FREQ=""
	[ -f "$FREQ_FILE" ] && SAVED_FREQ=$(cat "$FREQ_FILE" 2>/dev/null)
	case "$SAVED_FREQ" in ''|*[!0-9]*) SAVED_FREQ="" ;; esac

	if ! scan_has_ssid "$SCAN_IF" "" && { [ -z "$SAVED_FREQ" ] || ! scan_has_ssid "$SCAN_IF" "$SAVED_FREQ"; }; then
		logger -t wwan-watchdog "Target SSID '$SSID' missing on $RADIO (misses=$MISS); pausing $STA_SEC to protect AP"
		uci set "wireless.${STA_SEC}.disabled=1"
		uci set "wireless.${STA_SEC}._watchdog_paused=1"
		uci commit wireless
		wifi reload "$RADIO"
		rm -f "$MISS_FILE" "$PROBE_FILE"
	elif [ -z "$AP_IF" ] && [ "$MISS" -ge 4 ]; then
		logger -t wwan-watchdog "Target '$SSID' visible but AP missing on $RADIO; reloading radio"
		wifi reload "$RADIO"
		printf '0\n' > "$MISS_FILE"
	fi
	exit 0
fi

# Watchdog-paused state: probe every 2 minutes without disrupting LAN AP clients.
[ -z "$AP_IF" ] && exit 0

PROBE=0
[ -f "$PROBE_FILE" ] && PROBE=$(cat "$PROBE_FILE" 2>/dev/null || echo 0)
case "$PROBE" in ''|*[!0-9]*) PROBE=0 ;; esac
PROBE=$((PROBE + 1))
printf '%s\n' "$PROBE" > "$PROBE_FILE"

[ $((PROBE % 2)) -ne 0 ] && exit 0

SAVED_FREQ=""
[ -f "$FREQ_FILE" ] && SAVED_FREQ=$(cat "$FREQ_FILE" 2>/dev/null)
case "$SAVED_FREQ" in ''|*[!0-9]*) SAVED_FREQ="" ;; esac

# Fast single-channel probe most ticks; full scan every 6th tick in case upstream hopped channels.
CHECK_FREQ="$SAVED_FREQ"
[ $((PROBE % 6)) -eq 0 ] && CHECK_FREQ=""

if scan_has_ssid "$AP_IF" "$CHECK_FREQ"; then
	logger -t wwan-watchdog "Target SSID '$SSID' returned on $RADIO; resuming $STA_SEC"
	uci set "wireless.${STA_SEC}.disabled=0"
	uci -q delete "wireless.${STA_SEC}._watchdog_paused"
	uci commit wireless
	wifi reload "$RADIO"
	rm -f "$MISS_FILE" "$PROBE_FILE"
fi
