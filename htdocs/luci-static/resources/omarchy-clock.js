'use strict';
'require baseclass';

const NOTES_KEY = 'omarchy.clock.notes';
const MONTHS = [ 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December' ];
const DAYS = [ 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday' ];
const WD = [ 'SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT' ];

function isoWeek(y, m, d) {
	const dt = new Date(Date.UTC(y, m, d));
	const day = dt.getUTCDay() || 7;
	dt.setUTCDate(dt.getUTCDate() + 4 - day);
	const ys = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
	return Math.ceil((((dt - ys) / 86400000) + 1) / 7);
}

function p2(n) {
	return String(n).padStart(2, '0');
}

function getNotes() {
	try { return JSON.parse(localStorage.getItem(NOTES_KEY)) || {}; }
	catch (e) { return {}; }
}

function saveNotes(obj) {
	try { localStorage.setItem(NOTES_KEY, JSON.stringify(obj)); }
	catch (e) {}
}

return baseclass.extend({
	mount(clockEl, menu) {
		if (!clockEl || this.pop)
			return;

		this.clockEl = clockEl;
		this.menu = menu;
		this.open = false;
		this.offsetMonths = 0;
		this.selectedKey = null;

		clockEl.setAttribute('role', 'button');
		clockEl.setAttribute('tabindex', '0');
		clockEl.setAttribute('aria-expanded', 'false');
		clockEl.title = 'Open Clock & Calendar';

		clockEl.addEventListener('click', L.bind(function(ev) {
			ev.stopPropagation();
			this.toggle();
		}, this));

		clockEl.addEventListener('keydown', L.bind(function(ev) {
			if (ev.key === 'Enter' || ev.key === ' ') {
				ev.preventDefault();
				this.toggle();
			}
		}, this));

		this.pop = E('div', { 'id': 'o-clock-pop', 'role': 'dialog', 'aria-label': 'Clock & Calendar', 'hidden': '' });
		document.body.appendChild(this.pop);

		document.addEventListener('mousedown', L.bind(function(ev) {
			if (this.open && !this.pop.contains(ev.target) && !this.clockEl.contains(ev.target))
				this.close();
		}, this));

		document.addEventListener('keydown', L.bind(function(ev) {
			if (ev.key === 'Escape' && this.open)
				this.close();
		}, this));

		if (document.documentElement.hasAttribute('data-o-desktop'))
			this.mountHud();
	},

	mountHud() {
		if (this.hudEl) return;
		this.hudHm = E('span', { 'class': 'o-hd-hm' }, [ '--:--' ]);
		this.hudSec = E('span', { 'class': 'o-hd-s' }, [ '--' ]);
		this.hudDate = E('span', {}, [ '----.--.--' ]);
		this.hudUp = E('span', {}, [ 'UP --' ]);
		this.hudBars = {};
		const barDefs = [
			[ 'cpu', 'CPU' ],
			[ 'ram', 'MEM' ],
			[ 'disk', 'DISK' ]
		];
		const bars = barDefs.map(L.bind(function(b) {
			const val = E('span', { 'class': 'o-hd-bval' }, [ '--' ]);
			const fill = E('i', { 'style': 'width:0%' });
			this.hudBars[b[0]] = { val: val, fill: fill };
			return E('div', { 'class': 'o-hd-brow', 'data-k': b[0] }, [
				E('div', { 'class': 'o-hd-btop' }, [ E('span', {}, [ b[1] ]), val ]),
				E('div', { 'class': 'o-hd-track' }, [ fill ])
			]);
		}, this));

		this.hudEl = E('aside', { 'id': 'o-desk-hud', 'aria-label': 'System Clock & Resources' }, [
			E('div', { 'class': 'o-hd-top' }, [
				E('span', { 'class': 'o-hd-tag' }, [ '>_ OPENWRT' ]),
				E('span', { 'class': 'o-hd-tz' }, [ '[ LOCAL TIME ]' ])
			]),
			E('div', {
				'class': 'o-hd-clock',
				'title': 'Click for Calendar',
				'click': L.bind(function(ev) { ev.stopPropagation(); this.toggle(); }, this)
			}, [
				this.hudHm,
				E('div', { 'class': 'o-hd-secbox' }, [
					E('span', { 'class': 'o-hd-seclbl' }, [ 'SEC' ]),
					this.hudSec
				])
			]),
			E('div', { 'class': 'o-hd-meta' }, [ this.hudDate, this.hudUp ]),
			E('div', { 'class': 'o-hd-bars' }, bars)
		]);

		document.body.appendChild(this.hudEl);
		this.tickHud();
		window.setInterval(L.bind(this.tickHud, this), 1000);
	},

	tickHud() {
		if (!this.hudEl) return;
		const n = this.nowRouter();
		this.hudHm.textContent = p2(n.h) + ':' + p2(n.min);
		this.hudSec.textContent = p2(n.s);
		this.hudDate.textContent = n.y + '.' + p2(n.m + 1) + '.' + p2(n.d);
		const dayShort = DAYS[n.w].slice(0, 3).toUpperCase();
		this.hudUp.textContent = dayShort + (n.up ? (' · UP ' + this.menu.span(n.up)) : '');
		this.updateHud();
	},

	updateHud() {
		const info = this.menu && this.menu.info;
		if (!this.hudEl || !info) return;

		if (Array.isArray(info.load)) {
			const l1 = info.load[0] / 65535;
			const cpct = Math.min(100, Math.max(1, Math.round(l1 / 4 * 100)));
			this.hudBars.cpu.fill.style.width = cpct + '%';
			this.hudBars.cpu.val.textContent = cpct + '%';
			this.hudBars.cpu.val.title = 'Load average: ' + info.load.map(function(n) { return (n / 65535).toFixed(2); }).join(' ');
		}
		if (L.isObject(info.memory) && info.memory.total) {
			const m = info.memory;
			const avail = (m.available != null) ? m.available : ((m.free || 0) + (m.buffered || 0));
			const mpct = Math.min(100, Math.round(100 * (m.total - avail) / m.total));
			this.hudBars.ram.fill.style.width = mpct + '%';
			this.hudBars.ram.val.textContent = mpct + '%';
		}
		if (L.isObject(info.root) && info.root.total) {
			const dpct = Math.min(100, Math.round(100 * info.root.used / info.root.total));
			this.hudBars.disk.fill.style.width = dpct + '%';
			this.hudBars.disk.val.textContent = dpct + '%';
		}
	},

	nowRouter() {
		const info = this.menu && this.menu.info;
		if (info && info.localtime) {
			const age = Math.max(0, Math.floor((Date.now() - this.menu.stamp) / 1000));
			const d = new Date((info.localtime + age) * 1000);
			return {
				y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(),
				w: d.getUTCDay(), h: d.getUTCHours(), min: d.getUTCMinutes(), s: d.getUTCSeconds(),
				up: (info.uptime || 0) + age
			};
		}
		const d = new Date();
		return {
			y: d.getFullYear(), m: d.getMonth(), d: d.getDate(),
			w: d.getDay(), h: d.getHours(), min: d.getMinutes(), s: d.getSeconds(),
			up: 0
		};
	},

	toggle() {
		if (this.open)
			this.close();
		else {
			this.open = true;
			this.offsetMonths = 0;
			const n = this.nowRouter();
			this.selectedKey = n.y + '-' + p2(n.m + 1) + '-' + p2(n.d);
			this.clockEl.setAttribute('aria-expanded', 'true');
			this.pop.hidden = false;
			this.render();
			this.timer = window.setInterval(L.bind(this.tickClock, this), 1000);
		}
	},

	close() {
		this.open = false;
		this.clockEl.setAttribute('aria-expanded', 'false');
		this.pop.hidden = true;
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	},

	tickClock() {
		if (!this.open || !this.timeEl) return;
		const n = this.nowRouter();
		this.timeEl.textContent = p2(n.h) + ':' + p2(n.min) + ':' + p2(n.s);
	},

	render() {
		const n = this.nowRouter();
		const todayKey = n.y + '-' + p2(n.m + 1) + '-' + p2(n.d);

		/* Year progress */
		const start = Date.UTC(n.y, 0, 1);
		const end = Date.UTC(n.y + 1, 0, 1);
		const cur = Date.UTC(n.y, n.m, n.d, n.h, n.min);
		const ypct = Math.min(100, Math.max(0, Math.round(100 * (cur - start) / (end - start))));

		this.timeEl = E('div', { 'class': 'o-ck-time' }, [ p2(n.h) + ':' + p2(n.min) + ':' + p2(n.s) ]);
		const head = E('div', { 'class': 'o-ck-head' }, [
			E('div', { 'class': 'o-ck-date-row' }, [
				E('div', { 'class': 'o-ck-bigdate' }, [ MONTHS[n.m] + ' ' + n.d ]),
				this.timeEl
			]),
			E('div', { 'class': 'o-ck-sub' }, [ DAYS[n.w] + ', ' + MONTHS[n.m] + ' ' + n.d ]),
			E('div', { 'class': 'o-ck-yprog' }, [
				E('span', {}, [ String(n.y) ]),
				E('div', { 'class': 'o-ck-bar' }, [ E('i', { 'style': 'width:' + ypct + '%' }) ]),
				E('span', {}, [ ypct + '%' ])
			])
		]);

		/* Calendar view month */
		const viewDate = new Date(Date.UTC(n.y, n.m + this.offsetMonths, 1));
		const vy = viewDate.getUTCFullYear();
		const vm = viewDate.getUTCMonth();
		const firstDow = viewDate.getUTCDay();
		const gridStart = new Date(Date.UTC(vy, vm, 1 - firstDow));
		const notes = getNotes();

		const calRows = [];
		calRows.push(E('div', { 'class': 'o-ck-wdays' }, [
			E('span', { 'class': 'o-ck-wk' }, [ 'W' ])
		].concat(WD.map(function(w) { return E('span', {}, [ w ]); }))));

		for (let r = 0; r < 6; r++) {
			const cells = [];
			const rowStart = new Date(gridStart.getTime() + r * 7 * 86400000);
			cells.push(E('span', { 'class': 'o-ck-wk' }, [
				String(isoWeek(rowStart.getUTCFullYear(), rowStart.getUTCMonth(), rowStart.getUTCDate()))
			]));

			for (let c = 0; c < 7; c++) {
				const dt = new Date(gridStart.getTime() + (r * 7 + c) * 86400000);
				const cy = dt.getUTCFullYear(), cm = dt.getUTCMonth(), cd = dt.getUTCDate();
				const key = cy + '-' + p2(cm + 1) + '-' + p2(cd);
				const inMonth = (cm === vm);
				const isToday = (key === todayKey);
				const isSel = (key === this.selectedKey);
				const hasNote = Array.isArray(notes[key]) && notes[key].length > 0;

				cells.push(E('button', {
					'type': 'button',
					'class': 'o-ck-day' + (inMonth ? '' : ' is-out') + (isToday ? ' is-today' : '') + (isSel ? ' is-sel' : ''),
					'click': L.bind(function(k) {
						this.selectedKey = k;
						this.render();
					}, this, key)
				}, [
					E('span', {}, [ String(cd) ]),
					hasNote ? E('i', { 'class': 'o-ck-ndot' }) : ''
				]));
			}
			calRows.push(E('div', { 'class': 'o-ck-week' }, cells));
		}

		const nav = E('div', { 'class': 'o-ck-nav' }, [
			E('button', {
				'type': 'button',
				'class': 'o-ck-nbtn',
				'aria-label': 'Previous month',
				'click': L.bind(function() { this.offsetMonths--; this.render(); }, this)
			}, [ '<' ]),
			E('button', {
				'type': 'button',
				'class': 'o-ck-mtitle',
				'title': 'Jump to today',
				'click': L.bind(function() { this.offsetMonths = 0; this.selectedKey = todayKey; this.render(); }, this)
			}, [ (MONTHS[vm] + ' ' + vy).toUpperCase() ]),
			E('button', {
				'type': 'button',
				'class': 'o-ck-nbtn',
				'aria-label': 'Next month',
				'click': L.bind(function() { this.offsetMonths++; this.render(); }, this)
			}, [ '>' ])
		]);

		/* Selected day notes + router status strip */
		const selParts = (this.selectedKey || todayKey).split('-');
		const selDate = new Date(Date.UTC(+selParts[0], +selParts[1] - 1, +selParts[2]));
		const selTitle = DAYS[selDate.getUTCDay()].toUpperCase() + ', ' + MONTHS[selDate.getUTCMonth()].toUpperCase() + ' ' + selDate.getUTCDate();
		const dayNotes = notes[this.selectedKey] || [];

		const noteInput = E('input', {
			'type': 'text',
			'class': 'o-ck-in',
			'placeholder': 'Add reminder for this day…',
			'keydown': L.bind(function(ev) {
				if (ev.key === 'Enter' && noteInput.value.trim()) {
					const all = getNotes();
					all[this.selectedKey] = (all[this.selectedKey] || []).concat(noteInput.value.trim());
					saveNotes(all);
					this.render();
				}
			}, this)
		});

		const addBtn = E('button', {
			'type': 'button',
			'class': 'o-ck-add',
			'click': L.bind(function() {
				if (!noteInput.value.trim()) return;
				const all = getNotes();
				all[this.selectedKey] = (all[this.selectedKey] || []).concat(noteInput.value.trim());
				saveNotes(all);
				this.render();
			}, this)
		}, [ '+' ]);

		const cards = [];
		if (this.selectedKey === todayKey && n.up > 0) {
			cards.push(E('div', { 'class': 'o-ck-card is-sys' }, [
				E('div', { 'class': 'o-ck-cm' }, [ 'System · Uptime' ]),
				E('div', { 'class': 'o-ck-ct' }, [ 'Router online for ' + this.menu.span(n.up) ])
			]));
		}
		dayNotes.forEach(L.bind(function(txt, idx) {
			cards.push(E('div', { 'class': 'o-ck-card' }, [
				E('div', { 'class': 'o-ck-crow' }, [
					E('div', {}, [
						E('div', { 'class': 'o-ck-cm' }, [ 'Reminder' ]),
						E('div', { 'class': 'o-ck-ct' }, [ txt ])
					]),
					E('button', {
						'type': 'button',
						'class': 'o-ck-del',
						'aria-label': 'Delete reminder',
						'click': L.bind(function() {
							const all = getNotes();
							(all[this.selectedKey] || []).splice(idx, 1);
							if (!all[this.selectedKey].length) delete all[this.selectedKey];
							saveNotes(all);
							this.render();
						}, this)
					}, [ '✕' ])
				])
			]));
		}, this));

		const agenda = E('div', { 'class': 'o-ck-agenda' }, [
			E('div', { 'class': 'o-ck-aghead' }, [
				E('span', {}, [ selTitle ]),
				(this.selectedKey === todayKey) ? E('span', { 'class': 'o-ck-today-badge' }, [ 'TODAY' ]) : ''
			]),
			E('div', { 'class': 'o-ck-addrow' }, [ noteInput, addBtn ]),
			E('div', { 'class': 'o-ck-cards' }, cards)
		]);

		L.dom.content(this.pop, [ head, E('div', { 'class': 'o-ck-cal' }, calRows), nav, agenda ]);
	}
});
