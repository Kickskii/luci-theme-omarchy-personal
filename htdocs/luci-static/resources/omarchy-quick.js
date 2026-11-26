'use strict';
'require baseclass';
'require rpc';
'require ui';

const callGuestStatus = rpc.declare({ object: 'guestwifi', method: 'status' });
const callGuestPower = rpc.declare({ object: 'guestwifi', method: 'power', params: [ 'on' ] });
const callTsStatus = rpc.declare({ object: 'omarchy-tailscale', method: 'status' });
const callTsToggle = rpc.declare({ object: 'omarchy-tailscale', method: 'toggle', params: [ 'enable' ] });
const callAgStatus = rpc.declare({ object: 'omarchy-adguard', method: 'status' });
const callAgToggle = rpc.declare({ object: 'omarchy-adguard', method: 'toggle', params: [ 'enable' ] });
const callWifiStatus = rpc.declare({ object: 'network.wireless', method: 'status' });
const callReboot = rpc.declare({ object: 'system', method: 'reboot', expect: { result: 0 } });

const ICONS = {
	power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.8 0"/>',
	logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
	reboot: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
	wifi: '<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="20" r="1" fill="currentColor"/>',
	shield: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z"/>',
	ts: '<circle cx="5" cy="5" r="1.8" fill="currentColor" stroke="none" opacity=".35"/><circle cx="12" cy="5" r="1.8" fill="currentColor" stroke="none" opacity=".35"/><circle cx="19" cy="5" r="1.8" fill="currentColor" stroke="none" opacity=".35"/><circle cx="5" cy="12" r="1.8" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.8" fill="currentColor" stroke="none"/><circle cx="5" cy="19" r="1.8" fill="currentColor" stroke="none" opacity=".35"/><circle cx="12" cy="19" r="1.8" fill="currentColor" stroke="none"/><circle cx="19" cy="19" r="1.8" fill="currentColor" stroke="none" opacity=".35"/>',
	palette: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>',
	spin: '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>'
};

function svg(name) {
	const ns = 'http://www.w3.org/2000/svg';
	const s = document.createElementNS(ns, 'svg');
	s.setAttribute('viewBox', '0 0 24 24');
	s.setAttribute('width', '15');
	s.setAttribute('height', '15');
	s.setAttribute('fill', 'none');
	s.setAttribute('stroke', 'currentColor');
	s.setAttribute('stroke-width', '2');
	s.setAttribute('stroke-linecap', 'round');
	s.setAttribute('stroke-linejoin', 'round');
	s.setAttribute('aria-hidden', 'true');
	s.innerHTML = ICONS[name] || ICONS.power;
	return s;
}

