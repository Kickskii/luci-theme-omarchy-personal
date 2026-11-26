'use strict';
'require baseclass';
'require rpc';

const STORAGE_KEY = 'omarchy.notify';
const callHealth = rpc.declare({ object: 'health', method: 'get' });
const callAlerts = rpc.declare({ object: 'omarchy-alerts', method: 'get' });
const callWifi = rpc.declare({ object: 'network.wireless', method: 'status' });

const ICONS = {
	bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
	bellOff: '<path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="1" y1="1" x2="23" y2="23"/>',
	refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
	trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
	check: '<circle cx="12" cy="12" r="9"/><path d="M9 12.5l2 2 4-4.5"/>',
	warn: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
	crit: '<circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
	info: '<circle cx="12" cy="12" r="9"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>'
};

function svg(name, sz) {
	const ns = 'http://www.w3.org/2000/svg';
	const s = document.createElementNS(ns, 'svg');
	s.setAttribute('viewBox', '0 0 24 24');
	s.setAttribute('width', String(sz || 15));
	s.setAttribute('height', String(sz || 15));
	s.setAttribute('fill', 'none');
	s.setAttribute('stroke', 'currentColor');
	s.setAttribute('stroke-width', '2');
	s.setAttribute('stroke-linecap', 'round');
	s.setAttribute('stroke-linejoin', 'round');
	s.setAttribute('aria-hidden', 'true');
	s.innerHTML = ICONS[name] || ICONS.bell;
	return s;
}

function getPrefs() {
	try {
		const p = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
		return { dnd: !!p.dnd, muted: Array.isArray(p.muted) ? p.muted : [] };
	}
	catch (e) {
		return { dnd: false, muted: [] };
	}
}

function savePrefs(p) {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify({
			dnd: !!p.dnd,
			muted: (p.muted || []).slice(-60)
		}));
	} catch (e) {}
}

function parseKv(text) {
	const o = {};
	(text || '').split('\n').forEach(function(l) {
		const i = l.indexOf('=');
		if (i > 0) o[l.slice(0, i)] = l.slice(i + 1);
	});
	return o;
}

function fmtAgo(sec) {
	sec = Math.max(0, Math.round(sec));
	if (sec < 60) return sec + 's ago';
	if (sec < 3600) return Math.floor(sec / 60) + 'm ago';
	if (sec < 86400) return Math.floor(sec / 3600) + 'h ago';
	return Math.floor(sec / 86400) + 'd ago';
}

