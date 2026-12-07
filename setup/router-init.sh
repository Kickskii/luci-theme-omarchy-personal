#!/bin/sh
# Modular OpenWrt 25.12+ router setup helper (run on the router via install.sh)
# Usage: router-init.sh [--guest-wifi] [--hwnat] [--tailscale] [--net-led] [--adguard-init] [--wwan-watchdog] [--adguard-auth user:pass] [--guest-ssid name]

DO_GUEST=0
DO_HWNAT=0
DO_TAILSCALE=0
DO_NETLED=0
DO_AG_INIT=0
DO_WWAN=0
AG_AUTH=""
GUEST_SSID=""

while [ $# -gt 0 ]; do
	case "$1" in
		--guest-wifi) DO_GUEST=1 ;;
		--hwnat) DO_HWNAT=1 ;;
		--tailscale) DO_TAILSCALE=1 ;;
		--net-led) DO_NETLED=1 ;;
		--adguard-init) DO_AG_INIT=1 ;;
		--wwan-watchdog) DO_WWAN=1 ;;
		--adguard-auth) shift; AG_AUTH="${1:-}" ;;
		--guest-ssid) shift; GUEST_SSID="${1:-}" ;;
	esac
	shift
done

append_sysupgrade() {
	grep -qxF "$1" /etc/sysupgrade.conf 2>/dev/null || echo "$1" >> /etc/sysupgrade.conf
}