return baseclass.extend({
	mount(tray, logoutUrl, menu) {
		if (!tray || this.btn)
			return;

		this.menu = menu;
		this.logoutUrl = logoutUrl;
		this.open = false;
		this.confirmReboot = false;
		this.state = { guest: null, ts: null, ag: null, wifiUp: null };

		this.btn = E('button', {
			'type': 'button',
			'id': 'o-sys-btn',
			'class': 'o-sys-btn',
			'title': 'Quick Panel & Power',
			'aria-label': 'Quick Panel & Power',
			'aria-expanded': 'false',
			'click': L.bind(function(ev) {
				ev.stopPropagation();
				this.toggle();
			}, this)
		}, [ svg('wifi'), svg('shield'), svg('power') ]);

		this.pop = E('div', { 'id': 'o-sys-pop', 'role': 'dialog', 'aria-label': 'Quick Panel', 'hidden': '' });
		tray.appendChild(this.btn);
		document.body.appendChild(this.pop);

		document.addEventListener('mousedown', L.bind(function(ev) {
			if (this.open && !this.pop.contains(ev.target) && !this.btn.contains(ev.target))
				this.close();
		}, this));

		document.addEventListener('keydown', L.bind(function(ev) {
			if (ev.key === 'Escape' && this.open)
				this.close();
		}, this));
	},

	toggle() {
		if (this.open)
			this.close();
		else {
			this.open = true;
			this.confirmReboot = false;
			this.btn.setAttribute('aria-expanded', 'true');
			this.pop.hidden = false;
			this.render();
			this.refresh();
		}
	},

	close() {
		this.open = false;
		this.confirmReboot = false;
		this.btn.setAttribute('aria-expanded', 'false');
		this.pop.hidden = true;
	},

	refresh() {
		return Promise.all([
			L.resolveDefault(callGuestStatus(), null),
			L.resolveDefault(callTsStatus(), null),
			L.resolveDefault(callWifiStatus(), null),
			L.resolveDefault(callAgStatus(), null)
		]).then(L.bind(function(res) {
			this.state.guest = res[0];
			this.state.ts = res[1];
			if (res[2]) {
				let up = false;
				Object.keys(res[2]).forEach(function(r) {
					if (res[2][r] && res[2][r].up) up = true;
				});
				this.state.wifiUp = up;
			}
			this.state.ag = res[3];
			if (this.open)
				this.render();
		}, this));
	},

	openApp(label, path) {
		this.close();
		L.require('omarchy-dock').then(function(d) {
			d.openWindow({ label: label, path: path, dockId: path });
		}).catch(function() {
			location.href = L.url(path);
		});
	},

	render() {
		const gOn = this.state.guest ? !!this.state.guest.on : false;
		const tsState = this.state.ts ? this.state.ts.state : '...';
		const tsOn = tsState === 'Running';
		const agOn = this.state.ag ? !!this.state.ag.protection : false;
		const agLabel = !this.state.ag ? '...' : (!this.state.ag.running ? 'Stopped' : (agOn ? 'Filtering On' : 'Paused'));
		const wifiOn = this.state.wifiUp !== false;
		const info = this.menu && this.menu.info;
		const up = info && info.uptime ? this.menu.span(info.uptime) : '';

		const head = E('div', { 'class': 'o-qs-head' }, [
			E('div', { 'class': 'o-qs-id' }, [
				E('b', {}, [ 'root@OpenWrt' ]),
				E('span', {}, [ up ? ('Up ' + up) : 'AX6000' ])
			]),
			E('div', { 'class': 'o-qs-hbtns' }, [
				E('button', {
					'type': 'button',
					'class': 'o-qs-ibtn',
					'title': 'Appearance & Settings',
					'click': L.bind(function() {
						this.close();
						if (this.menu) this.menu.openPanel('settings');
					}, this)
				}, [ svg('palette') ]),
				E('button', {
					'type': 'button',
					'class': 'o-qs-ibtn o-qs-out',
					'title': 'Log Out',
					'click': L.bind(function() { location.href = this.logoutUrl; }, this)
				}, [ svg('logout') ])
			])
		]);

		const tile = L.bind(function(iconName, title, sub, active, busy, onClick) {
			return E('button', {
				'type': 'button',
				'class': 'o-qs-tile' + (active ? ' is-on' : '') + (busy ? ' is-busy' : ''),
				'aria-busy': busy ? 'true' : null,
				'disabled': busy ? '' : null,
				'click': onClick
			}, [
				E('span', { 'class': 'o-qs-tico' + (busy ? ' is-spin' : '') }, [ svg(busy ? 'spin' : iconName) ]),
				E('span', { 'class': 'o-qs-ttxt' }, [
					E('b', {}, [ title ]),
					E('small', {}, [ sub ])
				])
			]);
		}, this);

		const gSub = this.busyGuest ? (this.busyGuest === 'on' ? 'Starting…' : 'Stopping…') : (this.state.guest ? (gOn ? 'Enabled' : 'Off') : '...');
		const tsSub = this.busyTs ? (this.busyTs === 'on' ? 'Starting…' : 'Stopping…') : tsState;
		const agSub = this.busyAg ? (this.busyAg === 'on' ? 'Enabling…' : 'Pausing…') : agLabel;

		const grid = E('div', { 'class': 'o-qs-grid' }, [
			tile('wifi', 'Wi-Fi', wifiOn ? 'Active' : 'Down', wifiOn, false, L.bind(function() {
				this.openApp('Wireless', 'admin/network/wireless');
			}, this)),
			tile('wifi', 'Guest Wi-Fi', gSub, gOn, this.busyGuest, L.bind(function() {
				this.busyGuest = !gOn ? 'on' : 'off';
				this.render();
				callGuestPower(!gOn).then(L.bind(function(st) {
					this.busyGuest = false;
					this.state.guest = st;
					this.render();
				}, this)).catch(L.bind(function() {
					this.busyGuest = false;
					this.render();
				}, this));
			}, this)),
			tile('ts', 'Tailscale', tsSub, tsOn, this.busyTs, L.bind(function() {
				this.busyTs = !tsOn ? 'on' : 'off';
				this.render();
				callTsToggle(!tsOn).then(L.bind(function() {
					this.busyTs = false;
					return this.refresh();
				}, this)).catch(L.bind(function() {
					this.busyTs = false;
					this.render();
				}, this));
			}, this)),
			tile('shield', 'AdGuard Home', agSub, agOn, this.busyAg, L.bind(function() {
				this.busyAg = !agOn ? 'on' : 'off';
				this.render();
				callAgToggle(!agOn).then(L.bind(function(st) {
					this.busyAg = false;
					if (st) this.state.ag = { running: true, protection: !!st.protection };
					this.render();
				}, this)).catch(L.bind(function() {
					this.busyAg = false;
					this.render();
				}, this));
			}, this))
		]);

		const foot = E('div', { 'class': 'o-qs-foot' }, [
			E('button', {
				'type': 'button',
				'class': 'o-qs-act' + (this.confirmReboot ? ' is-warn' : ''),
				'click': L.bind(function() {
					if (!this.confirmReboot) {
						this.confirmReboot = true;
						this.render();
						return;
					}
					this.close();
					callReboot().then(function() {
						ui.showModal(_('Rebooting…'), [ E('p', { 'class': 'spinning' }, [ _('Waiting for device...') ]) ]);
						ui.awaitReconnect();
					}).catch(function(e) {
						ui.addNotification(null, E('p', e.message));
					});
				}, this)
			}, [ svg('reboot'), E('span', {}, [ this.confirmReboot ? 'Confirm Reboot?' : 'Restart Router' ]) ]),
			E('button', {
				'type': 'button',
				'class': 'o-qs-act o-qs-danger',
				'click': L.bind(function() { location.href = this.logoutUrl; }, this)
			}, [ svg('logout'), E('span', {}, [ 'Log Out' ]) ])
		]);

		L.dom.content(this.pop, [ head, grid, foot ]);
	}
});
