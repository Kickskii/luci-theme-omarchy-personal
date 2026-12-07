'use strict';
'require baseclass';
'require rpc';
'require ui';

const LOOK = 'omarchy.look';
const callAgStatus = rpc.declare({ object: 'omarchy-adguard', method: 'status' });

const ICONS = {
	home: '<path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6h-5v6H4a1 1 0 0 1-1-1z"/>',
	wifi: '<path d="M2 8.5a16 16 0 0 1 20 0M5.5 12.5a11 11 0 0 1 13 0M9 16.5a6 6 0 0 1 6 0"/><circle cx="12" cy="20" r="1.3" fill="currentColor" stroke="none"/>',
	health: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
	speed: '<path d="M12 4a9 9 0 0 0-9 9c0 2.4.9 4.5 2.4 6h13.2A8.9 8.9 0 0 0 21 13a9 9 0 0 0-9-9z"/><path d="M12 13l4-4"/>',
	devlog: '<rect x="3" y="4" width="18" height="12" rx="1"/><path d="M8 20h8M12 16v4M7 12l3-3 3 2 4-4"/>',
	tailscale: '<circle cx="5" cy="5" r="1.8" fill="currentColor" opacity=".35" stroke="none"/><circle cx="12" cy="5" r="1.8" fill="currentColor" opacity=".35" stroke="none"/><circle cx="19" cy="5" r="1.8" fill="currentColor" opacity=".35" stroke="none"/><circle cx="5" cy="12" r="1.8" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.8" fill="currentColor" stroke="none"/><circle cx="5" cy="19" r="1.8" fill="currentColor" opacity=".35" stroke="none"/><circle cx="12" cy="19" r="1.8" fill="currentColor" stroke="none"/><circle cx="19" cy="19" r="1.8" fill="currentColor" opacity=".35" stroke="none"/>',
	adguard: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z"/><path d="M9.5 12.2l1.8 1.8 3.5-3.8"/>',
	network: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 9h18M8 14h2M14 14h2"/>',
	services: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
	system: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>',
	status: '<path d="M4 19V5M4 19h16"/><path d="M8 15l3-4 3 2 4-5"/>',
	appearance: '<path d="M12 3a9 9 0 0 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.3-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.4c2 0 3.6-1.6 3.6-3.6C21 6.7 17 3 12 3z"/><circle cx="7.5" cy="10.5" r="1" fill="currentColor"/><circle cx="10.5" cy="7.5" r="1" fill="currentColor"/><circle cx="14.5" cy="7.5" r="1" fill="currentColor"/><circle cx="16.5" cy="10.5" r="1" fill="currentColor"/>'
};

function svgIcon(name) {
	const ns = 'http://www.w3.org/2000/svg';
	const s = document.createElementNS(ns, 'svg');
	s.setAttribute('viewBox', '0 0 24 24');
	s.setAttribute('fill', 'none');
	s.setAttribute('stroke', 'currentColor');
	s.setAttribute('stroke-width', '1.9');
	s.setAttribute('stroke-linecap', 'round');
	s.setAttribute('stroke-linejoin', 'round');
	s.setAttribute('aria-hidden', 'true');
	s.innerHTML = ICONS[name] || ICONS.services;
	return s;
}

