#!/bin/sh
# Wire dnsmasq -> AdGuard Home (:5353) -> https-dns-proxy (:5053 / :5054)
set -e

if uci -q get https-dns-proxy.config >/dev/null; then
	uci set https-dns-proxy.config.dnsmasq_config_update='-'
	uci commit https-dns-proxy
fi

uci -q delete dhcp.@dnsmasq[0].server || true
if [ -f /etc/adguardhome/adguardhome.yaml ]; then
	sed -i 's/^\([[:space:]]*port:\) 53$/\1 5353/' /etc/adguardhome/adguardhome.yaml
	uci add_list dhcp.@dnsmasq[0].server='127.0.0.1#5353'
	CHAIN="LAN (:53) -> dnsmasq -> AdGuard (:5353) -> https-dns-proxy (:5053/:5054)"
else
	# AdGuard Home is uninitialized on :3000; use https-dns-proxy directly so DNS stays up
	uci add_list dhcp.@dnsmasq[0].server='127.0.0.1#5053'
	uci add_list dhcp.@dnsmasq[0].server='127.0.0.1#5054'
	CHAIN="LAN (:53) -> dnsmasq -> https-dns-proxy (:5053/:5054) [AdGuard uninitialized on :3000]"
fi
uci add_list dhcp.@dnsmasq[0].server='/mask.icloud.com/'
uci add_list dhcp.@dnsmasq[0].server='/mask-h2.icloud.com/'
uci add_list dhcp.@dnsmasq[0].server='/use-application-dns.net/'
uci set dhcp.@dnsmasq[0].noresolv='1'
uci commit dhcp

/etc/init.d/https-dns-proxy restart || true
/etc/init.d/adguardhome restart || true
/etc/init.d/dnsmasq restart || true
echo "[+] DoH DNS chain configured: ${CHAIN}"
