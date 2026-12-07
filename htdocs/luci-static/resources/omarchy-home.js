'use strict';
'require baseclass';
'require dom';
'require poll';
'require ui';
'require omarchy-telemetry as telemetry';
'require omarchy-drawer as drawer';

/*
 * Overhauled Omarchy Overview: Vantage-grade real-time telemetry (Network Path,
 * System + Fastfetch + per-core CPU/RAM/Storage, Multi-Link Throughput chart,
 * Switch Ports, Radios & Spectrum, Top Talkers, Wireless Networks, Sortable
 * Clients & Inspector Drawer) natively themed with --o-* tokens.
 */

const LOOK = 'omarchy.look';
const SVGNS = 'http://www.w3.org/2000/svg';
const root = document.documentElement;
const POLL_S = 5;

const SUBSUMED_TITLES = [ 'System', 'Memory', 'Storage', 'Port status', 'Network', 'Wireless', 'Associated Stations' ];

const LOGO = [
	'            ..,,..',
	'      ,;odOMMMMMMMMObo:.',
	'  ,odOMMMMMO""\'\'""OMMMMMObo.',
	'.dMMMM"      .,,.      "OMMMb,',
	' \'0"   ,;ddMMMMMMMMbb:.   "0\'',
	'     oOMMMMO""\'\'""OMMMMOo',
	'   $2;. $1\'0"    .,,.    "0\' $2.:',
	' .OMM*   $1.odMMMMMMbo.   $2*MMO.',
	' MMMO     $1"0"````"0"     $2OMMM',
	'iOMM         $1.oo.         $2MMMi',
	'OMMl        $1:MMMM:        $2lMMO',
	'iMMM         $1\'oo\'         $2MMMi',
	' OMMb                    $2dMMO',
	' \'OMMO.                ,OMMO\'',
	'   "MMMb.            ,dMMM"',
	'     "MMMMbgo-,,-ogdMMMM"',
	'        "*MMMMMMMMMM*"',
	'            `\'""\'`'
];

function svgEl(tag, attrs, parent) {
	const el = document.createElementNS(SVGNS, tag);
	Object.keys(attrs || {}).forEach(function(k) { el.setAttribute(k, String(attrs[k])); });
	if (parent) parent.appendChild(el);
	return el;
}

function logoElement() {
	const el = E('div', { 'class': 'o-ff-logo', 'aria-hidden': 'true' });
	let col = '1';
	LOGO.forEach(function(line) {
		line.split('$').forEach(function(part, i) {
			if (i > 0) { col = part.charAt(0); part = part.slice(1); }
			el.appendChild(E('span', { 'class': 'o-ff-c' + col }, [ part ]));
		});
		el.appendChild(document.createTextNode('\n'));
	});
	return el;
}

function signalGlyph(level) {
	const bars = (level && level.bars) || 0;
	const svg = svgEl('svg', { 'class': 'o-d-sig is-' + ((level && level.level) || 'none'), 'viewBox': '0 0 20 16', 'aria-hidden': 'true' });
	for (let i = 0; i < 4; i++)
		svgEl('rect', { x: 1 + i * 5, y: 12 - i * 3.5, width: 3.4, height: 3 + i * 3.5, rx: 1, 'class': i < bars ? 'on' : 'off' }, svg);
	return svg;
}

function sparkMini(seriesData, cols, vmax, cls) {
	const W = 120, H = 28;
	const svg = svgEl('svg', { 'class': 'o-d-spark ' + (cls || ''), 'viewBox': '0 0 ' + W + ' ' + H, 'preserveAspectRatio': 'none' });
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
		if (k === 0) svgEl('path', { d: s.curveArea(segs, H), 'class': 'o-d-spark-area' }, svg);
		svgEl('path', { d: s.curvePath(segs), 'class': 'o-d-spark-line' + (k > 0 ? ' is-up' : '') }, svg);
	});
	return svg;
}