function fmtWhen(ts) {
	if (!ts) return '';
	const d = new Date(ts * 1000);
	return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

return baseclass.extend({
	mount(tray, menu) {
		if (!tray || this.btn)
			return;

		this.menu = menu;
		this.open = false;
		this.alerts = [];
		this.summary = {};
		this.seenKeys = null;
		this.toastTimer = null;

		this.badge = E('span', { 'class': 'o-nb-badge', 'hidden': '' }, [ '0' ]);
		this.btn = E('button', {
			'type': 'button',
			'id': 'o-notify-btn',
			'class': 'o-notify-btn',
			'title': 'Router Alerts & Notifications',
			'aria-label': 'Router Alerts & Notifications',
			'aria-expanded': 'false',
			'click': L.bind(function(ev) {
				ev.stopPropagation();
				this.toggle();
			}, this)
		}, [ svg('bell', 14), this.badge ]);

		this.pop = E('div', { 'id': 'o-notify-pop', 'role': 'dialog', 'aria-label': 'Notifications', 'hidden': '' });
		this.toast = E('div', { 'id': 'o-notify-toast', 'role': 'status', 'hidden': '' });

		tray.appendChild(this.btn);
		document.body.appendChild(this.pop);
		document.body.appendChild(this.toast);

		document.addEventListener('mousedown', L.bind(function(ev) {
			if (this.open && !this.pop.contains(ev.target) && !this.btn.contains(ev.target))
				this.close();
		}, this));

		document.addEventListener('keydown', L.bind(function(ev) {
			if (ev.key === 'Escape' && this.open)
				this.close();
		}, this));

		this.refresh(true);
		window.setInterval(L.bind(this.refresh, this, false), 30000);
	},

	toggle() {
		if (this.open)
			this.close();
		else {
			/* Close other top-bar popups cleanly */
			[ 'o-sys-btn', 'o-clock', 'o-ts-btn' ].forEach(function(id) {
				const b = document.getElementById(id);
				if (b && b.getAttribute('aria-expanded') === 'true')
					b.click();
			});
			this.open = true;
			this.btn.setAttribute('aria-expanded', 'true');
			this.pop.hidden = false;
			this.hideToast();
			this.render();
			this.refresh(false);
		}
	},

	close() {
		this.open = false;
		if (this.btn)
			this.btn.setAttribute('aria-expanded', 'false');
		if (this.pop)
			this.pop.hidden = true;
	},

	openApp(label, path, dockId) {
		this.close();
		this.hideToast();
		L.require('omarchy-dock').then(function(d) {
			d.openWindow({ label: label, path: path, dockId: dockId || path });
		}).catch(function() {
			location.href = L.url(path);
		});
	},

	refresh(isInit) {
		return Promise.all([
			L.resolveDefault(callHealth(), null),
			L.resolveDefault(callAlerts(), null),
			L.resolveDefault(callWifi(), null)
		]).then(L.bind(function(res) {
			this.evaluate(res[0], res[1], res[2], isInit);
		}, this));
	},

	evaluate(hl, al, wifi, isInit) {
		const alerts = [];
		const summary = {
			svcUp: 0, svcTot: 0, temp: null, flashPct: null,
			wanUp: null, wanDev: '', agUp: null, agProt: null
		};
		const now = (hl && hl.now) ? +hl.now : Math.floor(Date.now() / 1000);

		/* 1. Health metrics & watchdog */
		if (hl) {
			const info = parseKv(hl.info);
			const rows = (hl.rows || '').split('\n').filter(Boolean);
			const lastLine = rows.length ? rows[rows.length - 1].split(',') : null;
			const tmax = (lastLine && lastLine[5] !== '' && lastLine[5] != null) ? +lastLine[5] : null;
			if (tmax != null && !isNaN(tmax)) {
				summary.temp = tmax;
				if (tmax >= 85) {
					alerts.push({
						id: 'temp:crit', level: 'crit', source: 'Thermal',
						title: 'Critical CPU temperature (' + tmax.toFixed(1) + ' °C)',
						detail: 'Router exceeded 85 °C thermal threshold.',
						time: 'Now', app: [ 'Health', 'admin/services/health', 'health' ]
					});
				}
				else if (tmax >= 75) {
					alerts.push({
						id: 'temp:warn', level: 'warn', source: 'Thermal',
						title: 'High temperature (' + tmax.toFixed(1) + ' °C)',
						detail: 'Hottest sensor is above 75 °C.',
						time: 'Now', app: [ 'Health', 'admin/services/health', 'health' ]
					});
				}
			}

			if (info.ts) {
				const age = now - (+info.ts);
				if (age > 180) {
					alerts.push({
						id: 'health:stale', level: 'warn', source: 'Health',
						title: 'Health sampler stalled',
						detail: 'Last sample was ' + fmtAgo(age) + ' (check cron daemon).',
						time: fmtAgo(age), app: [ 'Health', 'admin/services/health', 'health' ]
					});
				}
			}

			if (+info.memtotal && info.memavail != null) {
				const availMb = Math.round(+info.memavail / 1024);
				if (availMb < 50) {
					alerts.push({
						id: 'mem:crit', level: 'crit', source: 'Memory',
						title: 'Critically low free RAM (' + availMb + ' MB)',
						detail: 'Available memory dropped below 50 MB.',
						time: 'Now', app: [ 'Health', 'admin/services/health', 'health' ]
					});
				}
				else if (availMb < 100) {
					alerts.push({
						id: 'mem:warn', level: 'warn', source: 'Memory',
						title: 'Low available RAM (' + availMb + ' MB)',
						detail: 'Available memory is under 100 MB.',
						time: 'Now', app: [ 'Health', 'admin/services/health', 'health' ]
					});
				}
			}

			if (+info.ovtotal) {
				const ovPct = Math.round(100 * (+info.ovused) / (+info.ovtotal));
				summary.flashPct = ovPct;
				if (ovPct >= 90) {
					alerts.push({
						id: 'ov:crit', level: 'crit', source: 'Storage',
						title: 'Overlay flash almost full (' + ovPct + '%)',
						detail: 'Free space on /overlay is critically low.',
						time: 'Now', app: [ 'Health', 'admin/services/health', 'health' ]
					});
				}
				else if (ovPct >= 75) {
					alerts.push({
						id: 'ov:warn', level: 'warn', source: 'Storage',
						title: 'Overlay flash usage high (' + ovPct + '%)',
						detail: 'Flash storage passed 75%.',
						time: 'Now', app: [ 'Health', 'admin/services/health', 'health' ]
					});
				}
			}

			if (+info.tmptotal) {
				const tmpPct = Math.round(100 * (+info.tmpused) / (+info.tmptotal));
				if (tmpPct >= 75) {
					alerts.push({
						id: 'tmp:crit', level: 'crit', source: 'Storage',
						title: '/tmp RAM disk high (' + tmpPct + '%)',
						detail: 'Temporary filesystem exceeded 75%.',
						time: 'Now', app: [ 'Health', 'admin/services/health', 'health' ]
					});
				}
			}

			const nc = +info.cores || 4;
			if (info.load) {
				const l1 = parseFloat(info.load.split(' ')[0]);
				if (!isNaN(l1) && l1 >= nc * 0.9) {
					alerts.push({
						id: 'load:warn', level: 'warn', source: 'CPU',
						title: 'High CPU load (' + l1.toFixed(2) + ')',
						detail: '1-minute load average near saturation (' + nc + ' cores).',
						time: 'Now', app: [ 'Health', 'admin/services/health', 'health' ]
					});
				}
			}

			/* Service watchdog state */
			const svcs = (hl.state || '').split('\n').filter(Boolean).map(function(l) { return l.split('|'); });
			const svcNames = {};
			svcs.forEach(function(s) {
				summary.svcTot++;
				const label = s[5] || s[0];
				svcNames[s[0]] = label;
				if (s[1] === 'up' && !(+s[3])) {
					summary.svcUp++;
				}
				else if (s[1] === 'down') {
					alerts.push({
						id: 'svc:down:' + s[0], level: 'crit', source: 'Service',
						title: label + ' stopped',
						detail: s[6] || ('Daemon is not running since ' + fmtWhen(+s[2])),
						time: fmtWhen(+s[2]), app: [ 'Health', 'admin/services/health', 'health' ]
					});
				}
				else if (s[1] === 'up' && +s[3]) {
					alerts.push({
						id: 'svc:check:' + s[0], level: 'warn', source: 'Service',
						title: label + ' needs check',
						detail: s[4] || 'Missed a watchdog check sample.',
						time: 'Now', app: [ 'Health', 'admin/services/health', 'health' ]
					});
				}
			});

			/* Recent service events from last 24h */
			const evs = (hl.events || '').split('\n').filter(Boolean).map(function(l) { return l.split('|'); });
			evs.slice(-6).reverse().forEach(function(e) {
				const ts = +e[0];
				if (now - ts > 86400) return;
				const label = svcNames[e[1]] || e[1];
				const isDown = e[2] === 'down';
				alerts.push({
					id: 'ev:' + e[0] + ':' + e[1] + ':' + e[2],
					level: isDown ? 'warn' : 'info',
					source: 'Event',
					dismissible: true,
					title: label + (isDown ? ' went down' : ' recovered'),
					detail: (e[3] ? e[3] + ' · ' : '') + fmtAgo(now - ts),
					time: fmtWhen(ts),
					app: [ 'Health', 'admin/services/health', 'health' ]
				});
			});
		}

		/* 2. Router uplink, DNS, AdGuard, filtered syslog */
		if (al) {
			summary.wanUp = !!al.wan_up;
			summary.wanDev = al.wan_dev || '';
			summary.agUp = !!al.ag_up;
			summary.agProt = !!al.ag_prot;

			if (!al.wan_up) {
				alerts.push({
					id: 'wan:down', level: 'crit', source: 'Uplink',
					title: 'No active WAN uplink',
					detail: 'Default IPv4/IPv6 route is missing.',
					time: 'Now', app: [ 'Interfaces', 'admin/network/network', 'network' ]
				});
			}
			if (!al.dnsmasq_up) {
				alerts.push({
					id: 'dns:dnsmasq', level: 'crit', source: 'DNS / DHCP',
					title: 'dnsmasq is not running',
					detail: 'LAN DNS forwarding and DHCP leases may fail.',
					time: 'Now', app: [ 'DHCP', 'admin/network/dhcp', 'network' ]
				});
			}
			if (!al.ag_up) {
				alerts.push({
					id: 'ag:down', level: 'crit', source: 'AdGuard',
					title: 'AdGuard Home stopped',
					detail: 'Upstream DNS resolver (:5353) is offline.',
					time: 'Now', app: [ 'AdGuard Home', 'admin/services/adguardhome', 'adguard' ]
				});
			}
			else if (!al.ag_prot) {
				alerts.push({
					id: 'ag:paused', level: 'warn', source: 'AdGuard',
					title: 'AdGuard filtering paused',
					detail: 'DNS ad-blocking protection is turned off.',
					time: 'Now', app: [ 'AdGuard Home', 'admin/services/adguardhome', 'adguard' ]
				});
			}

			if (Array.isArray(al.syslog)) {
				al.syslog.slice().reverse().forEach(function(line, idx) {
					const m = line.match(/^([A-Za-z]+\s+\d+\s+\d+:\d+:\d+\s+\d+)\s+(\S+)\s+([^:]+):\s*(.*)$/);
					const proc = m ? m[3].replace(/\[\d+\]$/, '') : 'syslog';
					const msg = m ? m[4] : line;
					const tm = m ? m[1].split(/\s+/)[2].slice(0, 5) : '';
					const key = 'log:' + proc + ':' + msg.slice(0, 48);
					alerts.push({
						id: key + ':' + idx,
						muteKey: key,
						level: /crit|emerg|oom|segfault|panic|fatal/i.test(line) ? 'crit' : 'warn',
						source: 'Log · ' + proc,
						dismissible: true,
						title: proc + ' alert',
						detail: msg,
						time: tm,
						app: [ 'System Log', 'admin/status/logs', 'status' ]
					});
				});
			}
		}

		/* 3. Wi-Fi radios */
		if (wifi && L.isObject(wifi)) {
			Object.keys(wifi).forEach(function(radio) {
				const r = wifi[radio];
				if (r && r.config && r.config.disabled !== true && r.config.disabled !== '1' && r.up === false) {
					alerts.push({
						id: 'wifi:down:' + radio, level: 'warn', source: 'Wireless',
						title: 'Wi-Fi radio ' + radio + ' is down',
						detail: 'Configured radio is not active.',
						time: 'Now', app: [ 'Wireless', 'admin/network/wireless', 'network' ]
					});
				}
			});
		}

		const prefs = getPrefs();
		const mutedSet = {};
		prefs.muted.forEach(function(k) { mutedSet[k] = true; });

		this.summary = summary;
		this.alerts = alerts.filter(function(a) {
			return !mutedSet[a.muteKey || a.id];
		});

		/* Toast on newly appeared warn/crit alerts after initial load */
		const keysNow = {};
		this.alerts.forEach(function(a) { keysNow[a.muteKey || a.id] = a; });
		if (this.seenKeys && !prefs.dnd && !this.open) {
			const fresh = this.alerts.find(L.bind(function(a) {
				return (a.level === 'crit' || a.level === 'warn') && !this.seenKeys[a.muteKey || a.id];
			}, this));
			if (fresh)
				this.showToast(fresh);
		}
		this.seenKeys = keysNow;

		this.updateBadge();
		if (this.open)
			this.render();
	},

	updateBadge() {
		if (!this.btn || !this.badge) return;
		const active = this.alerts.filter(function(a) { return a.level === 'crit' || a.level === 'warn'; });
		const hasCrit = active.some(function(a) { return a.level === 'crit'; });
		const n = active.length;

		this.btn.classList.toggle('has-crit', hasCrit);
		this.btn.classList.toggle('has-warn', !hasCrit && n > 0);
		this.badge.hidden = n === 0;
		this.badge.textContent = n > 9 ? '9+' : String(n);
		this.btn.title = n ? (n + ' active router alert' + (n > 1 ? 's' : '')) : 'Router Notifications (All Clear)';
	},

	muteAlert(a) {
		const p = getPrefs();
		const k = a.muteKey || a.id;
		if (p.muted.indexOf(k) < 0) p.muted.push(k);
		savePrefs(p);
		this.alerts = this.alerts.filter(function(x) { return (x.muteKey || x.id) !== k; });
		this.updateBadge();
		if (this.open) this.render();
	},

	clearDismissible() {
		const p = getPrefs();
		this.alerts.forEach(function(a) {
			const k = a.muteKey || a.id;
			if (p.muted.indexOf(k) < 0) p.muted.push(k);
		});
		savePrefs(p);
		this.alerts = [];
		this.updateBadge();
		if (this.open) this.render();
	},

	restoreMuted() {
		const p = getPrefs();
		p.muted = [];
		savePrefs(p);
		this.refresh(false);
	},

	toggleDnd() {
		const p = getPrefs();
		p.dnd = !p.dnd;
		savePrefs(p);
		if (p.dnd) this.hideToast();
		this.render();
	},

	showToast(alert) {
		if (!this.toast) return;
		clearTimeout(this.toastTimer);
		L.dom.content(this.toast, [
			E('span', { 'class': 'o-nt-dot is-' + alert.level }),
			E('div', { 'class': 'o-nt-tmsg' }, [
				E('b', {}, [ alert.title ]),
				E('span', {}, [ alert.detail ])
			]),
			E('button', {
				'type': 'button',
				'class': 'o-nt-x',
				'aria-label': 'Dismiss',
				'click': L.bind(function(ev) { ev.stopPropagation(); this.hideToast(); }, this)
			}, [ '✕' ])
		]);
		this.toast.className = 'is-' + alert.level;
		this.toast.onclick = L.bind(function() {
			this.hideToast();
			if (alert.app) this.openApp(alert.app[0], alert.app[1], alert.app[2]);
		}, this);
		this.toast.hidden = false;
		this.toastTimer = window.setTimeout(L.bind(this.hideToast, this), 6000);
	},

	hideToast() {
		clearTimeout(this.toastTimer);
		if (this.toast) this.toast.hidden = true;
	},

	render() {
		const prefs = getPrefs();
		const s = this.summary;
		const critCount = this.alerts.filter(function(a) { return a.level === 'crit'; }).length;
		const warnCount = this.alerts.filter(function(a) { return a.level === 'warn'; }).length;
		const probCount = critCount + warnCount;

		const head = E('div', { 'class': 'o-nt-head' }, [
			E('div', { 'class': 'o-nt-htitle' }, [
				E('b', {}, [ 'Notifications' ]),
				E('span', {
					'class': 'o-nt-pill ' + (critCount ? 'is-crit' : (warnCount ? 'is-warn' : 'is-ok'))
				}, [
					E('i'),
					probCount ? (probCount + ' Alert' + (probCount > 1 ? 's' : '')) : 'All Clear'
				])
			]),
			E('div', { 'class': 'o-nt-hacts' }, [
				E('button', {
					'type': 'button',
					'class': 'o-qs-ibtn' + (prefs.dnd ? ' is-dnd' : ''),
					'title': prefs.dnd ? 'Notifications Muted (Click to Unmute)' : 'Mute Pop-up Toasts',
					'click': L.bind(this.toggleDnd, this)
				}, [ svg(prefs.dnd ? 'bellOff' : 'bell', 14) ]),
				E('button', {
					'type': 'button',
					'class': 'o-qs-ibtn',
					'title': 'Check Now',
					'click': L.bind(function() { this.refresh(false); }, this)
				}, [ svg('refresh', 14) ]),
				E('button', {
					'type': 'button',
					'class': 'o-qs-ibtn',
					'title': 'Clear Notifications',
					'click': L.bind(this.clearDismissible, this)
				}, [ svg('trash', 14) ])
			])
		]);

		const chips = [];
		if (s.svcTot)
			chips.push([ s.svcUp === s.svcTot ? 'ok' : 'crit', 'Services ' + s.svcUp + '/' + s.svcTot ]);
		if (s.wanUp != null)
			chips.push([ s.wanUp ? 'ok' : 'crit', 'WAN ' + (s.wanUp ? (s.wanDev || 'Up') : 'Down') ]);
		if (s.agUp != null)
			chips.push([ (s.agUp && s.agProt) ? 'ok' : (s.agUp ? 'warn' : 'crit'), 'AdGuard ' + (s.agUp ? (s.agProt ? 'On' : 'Paused') : 'Off') ]);
		if (s.temp != null)
			chips.push([ s.temp >= 85 ? 'crit' : (s.temp >= 75 ? 'warn' : 'ok'), Math.round(s.temp) + ' °C' ]);

		const strip = E('div', { 'class': 'o-nt-strip' }, chips.map(function(c) {
			return E('span', { 'class': 'o-nt-chip is-' + c[0] }, [ E('i'), c[1] ]);
		}));

		let body;
		if (this.alerts.length) {
			body = E('div', { 'class': 'o-nt-list' }, this.alerts.map(L.bind(function(a) {
				return E('div', {
					'class': 'o-nt-card is-' + a.level,
					'click': L.bind(function() {
						if (a.app) this.openApp(a.app[0], a.app[1], a.app[2]);
					}, this)
				}, [
					E('span', { 'class': 'o-nt-ico is-' + a.level }, [ svg(a.level === 'info' ? 'info' : (a.level === 'crit' ? 'crit' : 'warn'), 15) ]),
					E('div', { 'class': 'o-nt-cbody' }, [
						E('div', { 'class': 'o-nt-ctop' }, [
							E('span', { 'class': 'o-nt-src' }, [ a.source ]),
							E('span', { 'class': 'o-nt-tm' }, [ a.time || '' ])
						]),
						E('div', { 'class': 'o-nt-ctitle' }, [ a.title ]),
						E('div', { 'class': 'o-nt-cdesc' }, [ a.detail ])
					]),
					E('button', {
						'type': 'button',
						'class': 'o-nt-x',
						'title': 'Dismiss alert',
						'aria-label': 'Dismiss',
						'click': L.bind(function(ev) {
							ev.stopPropagation();
							this.muteAlert(a);
						}, this)
					}, [ '✕' ])
				]);
			}, this)));
		}
		else {
			body = E('div', { 'class': 'o-nt-empty' }, [
				E('span', { 'class': 'o-nt-okico' }, [ svg('check', 22) ]),
				E('b', {}, [ 'No Active Alerts' ]),
				E('p', {}, [ 'All monitored services, links, storage, and sensors are healthy.' ]),
				prefs.muted.length ? E('button', {
					'type': 'button',
					'class': 'o-nt-restore',
					'click': L.bind(this.restoreMuted, this)
				}, [ 'Restore ' + prefs.muted.length + ' dismissed' ]) : ''
			]);
		}

		const foot = E('div', { 'class': 'o-nt-foot' }, [
			E('button', {
				'type': 'button',
				'class': 'o-qs-act',
				'click': L.bind(function() { this.openApp('Health', 'admin/services/health', 'health'); }, this)
			}, [ 'Open Health' ]),
			E('button', {
				'type': 'button',
				'class': 'o-qs-act',
				'click': L.bind(function() { this.openApp('System Log', 'admin/status/logs', 'status'); }, this)
			}, [ 'System Log' ])
		]);

		L.dom.content(this.pop, [ head, strip, body, foot ]);
	}
});
