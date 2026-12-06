'use strict';
'require baseclass';
'require rpc';
'require poll';

const callStatus = rpc.declare({ object: 'omarchy-tailscale', method: 'status' });
const callToggle = rpc.declare({ object: 'omarchy-tailscale', method: 'toggle', params: [ 'enable' ] });
const callExit = rpc.declare({ object: 'omarchy-tailscale', method: 'exitnode', params: [ 'advertise' ] });

function tsSvg() {
	const ns = 'http://www.w3.org/2000/svg';
	const s = document.createElementNS(ns, 'svg');
	s.setAttribute('viewBox', '0 0 24 24');
	s.setAttribute('width', '14');
	s.setAttribute('height', '14');
	s.setAttribute('aria-hidden', 'true');
	const pts = [
		[5,5,.35],[12,5,.35],[19,5,.35],
		[5,12,1],[12,12,1],[19,12,1],
		[5,19,.35],[12,19,1],[19,19,.35]
	];
	pts.forEach(function(p) {
		const c = document.createElementNS(ns, 'circle');
		c.setAttribute('cx', p[0]);
		c.setAttribute('cy', p[1]);
		c.setAttribute('r', '2.1');
		c.setAttribute('fill', 'currentColor');
		if (p[2] < 1) c.setAttribute('opacity', String(p[2]));
		s.appendChild(c);
	});
	return s;
}

return baseclass.extend({
	mount(tray) {
		if (!tray || this.btn)
			return;

		this.dot = E('span', { 'class': 'o-ts-dot' });
		this.btn = E('button', {
			'type': 'button',
			'id': 'o-ts-btn',
			'class': 'o-ts-btn',
			'title': 'Tailscale',
			'aria-label': 'Tailscale',
			'aria-expanded': 'false',
			'click': L.bind(this.togglePop, this)
		}, [ tsSvg(), this.dot ]);

		this.pop = E('div', { 'id': 'o-ts-pop', 'hidden': '' });
		tray.insertBefore(this.btn, tray.querySelector('.o-theme-btn'));
		document.body.appendChild(this.pop);

		document.addEventListener('click', L.bind(function(ev) {
			if (this.open && !this.pop.contains(ev.target) && !this.btn.contains(ev.target))
				this.close();
		}, this));

		document.addEventListener('keydown', L.bind(function(ev) {
			if (ev.key === 'Escape' && this.open)
				this.close();
		}, this));

		this.refresh();
		poll.add(L.bind(this.refresh, this), 15);
	},

	refresh() {
		return callStatus().then(L.bind(function(st) {
			if (!st) return;
			this.state = st;
			if (this.btn)
				this.btn.hidden = (st.installed === false);
			this.updateDot();
			if (this.open)
				this.renderPop();
		}, this)).catch(L.bind(function() {
			if (this.btn)
				this.btn.hidden = true;
		}, this));
	},

	updateDot() {
		const st = this.state || {};
		let cls = 'o-ts-dot';
		if (st.state === 'Running')
			cls += ' is-on';
		else if (st.state === 'NeedsLogin')
			cls += ' is-auth';
		this.dot.className = cls;
	},

	togglePop(ev) {
		ev.stopPropagation();
		if (this.open)
			this.close();
		else {
			this.open = true;
			this.btn.setAttribute('aria-expanded', 'true');
			this.pop.removeAttribute('hidden');
			this.renderPop();
			this.refresh();
		}
	},

	close() {
		this.open = false;
		this.btn.setAttribute('aria-expanded', 'false');
		this.pop.setAttribute('hidden', '');
	},

	onPower() {
		const on = !(this.state && this.state.state === 'Running');
		this.busy = true;
		this.renderPop();
		callToggle(on).then(L.bind(function() {
			this.busy = false;
			return this.refresh();
		}, this)).catch(L.bind(function() {
			this.busy = false;
			this.renderPop();
		}, this));
	},

	onExit() {
		const adv = !(this.state && this.state.exit_node);
		this.busy = true;
		this.renderPop();
		callExit(adv).then(L.bind(function() {
			this.busy = false;
			return this.refresh();
		}, this)).catch(L.bind(function() {
			this.busy = false;
			this.renderPop();
		}, this));
	},

	renderPop() {
		const st = this.state || {};
		const running = st.state === 'Running';
		const needsAuth = st.state === 'NeedsLogin';
		const label = running ? 'Connected' : (needsAuth ? 'Needs Login' : (st.state || 'Stopped'));
		const badgeCls = running ? 'is-on' : (needsAuth ? 'is-auth' : '');

		const rows = [
			E('div', { 'class': 'o-ts-head' }, [
				E('div', { 'class': 'o-ts-title' }, [
					tsSvg(),
					E('span', {}, [ 'Tailscale' ]),
					E('span', { 'class': 'o-ts-badge ' + badgeCls }, [ label ])
				]),
				E('button', {
					'type': 'button',
					'class': 'o-ts-sw' + (running ? ' is-on' : ''),
					'disabled': this.busy ? '' : null,
					'aria-label': running ? 'Disable Tailscale' : 'Enable Tailscale',
					'click': L.bind(this.onPower, this)
				}, [ E('span', { 'class': 'o-ts-knob' }) ])
			]),
			E('div', { 'class': 'o-ts-rows' }, [
				E('div', { 'class': 'o-ts-row' }, [
					E('span', { 'class': 'o-ts-k' }, [ 'Tailscale IP' ]),
					E('span', { 'class': 'o-ts-v' }, [ st.ip || '—' ])
				]),
				E('div', { 'class': 'o-ts-row' }, [
					E('span', { 'class': 'o-ts-k' }, [ 'Node' ]),
					E('span', { 'class': 'o-ts-v' }, [ st.hostname || '—' ])
				]),
				E('div', { 'class': 'o-ts-row' }, [
					E('span', { 'class': 'o-ts-k' }, [ 'Exit Node' ]),
					E('button', {
						'type': 'button',
						'class': 'o-ts-mini' + (st.exit_node ? ' is-on' : ''),
						'disabled': this.busy ? '' : null,
						'click': L.bind(this.onExit, this)
					}, [ st.exit_node ? 'On' : 'Off' ])
				])
			])
		];

		if (st.auth_url) {
			rows.push(E('a', {
				'class': 'o-ts-auth',
				'href': st.auth_url,
				'target': '_blank',
				'rel': 'noopener'
			}, [ 'Authenticate Node →' ]));
		}

		rows.push(E('div', { 'class': 'o-ts-foot' }, [
			E('a', { 'href': L.url('admin/services/tailscale') }, [ 'Tailscale Settings →' ])
		]));

		L.dom.content(this.pop, rows);
	}
});
