'use strict';
'require baseclass';
'require dom';
'require rpc';
'require ui';

/*
 * Slide-out Inspector Drawer for Omarchy's overhauled Overview.
 * Opens details for clients (Experience ring, sparklines, PHY, local alias editor),
 * radios, switch ports (br-lan + LAN1..LAN4), uplink interface, router device,
 * and service quick controls (AdGuard Home, Tailscale).
 */

const callAgToggle = rpc.declare({ object: 'omarchy-adguard', method: 'toggle', params: [ 'enable' ] });
const callTsToggle = rpc.declare({ object: 'omarchy-tailscale', method: 'toggle', params: [ 'enable' ] });
const callTsExit = rpc.declare({ object: 'omarchy-tailscale', method: 'exitnode', params: [ 'advertise' ] });

function modalLink(text, path, title) {
	return E('a', {
		'class': 'btn',
		'href': L.url.apply(L, path),
		'click': function(ev) {
			if (window.self !== window.top && window.parent) {
				ev.preventDefault();
				window.parent.postMessage({
					type: 'o-dock-open',
					path: path.join('/'),
					label: title || text.replace(/\s*↗$/, ''),
					pushHistory: true
				}, location.origin);
			}
		}
	}, [ text ]);
}

const ICONS = [ 'device', 'phone', 'laptop', 'tablet', 'desktop', 'tv', 'printer', 'game', 'router' ];

function kv(k, v, mono) {
	return E('div', { 'class': 'o-dr-kv' }, [
		E('dt', {}, [ k ]),
		E('dd', { 'class': mono ? 'o-dr-mono' : '' }, [].concat(v == null || v === '' ? '—' : v))
	]);
}

function ringSvg(score, level) {
	const ns = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(ns, 'svg');
	svg.setAttribute('viewBox', '0 0 36 36');
	svg.setAttribute('class', 'o-dr-ring-svg is-' + level);
	const c = 2 * Math.PI * 15, f = Math.max(0, Math.min(100, score)) / 100 * c;
	const bg = document.createElementNS(ns, 'circle');
	bg.setAttribute('cx', '18'); bg.setAttribute('cy', '18'); bg.setAttribute('r', '15');
	bg.setAttribute('class', 'o-dr-ring-bg');
	const arc = document.createElementNS(ns, 'circle');
	arc.setAttribute('cx', '18'); arc.setAttribute('cy', '18'); arc.setAttribute('r', '15');
	arc.setAttribute('class', 'o-dr-ring-arc');
	arc.setAttribute('stroke-dasharray', f.toFixed(1) + ' ' + c.toFixed(1));
	svg.appendChild(bg);
	svg.appendChild(arc);
	return svg;
}

function sparkSvg(seriesData, cols, vmax, cls, telemetry) {
	const ns = 'http://www.w3.org/2000/svg';
	const W = 120, H = 30;
	const svg = document.createElementNS(ns, 'svg');
	svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
	svg.setAttribute('preserveAspectRatio', 'none');
	svg.setAttribute('class', 'o-dr-spark ' + (cls || ''));
	if (!seriesData || seriesData.length < 2) return svg;

	const s = telemetry.series;
	const t1 = seriesData[seriesData.length - 1][0];
	const t0 = Math.min(seriesData[0][0], t1 - 60000);
	let max = vmax > 0 ? vmax : 0;
	if (!max) {
		seriesData.forEach(function(p) {
			cols.forEach(function(ci) { if (typeof p[ci] === 'number' && isFinite(p[ci]) && p[ci] > max) max = p[ci]; });
		});
		max = s.niceCeil(Math.max(max * 1.05, 1000));
	}
	cols.slice().reverse().forEach(function(ci, idx) {
		const k = cols.length - 1 - idx;
		const frac = function(v) { return 1 - Math.max(0, Math.min(1, v / max)); };
		const segs = s.trace(seriesData, ci, t0, t1, W, H, 20000, frac);
		if (k === 0) {
			const area = document.createElementNS(ns, 'path');
			area.setAttribute('d', s.curveArea(segs, H));
			area.setAttribute('class', 'o-dr-spark-area');
			svg.appendChild(area);
		}
		const line = document.createElementNS(ns, 'path');
		line.setAttribute('d', s.curvePath(segs));
		line.setAttribute('class', 'o-dr-spark-line' + (k > 0 ? ' is-up' : ''));
		svg.appendChild(line);
	});
	return svg;
}