return baseclass.extend({
	start(menu) {
		const view = document.querySelector('#view');
		this.menu = menu;
		this.ui = { sort: 'live', dir: -1, filter: '', chip: 'all', hover: null };
		this.wireMap = Object.create(null);

		try {
			const look = JSON.parse(localStorage.getItem(LOOK)) || {};
			this.shown = look.home || {};
			this.chartStyle = look.chartStyle || 'overlay';
		} catch (e) {
			this.shown = {};
			this.chartStyle = 'overlay';
		}

		return new Promise(L.bind(function(done) {
			this.drawn = done;
			if (!view) return done();

			/* Wait until stock Overview mounts its sections (or stops spinning), then wrap & start telemetry */
			const tryMount = L.bind(function() {
				if (this.mounted || document.querySelector('#view > .spinning'))
					return;
				this.mount(view);
			}, this);

			this.obs = new MutationObserver(tryMount);
			this.obs.observe(view, { childList: true, subtree: true });
			tryMount();
		}, this));
	},

	mount(view) {
		this.mounted = true;
		if (this.obs) { this.obs.disconnect(); this.obs = null; }

		/* Partition original Overview sections: hide redundant stock hardware cards, keep external extras */
		const stockNodes = Array.prototype.slice.call(view.children);
		const extraNodes = [];
		const subsumedTitles = SUBSUMED_TITLES.map(function(s) { return [ s, _(s) ]; });

		stockNodes.forEach(function(el) {
			const h3 = el.querySelector('.cbi-title h3');
			const title = (h3 && h3.firstChild ? h3.firstChild.textContent : '').trim();
			const isSubsumed = subsumedTitles.some(function(p) { return title === p[0] || title === p[1]; });
			if (isSubsumed) {
				el.classList.add('o-dash-subsumed');
				el.hidden = true;
			} else {
				extraNodes.push(el);
			}
		});

		this.state = telemetry.initState({});
		this.buildLayout(view, extraNodes, stockNodes.filter(function(el) { return el.classList.contains('o-dash-subsumed'); }));
		drawer.mount(this.dashRoot, telemetry, L.bind(this.refresh, this));

		poll.add(L.bind(this.refresh, this), POLL_S);
		document.addEventListener('visibilitychange', L.bind(function() {
			if (!document.hidden && this.paused) this.refresh();
			else this.paintLive();
		}, this));
		document.addEventListener('keydown', L.bind(this.handleKey, this));
		window.setInterval(L.bind(this.paintLive, this), 1000);
		if (window.ResizeObserver)
			new ResizeObserver(L.bind(this.drawWires, this)).observe(this.el.pathBox);

		this.refresh(true).then(L.bind(this.finish, this), L.bind(this.finish, this));
	},

	finish() {
		const view = document.querySelector('#view');
		if (view) view.classList.add('o-home-ready');
		this.drawn();
	},

	refresh(isFirst) {
		if (document.hidden) {
			this.paused = true;
			this.paintLive();
			return Promise.resolve();
		}
		this.paused = false;
		return telemetry.fetchAll(!!isFirst).then(L.bind(function(raw) {
			this.model = telemetry.ingest(this.state, raw);
			this.state.lastOk = Date.now();
			this.state.lastErr = null;
			this.paintAll();
		}, this)).catch(L.bind(function(err) {
			this.state.lastErr = err;
			this.paintLive();
		}, this));
	},

	buildLayout(view, extraNodes, subsumedNodes) {
		const self = this;
		this.el = {};

		/* Header + Health Chips */
		this.el.orb = E('span', { 'class': 'o-d-orb' });
		this.el.headline = E('strong', { 'class': 'o-d-headline' }, [ 'Loading telemetry…' ]);
		this.el.subline = E('span', { 'class': 'o-d-subline' });
		this.el.live = E('span', { 'class': 'o-d-live' }, [ 'Connecting…' ]);
		this.el.health = E('div', { 'class': 'o-d-health' });
		const headWrap = E('div', { 'class': 'o-d-top' }, [
			E('div', { 'class': 'o-d-head' }, [
				E('div', { 'class': 'o-d-head-l' }, [ this.el.orb, E('div', {}, [ this.el.headline, this.el.subline ]) ]),
				this.el.live
			]),
			this.el.health
		]);

		/* 1. Network Path Hero */
		this.el.wiresSvg = svgEl('svg', { 'class': 'o-d-wires', 'viewBox': '0 0 10 10' });
		this.el.flows = E('div', { 'class': 'o-d-flows', 'aria-hidden': 'true' });
		this.el.gwCard = E('button', { 'type': 'button', 'class': 'o-d-node o-d-gw', 'click': function() { drawer.open('uplink', 'uplink'); } });
		this.el.apCard = E('button', { 'type': 'button', 'class': 'o-d-node o-d-ap', 'click': function() { drawer.open('device', 'device'); } });
		this.el.branches = E('div', { 'class': 'o-d-branches' });
		this.el.pathBox = E('div', { 'class': 'o-d-path' }, [ this.el.gwCard, this.el.apCard, this.el.branches, this.el.wiresSvg, this.el.flows ]);
		this.el.kpis = E('div', { 'class': 'o-d-kpis' });

		this.winPath = E('section', { 'class': 'cbi-section o-d-card', 'hidden': (this.shown.path === false) ? '' : null }, [
			E('div', { 'class': 'cbi-title' }, [ E('h3', {}, [ _('Network Path') ]), E('span', { 'class': 'o-d-hint' }, [ _('Click any node to inspect') ]) ]),
			E('div', { 'class': 'o-d-card-body' }, [ this.el.pathBox, this.el.kpis ])
		]);

		/* 2A. System + Fastfetch + CPU/Memory/Storage */
		this.el.ffHost = E('div', { 'class': 'o-ff-title' }, [ E('b', {}, [ 'root' ]), '@', E('b', {}, [ 'OpenWrt' ]) ]);
		this.el.ffLines = {};
		const ffInfo = E('div', { 'class': 'o-ff-info' }, [ this.el.ffHost, E('div', { 'class': 'o-ff-sep' }, [ '-------------' ]) ]);
		[ [ 'Host', 'hw' ], [ 'OS', 'sw' ], [ 'Kernel', 'sw' ], [ 'Theme', 'sw' ], [ 'Uptime', 'age' ], [ 'Temp', 'age' ] ].forEach(L.bind(function(p) {
			const val = E('span', {}, [ '' ]);
			const row = E('div', { 'class': 'o-ff-line o-ff-' + p[1], 'hidden': '' }, [ E('b', {}, [ p[0] + ':' ]), val ]);
			this.el.ffLines[p[0]] = { row: row, val: val };
			ffInfo.appendChild(row);
		}, this));
		ffInfo.appendChild(E('div', { 'class': 'o-ff-strip', 'aria-hidden': 'true' }));

		this.el.cpuVal = E('strong', { 'class': 'o-d-big' }, [ '—' ]);
		this.el.cpuLoad = E('span', { 'class': 'o-d-muted' });
		this.el.cpuSpark = E('div', { 'class': 'o-d-spark-wrap' });
		this.el.cpuCores = E('div', { 'class': 'o-d-cores' });
		this.el.memHead = E('div', { 'class': 'o-d-memhead' });
		this.el.memBar = E('div', { 'class': 'o-d-segbar' });
		this.el.memLeg = E('div', { 'class': 'o-d-memleg' });
		this.el.storage = E('div', { 'class': 'o-d-store' });

		this.winSys = E('section', { 'class': 'cbi-section o-d-card', 'hidden': (this.shown.sys === false) ? '' : null }, [
			E('div', { 'class': 'cbi-title' }, [ E('h3', {}, [ _('System & Identity') ]), E('span', { 'class': 'o-d-hint', 'id': 'o-d-sysup' }) ]),
			E('div', { 'class': 'o-d-card-body o-d-sys-body' }, [
				E('div', { 'id': 'o-fetch' }, [ logoElement(), ffInfo ]),
				E('div', { 'class': 'o-d-cpu-row' }, [
					E('div', {}, [ E('div', { 'class': 'o-d-lbl' }, [ 'CPU' ]), this.el.cpuVal, this.el.cpuLoad ]),
					this.el.cpuSpark,
					this.el.cpuCores
				]),
				E('div', { 'class': 'o-d-mem-row' }, [ E('div', { 'class': 'o-d-lbl' }, [ 'Memory' ]), this.el.memHead, this.el.memBar, this.el.memLeg ]),
				E('div', { 'class': 'o-d-store-row' }, [ E('div', { 'class': 'o-d-lbl' }, [ 'Storage' ]), this.el.storage ])
			])
		]);

		/* 2B. Throughput + Switch Ports */
		this.el.chartRows = E('div', { 'class': 'o-d-charts' });
		this.el.chartCursor = E('div', { 'class': 'o-d-cursor', 'hidden': '' });
		this.el.chartTip = E('div', { 'class': 'o-d-tip', 'hidden': '' });
		this.el.chartOver = E('div', { 'class': 'o-d-chart-over' }, [ this.el.chartCursor, this.el.chartTip ]);
		this.el.chartX = E('div', { 'class': 'o-d-chart-x' });
		const plotWrap = E('div', { 'class': 'o-d-plot-wrap', 'tabindex': '0' }, [ this.el.chartRows, this.el.chartOver, this.el.chartX ]);
		plotWrap.addEventListener('pointermove', L.bind(this.chartPointer, this));
		plotWrap.addEventListener('pointerleave', L.bind(function() { if (!this.ui.hover || this.ui.hover.x != null) this.chartHide(); }, this));
		plotWrap.addEventListener('keydown', L.bind(this.chartKey, this));

		this.el.chartSub = E('span', { 'class': 'o-d-hint' });
		this.el.portsGrid = E('div', { 'class': 'o-d-ports' });

		this.winTp = E('section', { 'class': 'cbi-section o-d-card', 'hidden': (this.shown.throughput === false) ? '' : null }, [
			E('div', { 'class': 'cbi-title' }, [
				E('h3', {}, [ _('Throughput & Switch') ]),
				E('div', { 'class': 'o-d-cmeta' }, [
					this.el.chartSub,
					E('button', { 'type': 'button', 'class': 'btn o-d-mini-btn', 'click': function() { drawer.open('lan', 'lan'); } }, [ 'Switch ↗' ])
				])
			]),
			E('div', { 'class': 'o-d-card-body' }, [
				plotWrap,
				E('div', { 'class': 'o-d-ports-wrap' }, [
					E('div', { 'class': 'o-d-lbl' }, [ 'Physical Ports' ]),
					this.el.portsGrid
				])
			])
		]);

		const pairRow = E('div', { 'class': 'o-d-pair' }, [ this.winSys, this.winTp ]);

		/* 3. Radios + Top Talkers + Wireless Networks */
		this.el.radiosBody = E('div', { 'class': 'o-d-radios' });
		this.el.talkersBody = E('div', { 'class': 'o-d-talkers' });
		this.el.ssidsBody = E('div', { 'class': 'o-d-ssids' });

		const triadRadios = E('section', { 'class': 'cbi-section o-d-card' }, [
			E('div', { 'class': 'cbi-title' }, [
				E('h3', {}, [ _('Radios & Spectrum') ]),
				E('a', {
					'class': 'o-d-hint',
					'href': L.url('admin', 'network', 'wireless'),
					'click': function(ev) {
						if (window.self !== window.top && window.parent) {
							ev.preventDefault();
							window.parent.postMessage({ type: 'o-dock-open', path: 'admin/network/wireless', label: _('Wireless'), pushHistory: true }, location.origin);
						}
					}
				}, [ 'Settings ↗' ])
			]),
			E('div', { 'class': 'o-d-card-body' }, [ this.el.radiosBody ])
		]);
		const triadTalkers = E('section', { 'class': 'cbi-section o-d-card' }, [
			E('div', { 'class': 'cbi-title' }, [ E('h3', {}, [ _('Top Talkers') ]), E('span', { 'class': 'o-d-hint' }, [ _('Live share') ]) ]),
			E('div', { 'class': 'o-d-card-body' }, [ this.el.talkersBody ])
		]);
		const triadSsids = E('section', { 'class': 'cbi-section o-d-card' }, [
			E('div', { 'class': 'cbi-title' }, [ E('h3', {}, [ _('Wireless Networks') ]), E('span', { 'class': 'o-d-hint' }, [ _('Click to filter') ]) ]),
			E('div', { 'class': 'o-d-card-body' }, [ this.el.ssidsBody ])
		]);
		this.winTriad = E('div', { 'class': 'o-d-triad', 'hidden': (this.shown.radios === false) ? '' : null }, [ triadRadios, triadTalkers, triadSsids ]);

		/* 4. Full-Width Clients Table */
		this.el.cCount = E('span', { 'class': 'o-d-hint' });
		this.el.cFilter = E('input', {
			'type': 'text', 'class': 'o-d-search', 'placeholder': _('Filter name, IP, MAC, SSID… (press F)'),
			'input': L.bind(function(ev) { this.ui.filter = ev.target.value; this.paintClients(); }, this)
		});
		this.el.cChips = E('div', { 'class': 'o-d-chips' });
		this.el.cHead = E('thead');
		this.el.cBody = E('tbody');
		this.el.cEmpty = E('p', { 'class': 'o-d-muted', 'hidden': '' });

		this.winClients = E('section', { 'class': 'cbi-section o-d-card', 'id': 'o-clients', 'hidden': (this.shown.clients === false) ? '' : null }, [
			E('div', { 'class': 'cbi-title' }, [ E('h3', {}, [ _('Clients') ]), this.el.cCount ]),
			E('div', { 'class': 'o-d-card-body' }, [
				E('div', { 'class': 'o-d-ctools' }, [ this.el.cFilter, this.el.cChips ]),
				E('div', { 'class': 'o-d-tscroll' }, [ E('table', { 'class': 'table o-d-ctable' }, [ this.el.cHead, this.el.cBody ]) ]),
				this.el.cEmpty
			])
		]);

		/* 5. External non-redundant LuCI overview sections (DHCP Leases, HTTPS DNS Proxy, UPnP) */
		const extraCols = E('div', { 'id': 'o-home-cols' }, extraNodes);
		const subsumedWrap = E('div', { 'hidden': '' }, subsumedNodes);

		this.dashRoot = E('div', { 'class': 'o-dash', 'id': 'o-dash-root' }, [
			headWrap, this.winPath, pairRow, this.winTriad, this.winClients, extraCols, subsumedWrap
		]);

		dom.content(view, [ this.dashRoot ]);
		this.theme(root.getAttribute('data-palette') || 'default');
	},

	windows() {
		return [
			{ key: 'path', title: _('Network Path'), el: this.winPath },
			{ key: 'sys', title: _('System & Fastfetch'), el: this.winSys },
			{ key: 'throughput', title: _('Throughput & Ports'), el: this.winTp },
			{ key: 'radios', title: _('Radios & Talkers'), el: this.winTriad },
			{ key: 'clients', title: _('Clients'), el: this.winClients }
		].filter(function(w) { return !!w.el; });
	},

	show(key, on) {
		const map = { path: this.winPath, sys: this.winSys, throughput: this.winTp, radios: this.winTriad, clients: this.winClients };
		if (map[key]) {
			map[key].hidden = !on;
			if (key === 'path' && on) this.drawWires();
		}
	},

	setChartStyle(style) {
		this.chartStyle = style || 'overlay';
		this.chartHide();
		if (this.model) this.paintThroughput();
	},

	theme(id) {
		const row = this.el && this.el.ffLines && this.el.ffLines.Theme;
		if (row) { row.val.textContent = id; row.row.hidden = !id; }
	},

	readings(info) {
		if (!this.el || !this.el.ffLines || !info) return;
		const f = this.el.ffLines;
		if (info.uptime != null) { f.Uptime.val.textContent = telemetry.fmt.duration(info.uptime); f.Uptime.row.hidden = false; }
	},

	paintAll() {
		if (!this.model) return;
		this.paintHead();
		this.paintPath();
		this.paintSystem();
		this.paintThroughput();
		this.paintPorts();
		this.paintTriad();
		this.paintClients();
		this.paintLive();
		drawer.update(this.model, this.state);
	},

	paintLive() {
		if (!this.el || !this.el.live) return;
		if (this.paused || document.hidden)
			this.el.live.textContent = 'Paused (hidden)';
		else if (this.state.lastErr)
			this.el.live.textContent = 'Reconnecting…';
		else if (this.state.lastOk)
			this.el.live.textContent = 'Live · ' + telemetry.fmt.ago(Date.now() - this.state.lastOk);
	},

	paintHead() {
		const m = this.model, d = m.device, s = m.summary;
		this.el.orb.className = 'o-d-orb is-' + s.level;
		this.el.headline.textContent = s.headline;
		this.el.subline.textContent = [
			d.model, d.firmware.replace(/\s+r\d+-[0-9a-f]+$/, ''),
			d.tempC != null ? (d.tempC.toFixed(1) + ' °C') : null,
			m.clients.length === 1 ? '1 client' : (m.clients.length + ' clients')
		].filter(Boolean).join(' · ');

		dom.content(this.el.health, m.health.map(function(h) {
			const body = [
				E('span', { 'class': 'o-d-chip-dot is-' + h.level }),
				E('span', { 'class': 'o-d-chip-k' }, [ h.title ]),
				E('b', {}, [ h.value ]),
				h.reason ? E('span', { 'class': 'o-d-chip-r' }, [ h.reason ]) : ''
			];
			if (h.drawer)
				return E('button', { 'type': 'button', 'class': 'o-d-hchip is-' + h.level, 'click': function() { drawer.open(h.drawer[0], h.drawer[1]); } }, body);
			const page = h.page || [ 'admin', 'status', 'overview' ];
			return E('a', {
				'class': 'o-d-hchip is-' + h.level,
				'href': L.url.apply(L, page),
				'click': function(ev) {
					if (window.self !== window.top && window.parent) {
						ev.preventDefault();
						window.parent.postMessage({ type: 'o-dock-open', path: page.join('/'), label: h.title, pushHistory: true }, location.origin);
					}
				}
			}, body);
		}));
	},

	paintPath() {
		if (this.winPath.hidden) return;
		const m = this.model, st = this.state, fmt = telemetry.fmt, up = m.uplink, ur = st.uplinkRate;

		dom.content(this.el.gwCard, [
			E('span', { 'class': 'o-d-nk' }, [ 'Uplink · ' + (up ? up.iface : 'none') ]),
			E('strong', { 'class': 'o-d-nt' }, [ up && up.gateway ? up.gateway : 'No route' ]),
			E('span', { 'class': 'o-d-ns' }, [ ur ? ('↓ ' + fmt.bits(ur.rx) + '  ↑ ' + fmt.bits(ur.tx)) : (up ? up.dev : 'Offline') ])
		]);

		dom.content(this.el.apCard, [
			E('span', { 'class': 'o-d-nk' }, [ m.device.hostname || 'Router' ]),
			E('strong', { 'class': 'o-d-nt' }, [ m.device.model ]),
			E('span', { 'class': 'o-d-ns' }, [ (up && up.ipv4[0] ? up.ipv4[0].split('/')[0] : '—') + ' · up ' + fmt.duration(m.device.uptime) ])
		]);

		const branchNodes = [];
		const pairs = [];
		this.el.branchEls = [];

		m.radios.forEach(L.bind(function(r) {
			const rr = st.radioRates[r.id];
			const rBtn = E('button', {
				'type': 'button', 'class': 'o-d-node o-d-rnode' + (r.up ? '' : ' is-off'),
				'click': function() { drawer.open('radio', r.id); }
			}, [
				E('span', { 'class': 'o-d-nk' }, [ r.bandLabel + (r.gen ? (' · ' + r.gen) : '') ]),
				E('strong', { 'class': 'o-d-nt' }, [ r.channel ? ('Ch ' + r.channel + (r.width ? ' · ' + r.width + ' MHz' : '')) : '—' ]),
				E('span', { 'class': 'o-d-ns' }, [ rr ? ('↓ ' + fmt.bitsShort(rr.tx) + '  ↑ ' + fmt.bitsShort(rr.rx)) : (r.up ? 'Idle' : 'Down') ])
			]);

			const rSsids = m.ssids.filter(function(s) { return s.radio === r.id; });
			const ssidBtns = rSsids.map(L.bind(function(s) {
				const stDots = m.clients.filter(function(c) { return c.ssidId === s.id; }).slice(0, 8).map(function(c) {
					return E('i', { 'class': 'o-d-cdot is-' + c.level.level, 'title': c.name + ' (' + fmt.dbm(c.signal) + ')' });
				});
				const sBtn = E('button', {
					'type': 'button', 'class': 'o-d-node o-d-snode' + (s.standby ? ' is-idle' : ''),
					'click': L.bind(function() {
						this.ui.chip = 'all';
						this.ui.filter = s.ssid;
						this.el.cFilter.value = s.ssid;
						this.paintClients();
						this.winClients.scrollIntoView({ behavior: 'smooth', block: 'start' });
					}, this)
				}, [
					E('strong', { 'class': 'o-d-nt' }, [ s.ssid ]),
					E('span', { 'class': 'o-d-ns' }, [
						s.standby ? 'Standby' : (s.clients + (s.clients === 1 ? ' client' : ' clients')),
						stDots.length ? E('span', { 'class': 'o-d-cdots' }, stDots) : ''
					])
				]);
				pairs.push({ key: 's:' + s.id, from: rBtn, to: sBtn, active: !s.standby && s.clients > 0, rate: 5e6 });
				return sBtn;
			}, this));

			pairs.push({ key: 'r:' + r.id, from: this.el.apCard, to: rBtn, active: !!(rr && rr.rx + rr.tx > 50e3), rate: rr ? rr.rx + rr.tx : 0 });
			branchNodes.push(E('div', { 'class': 'o-d-branch' }, [ rBtn, E('div', { 'class': 'o-d-scol' }, ssidBtns) ]));
		}, this));

		const wired = m.clients.filter(function(c) { return c.band === 'wired'; });
		const lanRate = st.devRates['br-lan'];
		const lanBtn = E('button', {
			'type': 'button', 'class': 'o-d-node o-d-rnode',
			'click': function() { drawer.open('lan', 'lan'); }
		}, [
			E('span', { 'class': 'o-d-nk' }, [ 'Ethernet · br-lan' ]),
			E('strong', { 'class': 'o-d-nt' }, [ m.ports.filter(function(p) { return p.up; }).length + '/' + m.ports.length + ' Ports Up' ]),
			E('span', { 'class': 'o-d-ns' }, [ lanRate ? ('↓ ' + fmt.bitsShort(lanRate.tx) + '  ↑ ' + fmt.bitsShort(lanRate.rx)) : (wired.length + ' wired') ])
		]);
		pairs.push({ key: 'r:lan', from: this.el.apCard, to: lanBtn, active: !!(lanRate && lanRate.rx + lanRate.tx > 50e3), rate: lanRate ? lanRate.rx + lanRate.tx : 0 });
		branchNodes.push(E('div', { 'class': 'o-d-branch' }, [ lanBtn ]));

		dom.content(this.el.branches, branchNodes);
		this.wireSpecs = [ { key: 'gw', from: this.el.gwCard, to: this.el.apCard, active: !!(ur && ur.rx + ur.tx > 50e3), rate: ur ? ur.rx + ur.tx : 0, main: true } ].concat(pairs);
		requestAnimationFrame(L.bind(this.drawWires, this));

		/* 4 KPI Quick Strip */
		let busiest = null;
		m.radios.forEach(function(r) {
			const rr = st.radioRates[r.id];
			const tot = rr ? rr.rx + rr.tx : 0;
			if (tot > 0 && (!busiest || tot > busiest.tot)) busiest = { r: r, tot: tot };
		});
		const weakest = m.clients.filter(function(c) { return c.signal != null; }).sort(function(a, b) { return a.signal - b.signal; })[0];
		const kpis = [
			{ k: 'Clients', v: String(m.clients.length), s: m.clients.filter(function(c) { return c.band === '5g'; }).length + ' on 5G · ' + m.clients.filter(function(c) { return c.band === 'wired'; }).length + ' wired', fn: L.bind(function() { this.winClients.scrollIntoView({ behavior: 'smooth' }); }, this) },
			{ k: 'Traffic Now', v: ur ? ('↓ ' + fmt.bits(ur.rx)) : '—', s: ur ? ('↑ ' + fmt.bits(ur.tx) + ' · ' + up.dev) : 'Measuring…', fn: function() { drawer.open('uplink', 'uplink'); } },
			{ k: 'Busiest Radio', v: busiest ? busiest.r.bandLabel : '—', s: busiest ? fmt.bits(busiest.tot) : 'No Wi-Fi traffic', fn: busiest ? function() { drawer.open('radio', busiest.r.id); } : null },
			{ k: 'Weakest Signal', v: weakest ? fmt.dbm(weakest.signal) : '—', s: weakest ? weakest.name : 'All strong / wired', fn: weakest ? function() { drawer.open('client', weakest.mac); } : null }
		];
		dom.content(this.el.kpis, kpis.map(function(x) {
			return E('button', { 'type': 'button', 'class': 'o-d-kpi', 'click': x.fn || function() {} }, [
				E('span', {}, [ x.k ]), E('strong', {}, [ x.v ]), E('small', {}, [ x.s ])
			]);
		}));
	},

	drawWires() {
		const box = this.el.pathBox, svg = this.el.wiresSvg;
		if (!box || !svg || !this.wireSpecs || this.winPath.hidden) return;
		const br = box.getBoundingClientRect();
		if (!br.width) return;
		svg.setAttribute('viewBox', '0 0 ' + Math.round(br.width) + ' ' + Math.round(br.height));
		svg.setAttribute('width', String(Math.round(br.width)));
		svg.setAttribute('height', String(Math.round(br.height)));

		const rect = function(el) {
			const r = el.getBoundingClientRect();
			return { l: r.left - br.left, r: r.right - br.left, t: r.top - br.top, b: r.bottom - br.top, cy: (r.top + r.bottom) / 2 - br.top };
		};
		const self = this, seen = {};
		const noMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
		this.wireSpecs.forEach(function(w) {
			seen[w.key] = true;
			let g = self.wireMap[w.key];
			if (!g) {
				g = self.wireMap[w.key] = {
					base: svgEl('path', { 'class': 'o-d-wire' + (w.main ? ' is-main' : '') }, svg),
					flow: svgEl('path', { 'class': 'o-d-wflow' }, svg),
					fw: self.el.flows.appendChild(E('div', { 'class': 'o-d-fwire' })),
					dots: [], anims: [], d: ''
				};
			}
			const c = telemetry.wires.curve(rect(w.from), rect(w.to));
			const spd = telemetry.wires.speed(w.rate);
			const active = !!w.active;
			g.base.classList.toggle('is-on', active);
			g.flow.classList.toggle('is-on', active);
			if (g.d !== c.d || g.active !== active || g.speed !== spd) {
				g.d = c.d;
				g.active = active;
				g.speed = spd;
				g.base.setAttribute('d', c.d);
				g.flow.setAttribute('d', c.d);
				g.anims.forEach(function(a) { a.cancel(); });
				g.dots.forEach(function(d) { d.remove(); });
				g.anims = []; g.dots = [];
				if (active && !noMotion && typeof g.fw.animate === 'function') {
					const rs = telemetry.wires.resample(c.pts, 8);
					if (rs.pts.length >= 2 && rs.len >= 12) {
						const n = Math.max(1, Math.min(5, Math.round(rs.len / 28)));
						const dur = (rs.len / 36) * (spd === 3 ? 600 : spd === 2 ? 1050 : 1600);
						const kf = telemetry.wires.keyframes(rs.pts);
						for (let i = 0; i < n; i++) {
							const dot = E('span', { 'class': 'o-d-fdot' });
							g.fw.appendChild(dot);
							g.dots.push(dot);
							g.anims.push(dot.animate(kf, { duration: dur, delay: -dur * i / n, iterations: Infinity, easing: 'linear' }));
						}
					}
				}
			}
			g.fw.classList.toggle('is-on', active);
		});
		Object.keys(this.wireMap).forEach(function(k) {
			if (seen[k]) return;
			const g = self.wireMap[k];
			g.anims.forEach(function(a) { a.cancel(); });
			g.base.remove(); g.flow.remove(); g.fw.remove();
			delete self.wireMap[k];
		});
	},

	paintSystem() {
		if (this.winSys.hidden) return;
		const m = this.model, st = this.state, d = m.device, fmt = telemetry.fmt;
		const parts = (document.querySelector('#maincontent').getAttribute('data-o-title') || 'root@OpenWrt').split(': ')[0].split('@');
		dom.content(this.el.ffHost, [ E('b', {}, [ parts[0] ]), '@', E('b', {}, [ d.hostname || parts[1] || 'OpenWrt' ]) ]);
		const setL = L.bind(function(k, v) { const o = this.el.ffLines[k]; if (o) { o.val.textContent = v || ''; o.row.hidden = !v; } }, this);
		setL('Host', d.model);
		setL('OS', d.firmware + (d.target ? ' ' + d.target : ''));
		setL('Kernel', d.kernel);
		setL('Uptime', d.uptime != null ? fmt.duration(d.uptime) : '');
		setL('Temp', d.tempC != null ? d.tempC.toFixed(1) + ' °C' : '');
		const upEl = document.getElementById('o-d-sysup');
		if (upEl) upEl.textContent = d.uptime != null ? ('Up ' + fmt.duration(d.uptime)) : '';

		const cpu = st.cpu;
		this.el.cpuVal.textContent = cpu ? (Math.round(cpu.pct) + '%') : '—';
		this.el.cpuLoad.textContent = 'Load ' + d.load.map(function(v) { return (v / 65536).toFixed(2); }).join(' · ');
		dom.content(this.el.cpuSpark, sparkMini(st.hist.cpu, [ 1 ], 100, 'is-cpu'));
		dom.content(this.el.cpuCores, (cpu ? cpu.cores : []).map(function(p, i) {
			return E('span', { 'class': 'o-d-core', 'title': 'Core ' + i + ': ' + Math.round(p || 0) + '%' }, [
				E('i', { 'style': 'height:' + Math.max(5, Math.min(100, p || 0)).toFixed(0) + '%' })
			]);
		}));

		const mem = d.memory;
		if (mem) {
			dom.content(this.el.memHead, [
				E('strong', {}, [ mem.availPct.toFixed(0) + '% available' ]),
				E('span', { 'class': 'o-d-muted' }, [ fmt.bytes(mem.available) + ' of ' + fmt.bytes(mem.total) ])
			]);
			dom.content(this.el.memBar, mem.segments.map(function(s) {
				return E('span', { 'class': 'o-d-seg is-' + s.key, 'style': 'width:' + s.pct.toFixed(2) + '%', 'title': s.label + ': ' + fmt.bytes(s.bytes) });
			}));
			dom.content(this.el.memLeg, mem.segments.map(function(s) {
				return E('span', {}, [ E('i', { 'class': 'o-d-ldot is-' + s.key }), s.label + ' ' + fmt.bytes(s.bytes) ]);
			}));
		}

		dom.content(this.el.storage, d.storage.map(function(s) {
			return E('div', { 'class': 'o-d-stitem' }, [
				E('div', { 'class': 'o-d-sttop' }, [ E('span', {}, [ s.label ]), E('span', { 'class': 'o-d-muted' }, [ fmt.bytes(s.used) + ' / ' + fmt.bytes(s.total) + ' (' + Math.round(s.usedPct) + '%)' ]) ]),
				E('div', { 'class': 'o-d-stbar' }, [ E('i', { 'class': s.usedPct >= 90 ? 'is-err' : (s.usedPct >= 80 ? 'is-warn' : ''), 'style': 'width:' + Math.max(2, s.usedPct).toFixed(1) + '%' }) ])
			]);
		}));
	},

	paintThroughput() {
		if (this.winTp.hidden) return;
		const m = this.model, net = this.state.hist.net, s = telemetry.series, fmt = telemetry.fmt;
		const W = 560, H = 88, now = Date.now(), style = this.chartStyle;
		const links = [ { key: 'uplink', label: m.uplink ? ('Uplink ' + m.uplink.dev) : 'Uplink', dn: 1, up: 2 } ];
		m.radios.forEach(function(r) { links.push({ key: r.id, label: r.bandLabel + ' Radio', dn: 2, up: 1 }); });

		const dm = s.domain(links.map(function(x) { return net[x.key]; }), now, 60000, 5 * 60 * 1000);
		this.el.chartSub.textContent = dm.full ? 'Last 5 min' : ('Collecting · ' + fmt.duration(dm.age / 1000));
		const rows = [];

		dom.content(this.el.chartRows, links.map(function(lnk) {
			const d = (net[lnk.key] || []).filter(function(p) { return p[0] >= dm.t0 - POLL_S * 1000; });
			const sd = s.stats(d, lnk.dn, dm.t0), su = s.stats(d, lnk.up, dm.t0);
			const last = d.length ? d[d.length - 1] : null, fresh = !!(last && now - last[0] < POLL_S * 3000);
			const g = s.chartGeom(style, sd.peak, su.peak);
			const svg = svgEl('svg', { 'class': 'o-d-msvg', 'viewBox': '0 0 ' + W + ' ' + H, 'preserveAspectRatio': 'none' });
			g.grid.forEach(function(f) { svgEl('path', { d: 'M0 ' + (f * H).toFixed(1) + 'H' + W, 'class': 'o-d-cgrid' }, svg); });
			g.axis.forEach(function(f) { svgEl('path', { d: 'M0 ' + (f * H).toFixed(1) + 'H' + W, 'class': 'o-d-caxis' }, svg); });
			const segD = s.trace(d, lnk.dn, dm.t0, dm.t1, W, H, POLL_S * 3500, g.dn.frac);
			const segU = s.trace(d, lnk.up, dm.t0, dm.t1, W, H, POLL_S * 3500, g.up.frac);
			svgEl('path', { d: s.curveArea(segD, g.dn.base * H), 'class': 'o-d-carea is-dn' }, svg);
			svgEl('path', { d: s.curvePath(segD), 'class': 'o-d-cline is-dn' }, svg);
			svgEl('path', { d: s.curvePath(segU), 'class': 'o-d-cline is-up' }, svg);

			const dotD = E('span', { 'class': 'o-d-cdot-h is-dn', 'hidden': '' });
			const dotU = E('span', { 'class': 'o-d-cdot-h is-up', 'hidden': '' });
			rows.push({ lnk: lnk, d: d, g: g, dotD: dotD, dotU: dotU });

			return E('div', { 'class': 'o-d-crow' }, [
				E('div', { 'class': 'o-d-chead' }, [
					E('strong', {}, [ lnk.label ]),
					E('span', { 'class': 'o-d-cr' }, [
						E('span', { 'class': 'is-dn' }, [ '↓ ' + (fresh && sd.now != null ? fmt.bits(last[lnk.dn]) : '—') ]),
						' · ',
						E('span', { 'class': 'is-up' }, [ '↑ ' + (fresh && su.now != null ? fmt.bits(last[lnk.up]) : '—') ])
					]),
					E('span', { 'class': 'o-d-muted' }, [ sd.peak != null ? ('Peak ↓ ' + fmt.bitsShort(sd.peak)) : 'Collecting…' ])
				]),
				E('div', { 'class': 'o-d-cplot' }, [
					svg, dotD, dotU,
					sd.n ? E('span', { 'class': 'o-d-cscale' }, [ fmt.bits(g.labels[0].v) ]) : E('span', { 'class': 'o-d-cnote' }, [ 'Collecting samples…' ])
				])
			]);
		}));

		this.chartMeta = { t0: dm.t0, t1: dm.t1, rows: rows };
		dom.content(this.el.chartX, [
			E('span', {}, [ fmt.ago(dm.span) ]),
			E('span', {}, [ 'now' ])
		]);
		if (this.ui.hover) this.chartShow(this.ui.hover);
	},

	chartPointer(ev) {
		if (!this.chartMeta) return;
		const r = this.el.chartOver.getBoundingClientRect();
		if (!r.width || ev.clientX < r.left - 4) { this.chartHide(); return; }
		this.chartShow({ x: Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) });
	},

	chartShow(at) {
		const meta = this.chartMeta, s = telemetry.series, fmt = telemetry.fmt;
		if (!meta || !meta.rows.length) return;
		const ref = meta.rows.reduce(function(a, b) { return b.d.length > a.length ? b.d : a; }, []);
		if (!ref.length) return;
		const span = meta.t1 - meta.t0, t = at.t != null ? at.t : (meta.t0 + at.x * span);
		const idx = s.nearest(ref, t);
		if (idx < 0) return;
		const tp = ref[idx][0], xPct = Math.max(0, Math.min(100, (tp - meta.t0) / span * 100));
		this.ui.hover = at.t != null ? { t: tp } : at;
		this.el.chartCursor.hidden = false;
		this.el.chartCursor.style.left = xPct.toFixed(2) + '%';

		const tipRows = meta.rows.map(function(r) {
			const j = s.nearest(r.d, tp);
			const p = (j >= 0 && Math.abs(r.d[j][0] - tp) < POLL_S * 2000) ? r.d[j] : null;
			const vd = p ? p[r.lnk.dn] : null, vu = p ? p[r.lnk.up] : null;
			r.dotD.hidden = vd == null; r.dotU.hidden = vu == null;
			if (vd != null) { r.dotD.style.left = xPct.toFixed(2) + '%'; r.dotD.style.top = (r.g.dn.frac(vd) * 100).toFixed(1) + '%'; }
			if (vu != null) { r.dotU.style.left = xPct.toFixed(2) + '%'; r.dotU.style.top = (r.g.up.frac(vu) * 100).toFixed(1) + '%'; }
			return E('div', { 'class': 'o-d-tip-row' }, [
				E('strong', {}, [ r.lnk.label ]),
				E('span', { 'class': 'is-dn' }, [ '↓ ' + (vd != null ? fmt.bits(vd) : '—') ]),
				E('span', { 'class': 'is-up' }, [ '↑ ' + (vu != null ? fmt.bits(vu) : '—') ])
			]);
		});
		dom.content(this.el.chartTip, [ E('div', { 'class': 'o-d-tip-t' }, [ new Date(tp).toLocaleTimeString() ]) ].concat(tipRows));
		this.el.chartTip.hidden = false;
	},

	chartHide() {
		this.ui.hover = null;
		this.el.chartCursor.hidden = true;
		this.el.chartTip.hidden = true;
		(this.chartMeta ? this.chartMeta.rows : []).forEach(function(r) { r.dotD.hidden = true; r.dotU.hidden = true; });
	},

	chartKey(ev) {
		if (!this.chartMeta) return;
		const ref = this.chartMeta.rows.reduce(function(a, b) { return b.d.length > a.length ? b.d : a; }, []);
		if (!ref.length) return;
		if (ev.key === 'Escape') { this.chartHide(); return; }
		const cur = (this.ui.hover && this.ui.hover.t != null) ? telemetry.series.nearest(ref, this.ui.hover.t) : ref.length - 1;
		if (ev.key === 'ArrowLeft') { ev.preventDefault(); this.chartShow({ t: ref[Math.max(0, cur - 1)][0] }); }
		else if (ev.key === 'ArrowRight') { ev.preventDefault(); this.chartShow({ t: ref[Math.min(ref.length - 1, cur + 1)][0] }); }
	},

	paintPorts() {
		if (this.winTp.hidden) return;
		dom.content(this.el.portsGrid, this.model.ports.map(function(p) {
			return E('button', {
				'type': 'button',
				'class': 'o-d-port ' + (p.up ? 'is-up' : 'is-down'),
				'click': function() { drawer.open('lan', 'lan'); }
			}, [
				E('span', { 'class': 'o-d-plabel' }, [ E('i', { 'class': 'o-d-pled' }), p.label ]),
				E('strong', {}, [ p.speed ])
			]);
		}));
	},

	paintTriad() {
		if (this.winTriad.hidden) return;
		const self = this, m = this.model, st = this.state, fmt = telemetry.fmt;

		dom.content(this.el.radiosBody, m.radios.map(function(r) {
			const rr = st.radioRates[r.id], sp = r.spectrum;
			return E('div', {
				'class': 'o-d-rad', 'tabindex': '0', 'role': 'button',
				'click': function() { drawer.open('radio', r.id); },
				'keydown': function(ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); drawer.open('radio', r.id); } }
			}, [
				E('div', { 'class': 'o-d-rtop' }, [
					E('strong', {}, [ r.bandLabel + (r.gen ? (' · ' + r.gen) : '') ]),
					E('span', { 'class': 'o-d-muted' }, [ 'Ch ' + (r.channel || '—') + (r.width ? ' · ' + r.width + ' MHz' : '') ])
				]),
				sp ? E('div', { 'class': 'o-d-spec', 'title': sp.lo + '–' + sp.hi + ' MHz' }, [
					E('i', { 'style': 'left:' + (sp.from * 100).toFixed(1) + '%;width:' + Math.max(3, (sp.to - sp.from) * 100).toFixed(1) + '%' })
				]) : '',
				E('div', { 'class': 'o-d-rmeta' }, [
					E('span', {}, [ r.txpower != null ? (r.txpower + ' dBm') : '—' ]),
					E('span', {}, [ r.noise != null ? ('Noise ' + fmt.dbm(r.noise)) : 'Noise —' ]),
					E('span', {}, [ rr ? ('↓ ' + fmt.bitsShort(rr.tx)) : (r.clients + ' clients') ])
				])
			]);
		}));

		dom.content(this.el.talkersBody, m.talkers.length ? m.talkers.map(function(t, i) {
			return E('button', {
				'type': 'button', 'class': 'o-d-talk',
				'click': function() { drawer.open('client', t.mac); }
			}, [
				E('div', { 'class': 'o-d-talk-top' }, [
					E('strong', {}, [ (i + 1) + '. ' + t.name ]),
					E('span', {}, [ fmt.bits(t.total) + ' (' + Math.round(t.share * 100) + '%)' ])
				]),
				E('div', { 'class': 'o-d-talk-bar' }, [ E('i', { 'style': 'width:' + Math.max(3, t.share * 100).toFixed(1) + '%' }) ])
			]);
		}) : E('p', { 'class': 'o-d-muted' }, [ 'No active station traffic yet.' ]));

		const ssidRows = m.ssids.map(function(s) {
			return E('button', {
				'type': 'button', 'class': 'o-d-ssidrow' + (s.standby ? ' is-standby' : ''),
				'click': function() {
					self.ui.chip = 'all'; self.ui.filter = s.ssid; self.el.cFilter.value = s.ssid;
					self.paintClients(); self.winClients.scrollIntoView({ behavior: 'smooth' });
				}
			}, [
				E('span', {}, [ E('strong', {}, [ s.ssid ]), E('small', { 'class': 'o-d-muted' }, [ ' · ' + telemetry.BANDS[s.band].short + 'G' ]) ]),
				E('span', { 'class': 'o-d-badge' }, [ s.standby ? 'Standby' : (s.clients + ' active') ])
			]);
		});
		(m.staUplinks || []).forEach(function(u) {
			ssidRows.push(E('div', { 'class': 'o-d-ssidrow is-sta' }, [
				E('span', {}, [ E('strong', {}, [ u.ssid ]), E('small', { 'class': 'o-d-muted' }, [ ' · STA Uplink' ]) ]),
				E('span', { 'class': 'o-d-badge ' + (u.up ? 'is-ok' : 'is-err') }, [ u.up ? 'Connected' : 'Down' ])
			]));
		});
		dom.content(this.el.ssidsBody, ssidRows);
	},

	paintClients() {
		if (!this.model || this.winClients.hidden) return;
		const self = this, m = this.model, st = this.state, fmt = telemetry.fmt, ui = this.ui;
		const chipDefs = [
			[ 'all', 'All', m.clients.length ],
			[ 'band:5g', '5 GHz', m.clients.filter(function(c) { return c.band === '5g'; }).length ],
			[ 'band:2g', '2.4 GHz', m.clients.filter(function(c) { return c.band === '2g'; }).length ],
			[ 'band:wired', 'Wired', m.clients.filter(function(c) { return c.band === 'wired'; }).length ],
			[ 'weak', 'Weak', m.clients.filter(function(c) { return c.signal != null && c.signal < telemetry.WEAK_DBM; }).length ]
		];
		dom.content(this.el.cChips, chipDefs.map(function(d) {
			return E('button', {
				'type': 'button', 'class': 'o-d-fchip' + (ui.chip === d[0] ? ' is-on' : ''),
				'click': function() { ui.chip = d[0]; self.paintClients(); }
			}, [ d[1] + ' ' + d[2] ]);
		}));

		const q = ui.filter.trim().toLowerCase();
		const filtered = m.clients.filter(function(c) {
			if (ui.chip === 'weak' && !(c.signal != null && c.signal < telemetry.WEAK_DBM)) return false;
			if (ui.chip.indexOf('band:') === 0 && c.band !== ui.chip.slice(5)) return false;
			if (!q) return true;
			return [ c.name, c.mac, c.ssid, c.bandLabel ].concat(c.ips).join(' ').toLowerCase().indexOf(q) >= 0;
		});

		const cols = [ [ 'name', 'Device' ], [ 'signal', 'Signal' ], [ 'ssid', 'Network' ], [ 'rate', 'PHY' ], [ 'live', 'Live' ], [ 'exp', 'Score' ], [ 'time', 'Online' ] ];
		const sortVal = function(c, k) {
			const r = st.staRates[c.mac];
			if (k === 'name') return c.name.toLowerCase();
			if (k === 'signal') return c.signal == null ? -999 : c.signal;
			if (k === 'ssid') return (c.ssid + c.band).toLowerCase();
			if (k === 'rate') return Math.max(c.tx && c.tx.rate || 0, c.rx && c.rx.rate || 0);
			if (k === 'exp') return c.exp ? c.exp.score : -1;
			if (k === 'time') return c.connected || 0;
			return r ? r.rx + r.tx : -1;
		};
		filtered.sort(function(a, b) {
			const va = sortVal(a, ui.sort), vb = sortVal(b, ui.sort);
			if (va < vb) return -ui.dir;
			if (va > vb) return ui.dir;
			return a.mac < b.mac ? -1 : 1;
		});

		dom.content(this.el.cHead, E('tr', { 'class': 'tr' }, cols.map(function(col) {
			const on = ui.sort === col[0];
			return E('th', { 'class': 'th' }, [
				E('button', {
					'type': 'button', 'class': 'o-d-sort' + (on ? ' is-on' : ''),
					'click': function() { if (ui.sort === col[0]) ui.dir = -ui.dir; else { ui.sort = col[0]; ui.dir = -1; } self.paintClients(); }
				}, [ col[1] + (on ? (ui.dir > 0 ? ' ↑' : ' ↓') : '') ])
			]);
		})));

		const maxRate = m.clients.reduce(function(mx, c) {
			const r = st.staRates[c.mac];
			return Math.max(mx, r ? r.rx + r.tx : 0);
		}, 1);

		const gone = (ui.chip === 'all' && !q) ? m.gone.map(function(g) { return Object.assign({}, g.client, { gone: true, goneAt: g.at }); }) : [];
		const rows = filtered.concat(gone).map(function(c) {
			const r = c.gone ? null : st.staRates[c.mac];
			const tot = r ? r.rx + r.tx : 0;
			const exp = c.exp || { score: 100, grade: 'Good', level: 'ok' };
			return E('tr', {
				'class': 'tr o-d-crow-tr' + (c.gone ? ' is-gone' : ''),
				'tabindex': '0',
				'click': function() { drawer.open('client', c.mac); },
				'keydown': function(ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); drawer.open('client', c.mac); } }
			}, [
				E('td', { 'class': 'td' }, [
					E('div', { 'class': 'o-d-cname' }, [ E('strong', {}, [ c.name ]), c.isNew ? E('span', { 'class': 'o-d-new' }, [ 'New' ]) : '', c.gone ? E('span', { 'class': 'o-d-muted' }, [ ' · Left ' + fmt.ago(Date.now() - c.goneAt) ]) : '' ]),
					E('div', { 'class': 'o-d-csub' }, [ c.secondary ])
				]),
				E('td', { 'class': 'td' }, c.gone ? [ '—' ] : (c.band === 'wired' ? [ E('span', { 'class': 'is-ok' }, [ '1 Gbps FD' ]) ] : [ E('span', { 'class': 'o-d-sigcell' }, [ signalGlyph(c.level), fmt.dbm(c.signal) ]) ])),
				E('td', { 'class': 'td' }, [ c.ssid, ' ', E('span', { 'class': 'o-d-tag' }, [ c.gen || c.bandLabel ]) ]),
				E('td', { 'class': 'td' }, [ c.tx ? fmt.phyRate(c.tx.rate) : (c.rx ? fmt.phyRate(c.rx.rate) : '—') ]),
				E('td', { 'class': 'td' }, [
					E('div', {}, [ r ? fmt.bits(tot) : '—' ]),
					E('div', { 'class': 'o-d-minibar' }, [ E('i', { 'style': 'width:' + (tot / maxRate * 100).toFixed(0) + '%' }) ])
				]),
				E('td', { 'class': 'td' }, [ E('span', { 'class': 'o-d-score is-' + exp.level }, [ exp.score + ' ' + exp.grade ]) ]),
				E('td', { 'class': 'td' }, [ c.gone ? '—' : (c.connected ? fmt.duration(c.connected) : 'Active') ])
			]);
		});

		dom.content(this.el.cBody, rows);
		this.el.cCount.textContent = filtered.length + ' connected';
		this.el.cEmpty.hidden = rows.length > 0;
		this.el.cEmpty.textContent = m.clients.length ? 'No matching clients.' : 'No clients connected right now.';
	},

	handleKey(ev) {
		const t = ev.target;
		if ((ev.key === 'f' || ev.key === 'F') && (!t || !/INPUT|TEXTAREA|SELECT/.test(t.tagName)) && !ev.ctrlKey && !ev.metaKey && !this.winClients.hidden) {
			ev.preventDefault();
			this.el.cFilter.focus();
			this.el.cFilter.select();
		}
	}
});