const DOCK_SPEC = [
	{ id: 'overview', label: 'Overview', icon: 'home', path: 'admin/status/overview' },
	{ id: 'guestwifi', label: 'Guest Wi-Fi', icon: 'wifi', path: 'admin/services/guestwifi' },
	{ id: 'health', label: 'Health', icon: 'health', path: 'admin/services/health' },
	{ id: 'speedtest', label: 'Speed Test', icon: 'speed', path: 'admin/services/speedtest' },
	{ id: 'devlog', label: 'Device Usage', icon: 'devlog', path: 'admin/services/devlog' },
	{ id: 'tailscale', label: 'Tailscale', icon: 'tailscale', path: 'admin/services/tailscale' },
	{ id: 'adguard', label: 'AdGuard Home', icon: 'adguard', path: 'admin/services/adguardhome' },
	{ sep: true },
	{
		id: 'network', label: 'Network', icon: 'network',
		items: [
			{ label: 'Interfaces', path: 'admin/network/network' },
			{ label: 'Wireless', path: 'admin/network/wireless' },
			{ label: 'DHCP', path: 'admin/network/dhcp' },
			{ label: 'DNS', path: 'admin/network/dns' },
			{ label: 'Firewall', path: 'admin/network/firewall' },
			{ label: 'Static Routes', path: 'admin/network/routes' },
			{ label: 'SQM QoS', path: 'admin/network/sqm' },
			{ label: 'Usteer', path: 'admin/network/usteer' },
			{ label: 'Diagnostics', path: 'admin/network/diagnostics' }
		]
	},
	{
		id: 'services', label: 'Services', icon: 'services',
		items: [
			{ label: 'AdGuard Home', path: 'admin/services/adguardhome' },
			{ label: 'AdGuard UI ↗', agUi: true, requires: 'admin/services/adguardhome' },
			{ label: 'Tailscale', path: 'admin/services/tailscale' },
			{ label: 'Guest Wi-Fi', path: 'admin/services/guestwifi' },
			{ label: 'Health', path: 'admin/services/health' },
			{ label: 'Speed Test', path: 'admin/services/speedtest' },
			{ label: 'Device Usage', path: 'admin/services/devlog' },
			{ label: 'HTTPS DNS Proxy', path: 'admin/services/https-dns-proxy' },
			{ label: 'UPnP IGD & PCP', path: 'admin/services/upnp' },
			{ label: 'irqbalance', path: 'admin/services/irqbalance' }
		]
	},
	{
		id: 'system', label: 'System', icon: 'system',
		items: [
			{ label: 'System', path: 'admin/system/system' },
			{ label: 'Administration', path: 'admin/system/admin' },
			{ label: 'Package Manager', path: 'admin/system/package-manager' },
			{ label: 'Startup', path: 'admin/system/startup' },
			{ label: 'Scheduled Tasks', path: 'admin/system/crontab' },
			{ label: 'LEDs', path: 'admin/system/leds' },
			{ label: 'Attended Sysupgrade', path: 'admin/system/attendedsysupgrade' },
			{ label: 'Backup / Flash', path: 'admin/system/flash' },
			{ label: 'Reboot', path: 'admin/system/reboot' }
		]
	},
		{
		id: 'status', label: 'Status', icon: 'status',
		items: [
			{ label: 'Routing', path: 'admin/status/routesj' },
			{ label: 'Firewall', path: 'admin/status/nftables' },
			{ label: 'System Log', path: 'admin/status/logs' },
			{ label: 'Processes', path: 'admin/status/processes' },
			{ label: 'Channel Analysis', path: 'admin/status/channel_analysis' },
			{ label: 'Realtime Graphs', path: 'admin/status/realtime' }
		]
	},
	{ sep: true },
	{ id: 'appearance', label: 'Theme & Dock Settings', icon: 'appearance', action: 'settings' }
];

function nodeExists(tree, path) {
	if (!tree) return true;
	const parts = path.split('/');
	let cur = tree;
	for (let i = 0; i < parts.length; i++) {
		cur = (cur && L.isObject(cur.children)) ? cur.children[parts[i]] : null;
		if (!cur || cur.satisfied === false) return false;
	}
	return true;
}

function getLook() {
	try { return JSON.parse(localStorage.getItem(LOOK)) || {}; }
	catch (e) { return {}; }
}

function saveShape(shape) {
	try {
		const look = getLook();
		look.dockShape = shape;
		localStorage.setItem(LOOK, JSON.stringify(look));
	} catch (e) {}
}