return baseclass.extend({
	mount(container, telemetry, onAliasChange) {
		this.telemetry = telemetry;
		this.onAliasChange = onAliasChange;
		this.active = null;
		this.editing = false;

		this.titleEl = E('div', { 'class': 'o-dr-head-title' });
		this.bodyEl = E('div', { 'class': 'o-dr-body' });
		this.closeBtn = E('button', {
			'type': 'button', 'class': 'btn o-dr-close',
			'aria-label': _('Close'),
			'click': L.bind(this.close, this)
		}, [ '✕' ]);

		this.panel = E('aside', {
			'id': 'o-drawer', 'role': 'dialog', 'aria-modal': 'true', 'hidden': ''
		}, [
			E('header', { 'class': 'o-dr-head' }, [ this.titleEl, this.closeBtn ]),
			this.bodyEl
		]);
		this.back = E('div', { 'id': 'o-drawer-back', 'hidden': '', 'click': L.bind(this.close, this) });

		container.appendChild(this.back);
		container.appendChild(this.panel);

		document.addEventListener('keydown', L.bind(function(ev) {
			if (ev.key === 'Escape' && this.active && !document.body.classList.contains('modal-overlay-active'))
				this.close();
		}, this));
	},

	open(kind, id) {
		this.active = { kind: kind, id: id };
		this.editing = false;
		if (this.panel.hidden) {
			this.lastFocus = document.activeElement;
			this.panel.hidden = false;
			this.back.hidden = false;
		}
		this.paint();
		this.closeBtn.focus();
	},

	close() {
		if (!this.active) return;
		this.active = null;
		this.editing = false;
		this.panel.hidden = true;
		this.back.hidden = true;
		if (this.lastFocus && this.lastFocus.isConnected)
			this.lastFocus.focus();
	},

	update(model, state) {
		this.model = model;
		this.state = state;
		if (this.active && !this.editing)
			this.paint();
	},

	paint() {
		if (!this.active || !this.model || !this.state) return;
		const a = this.active;
		let view;
		if (a.kind === 'client') view = this.clientView(a.id);
		else if (a.kind === 'radio') view = this.radioView(a.id);
		else if (a.kind === 'lan') view = this.lanView();
		else if (a.kind === 'uplink') view = this.uplinkView();
		else if (a.kind === 'adguard') view = this.adguardView();
		else if (a.kind === 'tailscale') view = this.tailscaleView();
		else view = this.deviceView();

		dom.content(this.titleEl, view.title);
		dom.content(this.bodyEl, view.body);
	},

	clientView(mac) {
		const self = this, t = this.telemetry, fmt = t.fmt, m = this.model, st = this.state;
		let c = m.clients.filter(function(x) { return x.mac === mac; })[0];
		let goneAt = null;
		if (!c) {
			const g = (m.gone || []).filter(function(x) { return x.client.mac === mac; })[0];
			if (g) { c = Object.assign({}, g.client, { gone: true }); goneAt = g.at; }
		}
		if (!c)
			return { title: E('strong', {}, [ mac ]), body: [ E('p', { 'class': 'o-dr-muted' }, [ 'Client is no longer connected.' ]) ] };

		const r = c.gone ? null : st.staRates[c.mac];
		const hist = st.clientHist[c.mac] || [];
		const exp = c.exp || { score: 100, grade: 'Good', level: 'ok', reason: '' };

		const renameSlot = E('div', { 'class': 'o-dr-rename-slot' });
		const editBtn = E('button', {
			'type': 'button', 'class': 'btn',
			'click': function() {
				self.editing = true;
				const cur = t.getAliases()[c.mac] || {};
				const inp = E('input', { 'type': 'text', 'value': c.alias || '', 'placeholder': c.name, 'maxlength': '48' });
				let chosenIcon = cur.icon || c.icon || 'device';
				const iconRow = E('div', { 'class': 'o-dr-chips' }, ICONS.map(function(ic) {
					return E('button', {
						'type': 'button', 'class': 'btn' + (chosenIcon === ic ? ' cbi-button-action' : ''),
						'click': function() {
							chosenIcon = ic;
							Array.prototype.forEach.call(iconRow.children, function(b) { b.classList.toggle('cbi-button-action', b.textContent === ic); });
						}
					}, [ ic ]);
				}));
				const save = function() {
					t.setAlias(c.mac, inp.value, chosenIcon);
					self.editing = false;
					if (self.onAliasChange) self.onAliasChange();
				};
				inp.addEventListener('keydown', function(ev) {
					if (ev.key === 'Enter') { ev.preventDefault(); save(); }
					else if (ev.key === 'Escape') { ev.stopPropagation(); self.editing = false; self.paint(); }
				});
				dom.content(renameSlot, E('div', { 'class': 'o-dr-rename' }, [
					inp, iconRow,
					E('div', { 'class': 'o-dr-actions' }, [
						E('button', { 'type': 'button', 'class': 'btn cbi-button-action', 'click': save }, [ 'Save Name' ]),
						E('button', { 'type': 'button', 'class': 'btn', 'click': function() { self.editing = false; self.paint(); } }, [ 'Cancel' ])
					])
				]));
				inp.focus();
			}
		}, [ c.alias ? 'Rename Device' : 'Set Local Name' ]);

		const sigData = hist.map(function(p) { return [ p[0], isFinite(p[1]) ? Math.max(0, 95 - p[1]) : NaN ]; });
		const body = [
			goneAt ? E('div', { 'class': 'alert-message' }, [ 'Disconnected ' + fmt.ago(Date.now() - goneAt) ]) : '',
			E('div', { 'class': 'o-dr-actions' }, [ editBtn ]),
			renameSlot,
			E('div', { 'class': 'o-dr-exp' }, [
				E('div', { 'class': 'o-dr-ring' }, [ ringSvg(exp.score, exp.level), E('span', { 'class': 'o-dr-ring-n' }, [ String(exp.score) ]) ]),
				E('div', {}, [
					E('strong', {}, [ exp.grade + ' Experience' ]),
					E('div', { 'class': 'o-dr-muted' }, [ exp.reason ])
				])
			]),
			E('div', { 'class': 'o-dr-cards' }, [
				E('div', { 'class': 'o-dr-card' }, [
					E('span', { 'class': 'o-dr-clbl' }, [ 'Signal' ]),
					E('strong', {}, [ c.band === 'wired' ? '1 Gbps FD' : fmt.dbm(c.signal) ]),
					E('small', { 'class': 'o-dr-muted' }, [ c.level.word ]),
					c.band === 'wired' ? '' : sparkSvg(sigData, [ 1 ], 65, 'is-sig', t)
				]),
				E('div', { 'class': 'o-dr-card' }, [
					E('span', { 'class': 'o-dr-clbl' }, [ 'Live Throughput' ]),
					E('strong', {}, [ r ? fmt.bits(r.tx + r.rx) : '—' ]),
					E('small', { 'class': 'o-dr-muted' }, [ r ? ('↓ ' + fmt.bits(r.tx) + ' · ↑ ' + fmt.bits(r.rx)) : 'Measuring…' ]),
					sparkSvg(hist, [ 2, 3 ], 0, '', t)
				])
			]),
			E('h4', {}, [ 'Link & Capabilities' ]),
			E('dl', { 'class': 'o-dr-kvs' }, [
				kv('Network', c.ssid + ' (' + c.bandLabel + ')'),
				kv('To device (TX)', c.tx ? (c.tx.label + (c.tx.detail ? ' · ' + c.tx.detail : '')) : '—'),
				kv('From device (RX)', c.rx ? (c.rx.label + (c.rx.detail ? ' · ' + c.rx.detail : '')) : '—'),
				kv('Features', [ c.wmm ? 'WMM' : null, c.mfp ? 'PMF' : null, c.rrm ? '802.11k' : null, c.mbo ? 'MBO' : null ].filter(Boolean).join(' · ') || '—'),
				kv('Noise / SNR', (c.noise != null && c.signal != null) ? (fmt.dbm(c.noise) + ' · ' + (c.signal - c.noise) + ' dB') : '—')
			]),
			E('h4', {}, [ 'Traffic & Identity' ]),
			E('dl', { 'class': 'o-dr-kvs' }, [
				kv('Downloaded', fmt.bytes(c.txBytes)),
				kv('Uploaded', fmt.bytes(c.rxBytes)),
				kv('Frame stats', c.txPackets ? (c.txPackets + ' sent · ' + c.txRetries + ' retried · ' + c.txFailed + ' failed') : '—'),
				kv('MAC address', c.mac + (c.isPrivate ? ' (Randomised)' : ''), true),
				kv('IP addresses', c.ips.length ? c.ips.join(', ') : '—', true),
				kv('Online duration', c.connected ? fmt.duration(c.connected) : '—')
			])
		];

		return {
			title: [ E('strong', {}, [ c.name ]), E('small', { 'class': 'o-dr-muted' }, [ c.secondary ]) ],
			body: body
		};
	},

	radioView(id) {
		const self = this, t = this.telemetry, fmt = t.fmt, m = this.model, st = this.state;
		const r = m.radios.filter(function(x) { return x.id === id; })[0];
		if (!r) return { title: E('strong', {}, [ id ]), body: [] };
		const rr = st.radioRates[r.id];
		const clients = m.clients.filter(function(c) { return c.radio === r.id; });
		return {
			title: [ E('strong', {}, [ r.bandLabel + ' · ' + (r.gen || r.id) ]), E('small', { 'class': 'o-dr-muted' }, [ r.id + ' · ' + (r.htmode || '') ]) ],
			body: [
				E('div', { 'class': 'o-dr-actions' }, [
					modalLink('Wireless Settings ↗', [ 'admin', 'network', 'wireless' ], _('Wireless'))
				]),
				E('div', { 'class': 'o-dr-cards' }, [
					E('div', { 'class': 'o-dr-card' }, [
						E('span', { 'class': 'o-dr-clbl' }, [ 'Channel' ]),
						E('strong', {}, [ r.channel ? ('Ch ' + r.channel) : '—' ]),
						E('small', { 'class': 'o-dr-muted' }, [ r.spectrum ? (r.spectrum.centre + ' MHz · ' + r.width + ' MHz wide') : '—' ])
					]),
					E('div', { 'class': 'o-dr-card' }, [
						E('span', { 'class': 'o-dr-clbl' }, [ 'Traffic' ]),
						E('strong', {}, [ rr ? fmt.bits(rr.tx + rr.rx) : '—' ]),
						E('small', { 'class': 'o-dr-muted' }, [ rr ? ('↓ ' + fmt.bits(rr.tx) + ' · ↑ ' + fmt.bits(rr.rx)) : 'Measuring…' ]),
						sparkSvg(st.hist.net[r.id] || [], [ 2, 1 ], 0, '', t)
					])
				]),
				E('h4', {}, [ 'Radio Parameters' ]),
				E('dl', { 'class': 'o-dr-kvs' }, [
					kv('Status', r.disabled ? 'Disabled' : (r.up ? 'Up' : 'Down')),
					kv('Tx Power', r.txpower != null ? (r.txpower + ' dBm') : '—'),
					kv('Noise Floor', r.noise != null ? fmt.dbm(r.noise) : 'Not reported'),
					kv('Country', r.country || '—')
				]),
				E('h4', {}, [ 'Clients (' + clients.length + ')' ]),
				clients.length ? E('div', { 'class': 'o-dr-list' }, clients.map(function(c) {
					return E('button', {
						'type': 'button', 'class': 'o-dr-lrow',
						'click': function() { self.open('client', c.mac); }
					}, [ E('span', {}, [ c.name ]), E('span', { 'class': 'o-dr-muted' }, [ fmt.dbm(c.signal) ]) ]);
				})) : E('p', { 'class': 'o-dr-muted' }, [ 'No stations on this radio.' ])
			]
		};
	},

	lanView() {
		const self = this, t = this.telemetry, fmt = t.fmt, m = this.model, st = this.state;
		const br = m.brLan || {}, brSt = br.statistics || {}, lanRate = st.devRates['br-lan'];
		const wired = m.clients.filter(function(c) { return c.band === 'wired'; });
		return {
			title: [ E('strong', {}, [ 'Wired Switch · br-lan' ]), E('small', { 'class': 'o-dr-muted' }, [ m.ports.length + ' physical ports' ]) ],
			body: [
				E('div', { 'class': 'o-dr-actions' }, [
					modalLink('Network Interfaces ↗', [ 'admin', 'network', 'network' ], _('Interfaces'))
				]),
				E('h4', {}, [ 'Physical Ports' ]),
				E('div', { 'class': 'o-dr-cards' }, m.ports.map(function(p) {
					return E('div', { 'class': 'o-dr-card ' + (p.up ? 'is-up' : '') }, [
						E('span', { 'class': 'o-dr-clbl' }, [ p.label ]),
						E('strong', { 'style': p.up ? 'color:var(--o-green)' : '' }, [ p.up ? p.speed : 'Disconnected' ]),
						E('small', { 'class': 'o-dr-muted' }, [ p.rate ? ('↓ ' + fmt.bitsShort(p.rate.tx) + ' ↑ ' + fmt.bitsShort(p.rate.rx)) : (fmt.bytes(p.rxBytes + p.txBytes)) ])
					]);
				})),
				E('h4', {}, [ 'Bridge Telemetry' ]),
				E('dl', { 'class': 'o-dr-kvs' }, [
					kv('Live Rate', lanRate ? ('↓ ' + fmt.bits(lanRate.tx) + ' · ↑ ' + fmt.bits(lanRate.rx)) : '—'),
					kv('MAC / MTU', (br.macaddr || '—') + ' · MTU ' + (br.mtu || 1500), true),
					kv('Total Counters', fmt.bytes(brSt.rx_bytes || 0) + ' RX · ' + fmt.bytes(brSt.tx_bytes || 0) + ' TX')
				]),
				E('h4', {}, [ 'Wired Hosts (' + wired.length + ')' ]),
				wired.length ? E('div', { 'class': 'o-dr-list' }, wired.map(function(c) {
					return E('button', {
						'type': 'button', 'class': 'o-dr-lrow',
						'click': function() { self.open('client', c.mac); }
					}, [ E('span', {}, [ c.name ]), E('span', { 'class': 'o-dr-muted' }, [ c.ips[0] || c.mac ]) ]);
				})) : E('p', { 'class': 'o-dr-muted' }, [ 'No wired ARP/DHCP hosts detected.' ])
			]
		};
	},

	uplinkView() {
		const t = this.telemetry, fmt = t.fmt, up = this.model.uplink, r = this.state.uplinkRate;
		if (!up) return { title: E('strong', {}, [ 'Uplink' ]), body: [ E('p', { 'class': 'o-dr-muted' }, [ 'No active uplink.' ]) ] };
		const s = up.stats || {};
		return {
			title: [ E('strong', {}, [ 'Uplink · ' + up.iface ]), E('small', { 'class': 'o-dr-muted' }, [ up.l3dev + (up.dev !== up.l3dev ? ' -> ' + up.dev : '') ]) ],
			body: [
				E('div', { 'class': 'o-dr-actions' }, [
					modalLink('Interfaces ↗', [ 'admin', 'network', 'network' ], _('Interfaces')),
					modalLink('Realtime ↗', [ 'admin', 'status', 'realtime' ], _('Realtime Graphs'))
				]),
				E('div', { 'class': 'o-dr-cards' }, [
					E('div', { 'class': 'o-dr-card' }, [ E('span', { 'class': 'o-dr-clbl' }, [ 'Download' ]), E('strong', {}, [ r ? fmt.bits(r.rx) : '—' ]), E('small', { 'class': 'o-dr-muted' }, [ up.dev ]) ]),
					E('div', { 'class': 'o-dr-card' }, [ E('span', { 'class': 'o-dr-clbl' }, [ 'Upload' ]), E('strong', {}, [ r ? fmt.bits(r.tx) : '—' ]), E('small', { 'class': 'o-dr-muted' }, [ up.proto ]) ])
				]),
				sparkSvg(this.state.hist.net.uplink || [], [ 1, 2 ], 0, '', t),
				E('h4', {}, [ 'Addressing' ]),
				E('dl', { 'class': 'o-dr-kvs' }, [
					kv('IPv4', up.ipv4.join(', ') || '—', true),
					kv('IPv6', up.ipv6.join(', ') || '—', true),
					kv('Gateway', up.gateway || '—', true),
					kv('DNS', up.dns.join(', ') || '—', true),
					kv('Uptime', up.uptime != null ? fmt.duration(up.uptime) : '—')
				]),
				E('h4', {}, [ 'Interface Counters' ]),
				E('dl', { 'class': 'o-dr-kvs' }, [
					kv('Received', fmt.bytes(s.rx_bytes) + ' (' + (s.rx_errors || 0) + ' err)'),
					kv('Sent', fmt.bytes(s.tx_bytes) + ' (' + (s.tx_errors || 0) + ' err)'),
					kv('Dropped', (s.rx_dropped || 0) + ' in · ' + (s.tx_dropped || 0) + ' out')
				])
			]
		};
	},

	adguardView() {
		const self = this, ag = (this.model.services && this.model.services.ag) || null;
		if (!ag) return { title: E('strong', {}, [ 'AdGuard Home' ]), body: [ E('p', { 'class': 'o-dr-muted' }, [ 'AdGuard Home status unavailable.' ]) ] };
		const port = ag.port || 3000;
		const uiUrl = 'http://' + location.hostname + ':' + port + '/';
		const stateText = ag.running ? (ag.protection ? 'Protected' : 'Paused') : 'Offline';
		const stateCol = ag.running ? (ag.protection ? 'var(--o-green)' : 'var(--o-yellow)') : 'var(--o-red)';

		return {
			title: [ E('strong', {}, [ 'AdGuard Home' ]), E('small', { 'class': 'o-dr-muted' }, [ ':' + port ]) ],
			body: [
				E('div', { 'class': 'o-dr-actions' }, [
					ag.running ? E('button', {
						'type': 'button', 'class': 'btn cbi-button-action',
						'click': function(ev) {
							const b = ev.currentTarget; b.disabled = true;
							callAgToggle(!ag.protection).then(function() {
								if (self.onAliasChange) self.onAliasChange();
							}).finally(function() { b.disabled = false; });
						}
					}, [ ag.protection ? 'Pause Protection' : 'Enable Protection' ]) : '',
					E('a', { 'class': 'btn', 'href': uiUrl, 'target': '_blank', 'rel': 'noopener' }, [ 'Open Web UI (:' + port + ') ↗' ]),
					modalLink('LuCI Service Page ↗', [ 'admin', 'services', 'adguardhome' ], _('AdGuard Home'))
				]),
				E('div', { 'class': 'o-dr-cards' }, [
					E('div', { 'class': 'o-dr-card' }, [
						E('span', { 'class': 'o-dr-clbl' }, [ 'Protection' ]),
						E('strong', { 'style': 'color:' + stateCol }, [ stateText ]),
						E('small', { 'class': 'o-dr-muted' }, [ ag.running ? 'DNS filtering daemon up' : 'Daemon not running' ])
					]),
					E('div', { 'class': 'o-dr-card' }, [
						E('span', { 'class': 'o-dr-clbl' }, [ 'Web Interface' ]),
						E('strong', {}, [ ':' + port ]),
						E('small', { 'class': 'o-dr-muted' }, [ location.hostname ])
					])
				])
			]
		};
	},

	tailscaleView() {
		const self = this, ts = (this.model.services && this.model.services.ts) || null;
		if (!ts || !ts.installed) return { title: E('strong', {}, [ 'Tailscale' ]), body: [ E('p', { 'class': 'o-dr-muted' }, [ 'Tailscale is not installed.' ]) ] };
		const stateCol = ts.running ? 'var(--o-green)' : 'var(--o-dim)';

		return {
			title: [ E('strong', {}, [ 'Tailscale' ]), E('small', { 'class': 'o-dr-muted' }, [ ts.state || 'Stopped' ]) ],
			body: [
				E('div', { 'class': 'o-dr-actions' }, [
					E('button', {
						'type': 'button', 'class': 'btn cbi-button-action',
						'click': function(ev) {
							const b = ev.currentTarget; b.disabled = true;
							callTsToggle(!ts.running).then(function() {
								if (self.onAliasChange) self.onAliasChange();
							}).finally(function() { b.disabled = false; });
						}
					}, [ ts.running ? 'Disconnect' : 'Connect' ]),
					ts.running ? E('button', {
						'type': 'button', 'class': 'btn',
						'click': function(ev) {
							const b = ev.currentTarget; b.disabled = true;
							callTsExit(!ts.exit_node).then(function() {
								if (self.onAliasChange) self.onAliasChange();
							}).finally(function() { b.disabled = false; });
						}
					}, [ ts.exit_node ? 'Disable Exit Node' : 'Advertise Exit Node' ]) : '',
					modalLink('Tailscale Settings ↗', [ 'admin', 'services', 'tailscale' ], _('Tailscale'))
				]),
				ts.auth_url ? E('div', { 'class': 'o-dr-banner' }, [
					E('strong', {}, [ 'Authentication Required' ]),
					E('a', { 'class': 'btn', 'href': ts.auth_url, 'target': '_blank', 'rel': 'noopener', 'style': 'margin-top:6px' }, [ 'Sign in to Tailscale ↗' ])
				]) : '',
				E('dl', { 'class': 'o-dr-kvs' }, [
					kv('State', E('span', { 'style': 'color:' + stateCol }, [ ts.state || (ts.running ? 'Running' : 'Stopped') ])),
					kv('Tailscale IP', ts.ip || '—', true),
					kv('Hostname', ts.hostname || '—', true),
					kv('Exit Node', ts.exit_node ? 'Advertising (0.0.0.0/0)' : 'Off')
				])
			]
		};
	},

	deviceView() {
		const t = this.telemetry, fmt = t.fmt, d = this.model.device, cpu = this.state.cpu;
		return {
			title: [ E('strong', {}, [ d.model ]), E('small', { 'class': 'o-dr-muted' }, [ d.hostname ]) ],
			body: [
				E('div', { 'class': 'o-dr-actions' }, [
					modalLink('System Settings ↗', [ 'admin', 'system', 'system' ], _('System')),
					modalLink('Processes ↗', [ 'admin', 'status', 'processes' ], _('Processes'))
				]),
				E('dl', { 'class': 'o-dr-kvs' }, [
					kv('Platform', d.target || '—'),
					kv('Firmware', d.firmware || '—'),
					kv('Kernel', d.kernel || '—'),
					kv('Temperature', d.tempC != null ? d.tempC.toFixed(1) + ' °C' : '—'),
					kv('Uptime', d.uptime != null ? fmt.duration(d.uptime) : '—'),
					kv('CPU', cpu ? (cpu.pct.toFixed(1) + '% over ' + cpu.cores.length + ' cores') : '—'),
					kv('Load avg', d.load.map(function(v) { return (v / 65536).toFixed(2); }).join(' · ')),
					kv('Memory', d.memory ? (fmt.bytes(d.memory.used) + ' used / ' + fmt.bytes(d.memory.total)) : '—')
				])
			]
		};
	}
});