# ------------------------------------------------------------------------------
# 1. Isolated Guest Wi-Fi (192.168.10.0/24, WPA2-PSK file for guestwifi.sh)
# ------------------------------------------------------------------------------
if [ "$DO_GUEST" = "1" ]; then
	echo "[*] Configuring isolated Guest Wi-Fi network, firewall & WPA2 interfaces..."
	LAN_IP=$(uci -q get network.lan.ipaddr || echo 192.168.1.1)
	LAN_IP=${LAN_IP%%/*}

	uci -q del network.br_guest
	uci set network.br_guest='device'
	uci set network.br_guest.type='bridge'
	uci set network.br_guest.name='br-guest'
	uci set network.br_guest.bridge_empty='1'

	uci -q del network.guest
	uci set network.guest='interface'
	uci set network.guest.proto='static'
	uci set network.guest.device='br-guest'
	uci set network.guest.ipaddr='192.168.10.1'
	uci set network.guest.netmask='255.255.255.0'
	uci commit network

	uci -q del dhcp.guest
	uci set dhcp.guest='dhcp'
	uci set dhcp.guest.interface='guest'
	uci set dhcp.guest.start='100'
	uci set dhcp.guest.limit='100'
	uci set dhcp.guest.leasetime='4h'
	uci set dhcp.guest.dhcpv4='server'
	uci set dhcp.guest.ra='disabled'
	uci set dhcp.guest.dhcpv6='disabled'
	uci set dhcp.guest.ndp='disabled'
	uci add_list dhcp.guest.dhcp_option="6,$LAN_IP"
	uci commit dhcp

	uci -q del firewall.guest_zone
	uci set firewall.guest_zone='zone'
	uci set firewall.guest_zone.name='guest'
	uci add_list firewall.guest_zone.network='guest'
	uci set firewall.guest_zone.input='REJECT'
	uci set firewall.guest_zone.output='ACCEPT'
	uci set firewall.guest_zone.forward='REJECT'

	uci -q del firewall.guest_wan
	uci set firewall.guest_wan='forwarding'
	uci set firewall.guest_wan.src='guest'
	uci set firewall.guest_wan.dest='wan'

	uci -q del firewall.guest_dhcp
	uci set firewall.guest_dhcp='rule'
	uci set firewall.guest_dhcp.name='Allow-Guest-DHCP'
	uci set firewall.guest_dhcp.src='guest'
	uci set firewall.guest_dhcp.proto='udp'
	uci set firewall.guest_dhcp.dest_port='67'
	uci set firewall.guest_dhcp.family='ipv4'
	uci set firewall.guest_dhcp.target='ACCEPT'

	uci -q del firewall.guest_dns
	uci set firewall.guest_dns='rule'
	uci set firewall.guest_dns.name='Allow-Guest-DNS'
	uci set firewall.guest_dns.src='guest'
	uci set firewall.guest_dns.proto='tcp udp'
	uci set firewall.guest_dns.dest_port='53'
	uci set firewall.guest_dns.target='ACCEPT'
	uci commit firewall

	if [ -z "$GUEST_SSID" ]; then
		BASE_SSID=$(uci -q get wireless.default_radio0.ssid || uci -q get wireless.default_radio1.ssid || echo OpenWrt)
		GUEST_SSID="${BASE_SSID} Guest"
	fi

	for r in $(uci show wireless 2>/dev/null | sed -n 's/^wireless\.\([^.=]*\)=wifi-device$/\1/p'); do
		uci -q get "wireless.$r" >/dev/null || continue
		band=$(uci -q get "wireless.$r.band")
		case "$band" in
			5g|5G) ifn="guest5g" ;;
			6g|6G) ifn="guest6g" ;;
			*) ifn="guest2g" ;;
		esac
		sec="guest_${r}"
		uci -q del "wireless.$sec"
		uci set "wireless.$sec=wifi-iface"
		uci set "wireless.$sec.device=$r"
		uci set "wireless.$sec.network=guest"
		uci set "wireless.$sec.mode=ap"
		uci set "wireless.$sec.ifname=$ifn"
		uci set "wireless.$sec.ssid=$GUEST_SSID"
		uci set "wireless.$sec.encryption=psk2"
		uci set "wireless.$sec.wpa_psk_file=/var/run/guestwifi.psk"
		uci set "wireless.$sec.isolate=1"
		uci set "wireless.$sec.disabled=1"
	done
	uci commit wireless

	[ -f /etc/config/guestwifi ] || cat << 'EOF' > /etc/config/guestwifi
config ui 'ui'
	option cap '30'
	option open_min '15'
	option view 'wallet'
EOF

	mkdir -p /etc/hotplug.d/net
	cat << 'EOF' > /etc/hotplug.d/net/99-guest-fw4
case "$INTERFACE" in
	guest2g|guest5g|guest6g)
		[ "$ACTION" = "add" ] && (sleep 2; /etc/init.d/firewall reload) >/dev/null 2>&1 &
		;;
esac
EOF
	chmod 644 /etc/hotplug.d/net/99-guest-fw4
	append_sysupgrade "/etc/hotplug.d/net/99-guest-fw4"

	mkdir -p /etc/nftables.d
	cat << 'EOF' > /etc/nftables.d/50-guest-dns.nft
chain dstnat_guest_dns {
	type nat hook prerouting priority dstnat; policy accept;
	iifname "br-guest" meta l4proto { tcp, udp } th dport 53 redirect to :53 comment "Force guest DNS to the router"
}
EOF
	append_sysupgrade "/etc/nftables.d/50-guest-dns.nft"

	/etc/init.d/network reload >/dev/null 2>&1 || true
	/etc/init.d/dnsmasq restart >/dev/null 2>&1 || true
	/etc/init.d/firewall reload >/dev/null 2>&1 || true
fi

# ------------------------------------------------------------------------------
# 2. Hardware Flow Offloading (HWNAT), WED=N, Packet Steering, irqbalance, Kernel
# ------------------------------------------------------------------------------
if [ "$DO_HWNAT" = "1" ]; then
	echo "[*] Configuring HWNAT, packet steering, kernel tuning & irqbalance..."
	uci set firewall.@defaults[0].flow_offloading='1'
	uci set firewall.@defaults[0].flow_offloading_hw='1'
	uci commit firewall

	if grep -q '^config globals' /etc/config/network 2>/dev/null; then
		uci set network.globals.packet_steering='1'
		uci commit network
	fi

	if grep -q 'mt7915e' /etc/modules* 2>/dev/null || lsmod 2>/dev/null | grep -q mt7915e; then
		if grep -q "wed_enable=" /etc/modules.conf 2>/dev/null; then
			sed -i "s/wed_enable=.*/wed_enable=N/" /etc/modules.conf
		else
			echo "options mt7915e wed_enable=N" >> /etc/modules.conf
		fi
	fi

	grep -q "vm.min_free_kbytes=16384" /etc/sysctl.conf 2>/dev/null || cat << 'EOF' >> /etc/sysctl.conf
vm.min_free_kbytes=16384
net.netfilter.nf_conntrack_udp_timeout=120
net.netfilter.nf_conntrack_udp_timeout_stream=180
EOF
	sysctl -p >/dev/null 2>&1 || true

	apk update >/dev/null 2>&1 && apk add irqbalance luci-app-irqbalance >/dev/null 2>&1 || true
	if uci -q get irqbalance.irqbalance >/dev/null; then
		uci set irqbalance.irqbalance.enabled='1'
		uci commit irqbalance
		/etc/init.d/irqbalance enable >/dev/null 2>&1 || true
		/etc/init.d/irqbalance restart >/dev/null 2>&1 || true
	fi

	/etc/init.d/network reload >/dev/null 2>&1 || true
fi

# ------------------------------------------------------------------------------
# 3. Custom WAN Status LED (for boards with red:status / green:status LEDs)
# ------------------------------------------------------------------------------
if [ "$DO_NETLED" = "1" ]; then
	if [ -d /sys/class/leds/red:status ] && [ -d /sys/class/leds/green:status ]; then
		echo "[*] Installing net-led WAN status service..."
		cat << 'EOF' > /usr/bin/net-led.sh
#!/bin/sh
RED="/sys/class/leds/red:status"
GREEN="/sys/class/leds/green:status"
BLUE="/sys/class/leds/blue:status"

set_led() {
	echo none > "$1/trigger" 2>/dev/null
	if [ "$2" = "on" ]; then
		cat "$1/max_brightness" > "$1/brightness"
	else
		echo 0 > "$1/brightness"
	fi
}

[ -d "$BLUE" ] && set_led "$BLUE" off
state=""
fails=0

while true; do
	if ping -c 1 -W 2 1.1.1.1 >/dev/null 2>&1 || ping -c 1 -W 2 8.8.8.8 >/dev/null 2>&1; then
		fails=0
		if [ "$state" != "green" ]; then
			set_led "$RED" off
			set_led "$GREEN" on
			state="green"
		fi
	else
		fails=$((fails + 1))
		if ip route 2>/dev/null | grep -q '^default'; then
			if [ "$state" != "yellow" ] && { [ -z "$state" ] || [ "$fails" -ge 2 ]; }; then
				set_led "$RED" on
				set_led "$GREEN" on
				state="yellow"
			fi
		elif [ "$state" != "red" ]; then
			set_led "$GREEN" off
			set_led "$RED" on
			state="red"
		fi
	fi
	sleep 5
done
EOF
		chmod +x /usr/bin/net-led.sh

		cat << 'EOF' > /etc/init.d/net-led
#!/bin/sh /etc/rc.common
START=99
USE_PROCD=1

start_service() {
	procd_open_instance
	procd_set_param command /usr/bin/net-led.sh
	procd_set_param respawn
	procd_close_instance
}
EOF
		chmod +x /etc/init.d/net-led
		/etc/init.d/net-led enable >/dev/null 2>&1 || true
		/etc/init.d/net-led restart >/dev/null 2>&1 || true
		append_sysupgrade "/usr/bin/net-led.sh"
		append_sysupgrade "/etc/init.d/net-led"
	else
		echo "[!] Skipping net-led (red:status / green:status LEDs not found)."
	fi
fi

# ------------------------------------------------------------------------------
# 4. AdGuard Home (:53) + dnsmasq (:54) + DoH Upstreams + Hijack + Watchdog
# ------------------------------------------------------------------------------
if [ "$DO_AG_INIT" = "1" ]; then
	echo "[*] Configuring AdGuard Home (:53) + dnsmasq (:54) + Intercept-DNS + dns-watchdog..."
	apk update >/dev/null 2>&1 && apk add adguardhome luci-app-adguardhome https-dns-proxy luci-app-https-dns-proxy >/dev/null 2>&1 || true

	if uci -q get adguardhome.config >/dev/null; then
		uci set adguardhome.config.memlimit='94371840'
		uci commit adguardhome
	fi
	/etc/init.d/https-dns-proxy enable >/dev/null 2>&1 || true
	/etc/init.d/https-dns-proxy restart >/dev/null 2>&1 || true
	/etc/init.d/adguardhome enable >/dev/null 2>&1 || true
	/etc/init.d/adguardhome restart >/dev/null 2>&1 || true
	sleep 2

	if [ ! -f /etc/adguardhome/adguardhome.yaml ]; then
		if [ -z "$AG_AUTH" ]; then
			echo "[!] AdGuard Home is uninitialized on :3000. Pass --adguard-auth user:pass to auto-initialize it."
		else
			AG_USER=${AG_AUTH%%:*}
			AG_PASS=${AG_AUTH#*:}
			uci set dhcp.@dnsmasq[0].port='54'
			uci set dhcp.@dnsmasq[0].cachesize='0'
			uci commit dhcp
			/etc/init.d/dnsmasq restart >/dev/null 2>&1 || true
			sleep 1

			uclient-fetch -q -T 10 --header='Content-Type: application/json' \
				--post-data="{\"web\":{\"ip\":\"0.0.0.0\",\"port\":8080,\"status\":\"\",\"can_autofix\":false},\"dns\":{\"ip\":\"0.0.0.0\",\"port\":53,\"status\":\"\",\"can_autofix\":false},\"username\":\"${AG_USER}\",\"password\":\"${AG_PASS}\"}" \
				-O /dev/null "http://127.0.0.1:3000/control/install/configure" 2>/dev/null || true
			sleep 2

			uclient-fetch -q -T 10 --user="$AG_USER" --password="$AG_PASS" \
				--header='Content-Type: application/json' \
				--post-data='{"upstream_mode":"parallel","upstream_dns":["[/lan/]127.0.0.1:54","127.0.0.1:5053","127.0.0.1:5054"],"bootstrap_dns":["1.1.1.1","9.9.9.9"],"use_private_ptr_resolvers":true,"local_ptr_upstreams":["127.0.0.1:54"],"ratelimit":0,"dnssec_enabled":true,"cache_size":4194304,"cache_optimistic":false}' \
				-O /dev/null "http://127.0.0.1:8080/control/dns_config" 2>/dev/null || true
		fi
	fi

	uci -q del firewall.dns_int
	uci set firewall.dns_int='redirect'
	uci set firewall.dns_int.name='Intercept-DNS'
	uci set firewall.dns_int.family='any'
	uci set firewall.dns_int.proto='tcp udp'
	uci set firewall.dns_int.src='lan'
	uci set firewall.dns_int.src_dport='53'
	uci set firewall.dns_int.dest_port='53'
	uci set firewall.dns_int.target='DNAT'

	uci -q del firewall.dot_fwd
	uci set firewall.dot_fwd='rule'
	uci set firewall.dot_fwd.name='Deny-DoT'
	uci set firewall.dot_fwd.proto='tcp udp'
	uci set firewall.dot_fwd.src='lan'
	uci set firewall.dot_fwd.dest='wan'
	uci set firewall.dot_fwd.dest_port='853'
	uci set firewall.dot_fwd.target='REJECT'
	uci commit firewall
	/etc/init.d/firewall reload >/dev/null 2>&1 || true

	cat << 'EOF' > /usr/bin/dns-watchdog.sh
#!/bin/sh
sleep 30
while true; do
	if [ "$(uci -q get dhcp.@dnsmasq[0].port)" = "54" ] && ping -c 1 -W 2 1.1.1.1 >/dev/null 2>&1; then
		if ! nslookup one.one.one.one 127.0.0.1 >/dev/null 2>&1 && sleep 5 && ! nslookup one.one.one.one 127.0.0.1 >/dev/null 2>&1; then
			logger -t dns-watchdog "AdGuard DNS unresponsive, attempting restart..."
			/etc/init.d/adguardhome restart
			sleep 8
			if ! nslookup one.one.one.one 127.0.0.1 >/dev/null 2>&1; then
				logger -t dns-watchdog "AdGuard still failed; failing over dnsmasq to port 53"
				/etc/init.d/adguardhome stop
				uci set dhcp.@dnsmasq[0].port='53'
				uci commit dhcp
				/etc/init.d/dnsmasq restart
			fi
		fi
	fi
	sleep 15
done
EOF
	chmod +x /usr/bin/dns-watchdog.sh

	cat << 'EOF' > /etc/init.d/dns-watchdog
#!/bin/sh /etc/rc.common
START=99
USE_PROCD=1

start_service() {
	procd_open_instance
	procd_set_param command /usr/bin/dns-watchdog.sh
	procd_set_param respawn
	procd_close_instance
}
EOF
	chmod +x /etc/init.d/dns-watchdog
	/etc/init.d/dns-watchdog enable >/dev/null 2>&1 || true
	/etc/init.d/dns-watchdog restart >/dev/null 2>&1 || true
	append_sysupgrade "/usr/bin/dns-watchdog.sh"
	append_sysupgrade "/etc/init.d/dns-watchdog"
fi

# ------------------------------------------------------------------------------
# 5. Tailscale + luci-app-tailscale-community + 50 MiB GOMEMLIMIT Cap
# ------------------------------------------------------------------------------
if [ "$DO_TAILSCALE" = "1" ]; then
	echo "[*] Installing Tailscale + LuCI UI + GOMEMLIMIT=50MiB + firewall zone..."
	apk update >/dev/null 2>&1 && apk add tailscale luci-app-tailscale-community >/dev/null 2>&1 || true

	if [ -f /etc/init.d/tailscale ] && ! grep -q "GOMEMLIMIT=50MiB" /etc/init.d/tailscale; then
		awk '/TS_DEBUG_FIREWALL_MODE/{print; print "  procd_append_param env GOMEMLIMIT=50MiB"; next}1' /etc/init.d/tailscale > /tmp/ts.tmp && \
			mv /tmp/ts.tmp /etc/init.d/tailscale && chmod +x /etc/init.d/tailscale
	fi

	if ! grep -q "GOMEMLIMIT=50MiB" /etc/rc.local 2>/dev/null; then
		sed -i '/^exit 0/d' /etc/rc.local 2>/dev/null || true
		cat << 'EOF' >> /etc/rc.local
if [ -f /etc/init.d/tailscale ] && ! grep -q "GOMEMLIMIT=50MiB" /etc/init.d/tailscale; then
	awk '/TS_DEBUG_FIREWALL_MODE/{print; print "  procd_append_param env GOMEMLIMIT=50MiB"; next}1' /etc/init.d/tailscale > /tmp/ts.tmp && mv /tmp/ts.tmp /etc/init.d/tailscale && chmod +x /etc/init.d/tailscale && /etc/init.d/tailscale restart
fi
exit 0
EOF
	fi

	/etc/init.d/tailscale enable >/dev/null 2>&1 || true
	/etc/init.d/tailscale restart >/dev/null 2>&1 || true

	uci -q del firewall.tailscale
	uci set firewall.tailscale='zone'
	uci set firewall.tailscale.name='tailscale'
	uci set firewall.tailscale.device='tailscale0'
	uci set firewall.tailscale.input='ACCEPT'
	uci set firewall.tailscale.output='ACCEPT'
	uci set firewall.tailscale.forward='ACCEPT'
	uci set firewall.tailscale.masq='1'

	if ! uci show firewall 2>/dev/null | grep -q "src='tailscale'.*dest='wan'"; then
		uci add firewall forwarding >/dev/null
		uci set firewall.@forwarding[-1].src='tailscale'
		uci set firewall.@forwarding[-1].dest='wan'
	fi
	if ! uci show firewall 2>/dev/null | grep -q "src='tailscale'.*dest='lan'"; then
		uci add firewall forwarding >/dev/null
		uci set firewall.@forwarding[-1].src='tailscale'
		uci set firewall.@forwarding[-1].dest='lan'
	fi
	uci commit firewall
	/etc/init.d/firewall reload >/dev/null 2>&1 || true
fi

# ------------------------------------------------------------------------------
# 6. WWAN STA+AP Watchdog Cron Entry (if /usr/bin/wwan-watchdog.sh is present)
# ------------------------------------------------------------------------------
if [ "$DO_WWAN" = "1" ] && [ -x /usr/bin/wwan-watchdog.sh ]; then
	mkdir -p /etc/crontabs
	touch /etc/crontabs/root
	grep -q '/usr/bin/wwan-watchdog.sh' /etc/crontabs/root || echo '* * * * * /usr/bin/wwan-watchdog.sh' >> /etc/crontabs/root
	/etc/init.d/cron restart >/dev/null 2>&1 || true
	append_sysupgrade "/usr/bin/wwan-watchdog.sh"
fi