return baseclass.extend({
	mount(tree, menu) {
		if (document.documentElement.hasAttribute('data-o-embed') || this.wrap)
			return;

		this.menu = menu;
		this.tree = tree;
		this.cells = [];
		this.pointerX = null;
		this.raf = null;
		this.openGroup = null;
		this.activeWin = null;
		this.winHistory = [];
		this.agPort = 3000;
		callAgStatus().then(L.bind(function(st) {
			if (st && st.port) {
				this.agPort = st.port;
				if (this.activeWin && this.activeWin.path === 'admin/services/adguardhome') {
					const a = this.winSub && this.winSub.querySelector('a.o-aw-cta');
					if (a) {
						a.href = 'http://' + location.hostname + ':' + st.port + '/';
						a.textContent = 'Open AdGuard Web UI (:' + st.port + ') ↗';
					}
				}
			}
		}, this)).catch(function() {});

		const look = getLook();
		const shape = look.dockShape || 'square';
		const radius = (look.dockRadius != null) ? +look.dockRadius : (shape === 'rounded' ? 10 : (shape === 'pill' ? 24 : 0));

		this.bar = E('div', { 'id': 'o-fd-bar' });
		this.tip = E('div', { 'id': 'o-fd-tip', 'hidden': '' });
		this.stack = E('div', { 'id': 'o-fd-stack', 'hidden': '' });
		this.ctx = E('div', { 'id': 'o-fd-ctx', 'hidden': '' });
		this.wrap = E('nav', {
			'id': 'o-fd-wrap',
			'aria-label': 'Dock',
			'data-dock-shape': shape,
			'hidden': (look.dock === false) ? '' : null
		}, [ this.tip, this.stack, this.ctx, this.bar ]);
		this.setShape(shape, radius);

		const here = L.env.dispatchpath.join('/');
		const isDesktop = document.documentElement.hasAttribute('data-o-desktop');

		DOCK_SPEC.forEach(L.bind(function(spec) {
			if (spec.sep) {
				this.bar.appendChild(E('div', { 'class': 'o-fd-sep', 'aria-hidden': 'true' }));
				return;
			}

			let items = spec.items ? spec.items.filter(function(it) {
				if (it.agUi) return nodeExists(tree, it.requires);
				return it.external || nodeExists(tree, it.path);
			}) : null;

			if (spec.path && !nodeExists(tree, spec.path))
				return;
			if (items && !items.length)
				return;

			const isCurrent = !isDesktop && (spec.path ? (here === spec.path) : (items ? items.some(function(it) { return it.path === here; }) : false));
			const btn = E('button', {
				'type': 'button',
				'class': 'o-fd-btn' + (isCurrent ? ' is-current' : ''),
				'data-id': spec.id,
				'aria-label': _(spec.label),
				'click': L.bind(this.onDockClick, this, spec, items)
			}, [
				E('span', { 'class': 'o-fd-ico' }, [ svgIcon(spec.icon) ]),
				E('span', { 'class': 'o-fd-dot' })
			]);

			const cell = { el: btn, spec: spec, scale: 1, target: 1, lift: 0, targetLift: 0 };
			this.cells.push(cell);
			this.bar.appendChild(btn);

			btn.addEventListener('mouseenter', L.bind(function() {
				this.showTip(btn, _(spec.label));
			}, this));
		}, this));

		this.bar.addEventListener('mousemove', L.bind(this.onMove, this));
		this.bar.addEventListener('mouseleave', L.bind(function() {
			this.pointerX = null;
			this.tip.hidden = true;
			this.kick();
		}, this));
		this.bar.addEventListener('contextmenu', L.bind(this.onContext, this));

		document.body.appendChild(this.wrap);
		this.buildModal();
		this.bindGlobal();
	},

	setShape(shape, radius) {
		if (!this.wrap) return;
		this.wrap.setAttribute('data-dock-shape', shape);
		const r = (radius != null) ? +radius : (shape === 'square' ? 0 : (shape === 'pill' ? 999 : 10));
		const br = shape === 'pill' ? 12 : Math.min(r, 12);
		this.wrap.style.setProperty('--o-dock-r', (shape === 'pill' ? 999 : r) + 'px');
		this.wrap.style.setProperty('--o-dock-btn-r', br + 'px');
		saveShape(shape);
	},

	getShape() {
		return (this.wrap && this.wrap.getAttribute('data-dock-shape')) || getLook().dockShape || 'square';
	},

	showTip(btn, text) {
		const barRect = this.bar.getBoundingClientRect();
		const btnRect = btn.getBoundingClientRect();
		this.tip.textContent = text;
		this.tip.style.left = (btnRect.left - barRect.left + btnRect.width / 2) + 'px';
		this.tip.hidden = false;
	},

	onMove(ev) {
		this.pointerX = ev.clientX;
		this.kick();
	},

	kick() {
		if (!this.raf)
			this.raf = requestAnimationFrame(L.bind(this.step, this));
	},

	step() {
		this.raf = null;
		const sigma = 68;
		const zoom = 0.52;
		const raise = 13;
		let moving = false;

		for (let i = 0; i < this.cells.length; i++) {
			const c = this.cells[i];
			if (this.pointerX != null) {
				const r = c.el.getBoundingClientRect();
				const cx = r.left + r.width / 2;
				const d = this.pointerX - cx;
				const g = Math.exp(-(d * d) / (2 * sigma * sigma));
				c.target = 1 + zoom * g;
				c.targetLift = raise * g;
			}
			else {
				c.target = 1;
				c.targetLift = 0;
			}

			c.scale += (c.target - c.scale) * 0.28;
			c.lift += (c.targetLift - c.lift) * 0.28;

			if (Math.abs(c.target - c.scale) > 0.002 || Math.abs(c.targetLift - c.lift) > 0.05)
				moving = true;
			else {
				c.scale = c.target;
				c.lift = c.targetLift;
			}

			c.el.style.setProperty('--o-s', c.scale.toFixed(4));
			c.el.style.setProperty('--o-y', (-c.lift).toFixed(2) + 'px');
		}

		if (moving)
			this.kick();
	},

	onDockClick(spec, items, ev) {
		ev.stopPropagation();
		this.ctx.hidden = true;

		if (spec.action === 'settings') {
			this.closeStack();
			if (this.menu && this.menu.openPanel)
				this.menu.openPanel('settings');
			return;
		}

		if (items) {
			if (this.openGroup === spec.id && !this.stack.hidden)
				this.closeStack();
			else
				this.showStack(spec, items, ev.currentTarget);
			return;
		}

		this.closeStack();
		if (this.activeWin && !this.backdrop.hidden && this.activeWin.dockId === spec.id) {
			this.closeWindow();
			return;
		}
		this.openWindow({ label: _(spec.label), path: spec.path, dockId: spec.id });
	},

	showStack(spec, items, btn) {
		this.openGroup = spec.id;
		const barRect = this.bar.getBoundingClientRect();
		const btnRect = btn.getBoundingClientRect();

		const list = items.map(L.bind(function(it) {
			return E('button', {
				'type': 'button',
				'class': 'o-fd-stack-item',
				'click': L.bind(function(ev) {
					ev.stopPropagation();
					this.closeStack();
					if (it.agUi)
						window.open('http://' + location.hostname + ':' + (this.agPort || 3000) + '/', '_blank', 'noopener');
					else if (it.external)
						window.open(it.external, '_blank', 'noopener');
					else
						this.openWindow({ label: _(it.label), path: it.path, dockId: spec.id, group: items, groupLabel: _(spec.label) });
				}, this)
			}, [ _(it.label) ]);
		}, this));

		L.dom.content(this.stack, [
			E('div', { 'class': 'o-fd-stack-title' }, [ _(spec.label) ]),
			E('div', { 'class': 'o-fd-stack-list' }, list)
		]);

		this.stack.style.left = (btnRect.left - barRect.left + btnRect.width / 2) + 'px';
		this.stack.hidden = false;
	},

	closeStack() {
		this.openGroup = null;
		if (this.stack)
			this.stack.hidden = true;
	},

	onContext(ev) {
		ev.preventDefault();
		ev.stopPropagation();
		this.closeStack();

		const cur = this.getShape();
		const barRect = this.bar.getBoundingClientRect();
		const x = Math.max(40, Math.min(barRect.width - 40, ev.clientX - barRect.left));

		L.dom.content(this.ctx, [
			E('button', {
				'type': 'button',
				'class': cur === 'square' ? 'is-on' : '',
				'click': L.bind(function() { this.setShape('square', 0); this.ctx.hidden = true; }, this)
			}, [ (cur === 'square' ? '✓ ' : '') + 'Square Dock' ]),
			E('button', {
				'type': 'button',
				'class': cur === 'rounded' ? 'is-on' : '',
				'click': L.bind(function() { this.setShape('rounded', 10); this.ctx.hidden = true; }, this)
			}, [ (cur === 'rounded' ? '✓ ' : '') + 'Rounded Dock' ]),
			E('button', {
				'type': 'button',
				'class': cur === 'pill' ? 'is-on' : '',
				'click': L.bind(function() { this.setShape('pill', 24); this.ctx.hidden = true; }, this)
			}, [ (cur === 'pill' ? '✓ ' : '') + 'Pill Dock' ])
		]);

		this.ctx.style.left = x + 'px';
		this.ctx.hidden = false;
	},

	buildModal() {
		this.winBack = E('button', {
			'type': 'button',
			'class': 'o-aw-btn o-aw-back',
			'title': _('Back'),
			'aria-label': _('Back'),
			'hidden': '',
			'click': L.bind(this.goBack, this)
		}, [ '←' ]);
		this.winTitle = E('span', { 'class': 'o-aw-title' }, [ '' ]);
		this.winTabs = E('div', { 'class': 'o-aw-tabs' });
		this.winExt = E('a', { 'class': 'o-aw-btn', 'title': 'Open Full Page', 'aria-label': 'Open Full Page' }, [ '↗' ]);
		this.winClose = E('button', {
			'type': 'button',
			'class': 'o-aw-btn o-aw-x',
			'title': 'Minimize to Dock (Esc)',
			'aria-label': 'Close',
			'click': L.bind(this.closeWindow, this)
		}, [ '✕' ]);

		this.winSub = E('div', { 'id': 'o-aw-sub', 'hidden': '' });
		this.winFrame = E('iframe', { 'id': 'o-aw-frame', 'title': 'App Window' });
		this.winBox = E('div', { 'id': 'o-app-win', 'role': 'dialog', 'aria-modal': 'true' }, [
			E('div', { 'id': 'o-aw-head' }, [
				E('div', { 'class': 'o-aw-left' }, [ this.winBack, E('span', { 'class': 'o-aw-prompt' }, [ '>' ]), this.winTitle ]),
				this.winTabs,
				E('div', { 'class': 'o-aw-actions' }, [ this.winExt, this.winClose ])
			]),
			this.winSub,
			this.winFrame
		]);

		this.backdrop = E('div', {
			'id': 'o-app-backdrop',
			'hidden': ''
		}, [ this.winBox ]);

		document.body.appendChild(this.backdrop);
	},

	openWindow(opts) {
		if (opts.pushHistory && this.activeWin && !this.backdrop.hidden && this.activeWin.path !== opts.path)
			this.winHistory.push(this.activeWin);
		else if (!opts.isBack)
			this.winHistory = [];

		this.activeWin = opts;
		if (this.winBack)
			this.winBack.hidden = (this.winHistory.length === 0);
		this.winTitle.textContent = opts.label;
		this.winExt.href = L.url(opts.path) + (opts.path === 'admin/status/overview' ? '?full=1' : '');

		if (opts.group && opts.group.length > 1) {
			const tabs = opts.group.filter(function(it) { return !it.external && !it.agUi; }).map(L.bind(function(it) {
				return E('button', {
					'type': 'button',
					'class': (it.path === opts.path) ? 'is-on' : '',
					'click': L.bind(function() {
						this.openWindow(Object.assign({}, opts, { label: _(it.label), path: it.path }));
					}, this)
				}, [ _(it.label) ]);
			}, this));
			L.dom.content(this.winTabs, tabs);
			this.winTabs.hidden = false;
		}
		else {
			L.dom.content(this.winTabs, []);
			this.winTabs.hidden = true;
		}

		if (opts.path === 'admin/services/adguardhome') {
			const port = this.agPort || 3000;
			const url = 'http://' + location.hostname + ':' + port + '/';
			L.dom.content(this.winSub, [
				E('span', { 'class': 'o-aw-subtxt' }, [ 'AdGuard Home DNS Filter & Query Log' ]),
				E('a', {
					'class': 'o-aw-cta',
					'href': url,
					'target': '_blank',
					'rel': 'noopener'
				}, [ 'Open AdGuard Web UI (:' + port + ') ↗' ])
			]);
			this.winSub.hidden = false;
		}
		else {
			L.dom.content(this.winSub, []);
			this.winSub.hidden = true;
		}

		const targetUrl = L.url(opts.path) + '?o_app=1';
		if (this.winFrame.getAttribute('src') !== targetUrl)
			this.winFrame.setAttribute('src', targetUrl);

		this.cells.forEach(function(c) {
			c.el.classList.toggle('is-open', c.spec.id === opts.dockId);
		});

		this.backdrop.classList.remove('is-closing');
		this.backdrop.hidden = false;
	},

	goBack() {
		if (!this.winHistory.length)
			return;
		const prev = this.winHistory.pop();
		this.openWindow(Object.assign({}, prev, { isBack: true }));
	},

	closeWindow() {
		if (!this.backdrop || this.backdrop.hidden)
			return;

		this.backdrop.classList.add('is-closing');
		this.cells.forEach(function(c) { c.el.classList.remove('is-open'); });
		this.activeWin = null;
		this.winHistory = [];
		if (this.winBack)
			this.winBack.hidden = true;

		window.setTimeout(L.bind(function() {
			this.backdrop.hidden = true;
			this.backdrop.classList.remove('is-closing');
		}, this), 170);
	},

	bindGlobal() {
		document.addEventListener('click', L.bind(function() {
			this.closeStack();
			this.ctx.hidden = true;
		}, this));

		window.addEventListener('message', L.bind(function(ev) {
			if (ev.origin !== location.origin || !ev.data) return;
			if (ev.data.type === 'o-dock-close')
				this.closeWindow();
			else if (ev.data.type === 'o-dock-open' && ev.data.path) {
				const dockId = (ev.data.dockId !== undefined) ? ev.data.dockId : (this.activeWin ? this.activeWin.dockId : null);
				this.openWindow({
					label: ev.data.label || ev.data.path,
					path: ev.data.path,
					dockId: dockId,
					pushHistory: ev.data.pushHistory !== false
				});
			}
		}, this));

		document.addEventListener('keydown', L.bind(function(ev) {
			if (ev.key !== 'Escape') return;
			if (!this.stack.hidden || !this.ctx.hidden) {
				this.closeStack();
				this.ctx.hidden = true;
				return;
			}
			if (this.backdrop && !this.backdrop.hidden) {
				if (this.menu && this.menu.typing(ev.target)) return;
				if (document.body.classList.contains('modal-overlay-active')) return;
				this.closeWindow();
			}
		}, this));
	}
});
