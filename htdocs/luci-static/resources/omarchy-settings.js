'use strict';
'require baseclass';

/*
 * The panel of luci-theme-omarchy that grows out of the bar: the list of themes,
 * and the settings for the wallpaper and for what is on the home screen. All of it stays in this browser: a wallpaper is far larger than
 * what a router has to spare.
 *
 * Licensed to the public under the Apache License 2.0.
 */

const LOOK = 'omarchy.look';
const WALL = 'omarchy.wall';
const OMARCHY = '/luci-static/omarchy/wallpapers/';
const root = document.documentElement;

/* Tried in turn until the picture fits into local storage. The header reads it
   from there before the first paint, so pages do not flash the plain backdrop. */
const SIZES = [ [ 1920, .8 ], [ 1600, .7 ], [ 1280, .6 ], [ 960, .5 ] ];
const LIMIT = 1500000;
const BLUR = 8;

/* Local wallpapers on the router respond almost instantly. */
const LINGER = 50;

/* Omarchy's wallpapers fetched in this page, by address: trying themes on goes
   back and forth over the same few. */
const fetched = {};

return baseclass.extend({
	__init__() {
		this.look = {};

		try {
			this.look = JSON.parse(localStorage.getItem(LOOK)) || {};
		}
		catch (e) {}
	},

	save() {
		try {
			localStorage.setItem(LOOK, JSON.stringify(this.look));
		}
		catch (e) {}
	},

	blurValue() {
		return (this.look.blur != null) ? +this.look.blur : BLUR;
	},

	fireLock() {
		try {
			window.dispatchEvent(new CustomEvent('o-lock-change'));
			if (typeof window.__oLockRefresh === 'function')
				window.__oLockRefresh();
		}
		catch (e) {}
	},

	/* A picture behind the windows, or without one the backdrop of the theme. */
	show(data, kind) {
		if (data) {
			root.style.setProperty('--o-wall', 'url("' + data + '")');
			root.style.setProperty('--o-wall-blur', this.blurValue() + 'px');
			root.setAttribute('data-o-wall', kind);
		}
		else {
			root.style.removeProperty('--o-wall');
			root.style.removeProperty('--o-wall-blur');
			root.removeAttribute('data-o-wall');
		}
		this.fireLock();
	},

	say(text) {
		if (this.status)
			this.status.textContent = text;
	},

	/* Shrinks a picture until it fits, keeps it and puts it up. */
	store(blob, kind, id) {
		return createImageBitmap(blob).then(L.bind(function(img) {
			let data = null;

			for (let i = 0; i < SIZES.length && !data; i++) {
				const scale = Math.min(1, SIZES[i][0] / img.width);
				const canvas = document.createElement('canvas');

				canvas.width = Math.round(img.width * scale);
				canvas.height = Math.round(img.height * scale);
				canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);

				const encoded = canvas.toDataURL('image/jpeg', SIZES[i][1]);

				if (encoded.length <= LIMIT)
					data = encoded;
			}

			if (!data)
				throw new Error('too large');

			localStorage.setItem(WALL, JSON.stringify({ kind: kind, id: id, data: data }));

			this.look.wall = kind;
			this.save();

			/* a theme tried on in the meantime keeps its own picture up */
			if (!this.trying)
				this.show(data, kind);

			this.mark();
			this.say('');
		}, this));
	},

	stored() {
		try {
			return JSON.parse(localStorage.getItem(WALL));
		}
		catch (e) {
			return null;
		}
	},

	pick(ev) {
		const file = ev.target.files[0];

		ev.target.value = '';

		if (!file)
			return;

		this.say(_('Loading…'));

		this.store(file, 'image', null).catch(L.bind(function() {
			this.say(_('This picture cannot be used, or it does not fit into the browser storage.'));
		}, this));
	},

	/* Local Omarchy wallpapers hosted on the router under /luci-static/omarchy/wallpapers/. */
	fetchOmarchy(id, index) {
		return L.require('omarchy-palettes').then(L.bind(function(data) {
			const entry = data.list.filter(function(p) { return p.id == id })[0];
			const walls = entry ? entry.walls : [];

			if (!walls.length)
				throw new Error('no wallpaper');

			const pick = Math.min((index != null) ? index : (this.look.pick || 0), walls.length - 1);
			const url = OMARCHY + encodeURIComponent(id) + '/' + encodeURIComponent(walls[pick]);

			if (!fetched[url])
				fetched[url] = new Promise(function(resolve, reject) {
					const img = new Image();
					img.onload = function() { resolve({ src: url }); };
					img.onerror = function() { reject(new Error('load failed')); };
					img.src = url;
				});

			return fetched[url].then(function(got) {
				return { pick: pick, src: got.src };
			});
		}, this));
	},

	/* Puts up and keeps a local Omarchy wallpaper. */
	loadOmarchy(id, index) {
		this.trying = null;
		clearTimeout(this.wait);

		return this.fetchOmarchy(id, index).then(L.bind(function(got) {
			this.look.pick = got.pick;
			this.look.wall = 'omarchy';
			this.save();
			try {
				localStorage.setItem(WALL, JSON.stringify({ kind: 'omarchy', id: id, data: got.src }));
			} catch (e) {}
			this.show(got.src, 'omarchy');
			this.mark();
			this.say('');
		}, this)).catch(L.bind(function() {
			this.mark();
			this.say(_('Wallpaper not found on router.'));
		}, this));
	},

	/* Trying a theme on brings its wallpaper along while Omarchy's wallpapers
	   are in use. The colours of the theme stand in until the picture is there. */
	tryOn(id) {
		if (this.look.wall != 'omarchy')
			return;

		const token = this.trying = {};
		const kept = this.stored();

		clearTimeout(this.wait);

		if (kept && kept.kind == 'omarchy' && kept.id == id) {
			this.show(kept.data, 'omarchy');
			return;
		}

		this.show(null);
		this.wait = setTimeout(L.bind(function() {
			this.fetchOmarchy(id).then(L.bind(function(got) {
				if (this.trying === token)
					this.show(got.src, 'omarchy');
			}, this)).catch(function() {});
		}, this), LINGER);
	},

	/* Back to the wallpaper that is kept. */
	untry() {
		clearTimeout(this.wait);

		if (!this.trying)
			return;

		this.trying = null;

		const wall = (this.look.wall && this.look.wall != 'colors') ? this.stored() : null;

		this.show(wall ? wall.data : null, this.look.wall);
	},

	current() {
		return root.getAttribute('data-palette') || root.getAttribute('data-served-palette');
	},

	useColours() {
		try {
			localStorage.removeItem(WALL);
		}
		catch (e) {}

		this.look.wall = 'colors';
		this.save();
		this.show(null);
		this.mark();
		this.say('');
	},

	setBlur() {
		this.look.blur = +this.blur.value;
		this.save();

		if (root.hasAttribute('data-o-wall'))
			root.style.setProperty('--o-wall-blur', this.look.blur + 'px');
		this.fireLock();
	},

	/* The choices for the theme in use: its own colours, a button for every
	   wallpaper Omarchy has for it, and a picture of one's own. */
	fillWalls() {
		const entry = this.list.filter(L.bind(function(p) { return p.id == this.kept }, this))[0];
		const add = L.bind(function(key, label, title, click) {
			this.wallButtons[key] = this.wallRow.appendChild(E('button', {
				'type': 'button',
				'class': 'btn',
				'title': title,
				'click': click
			}, [ label ]));
		}, this);

		while (this.wallRow.firstChild)
			this.wallRow.removeChild(this.wallRow.firstChild);

		this.wallButtons = {};

		add('colors', _('Colours'), _('The colours of the theme, blurred'), L.bind(this.useColours, this));

		(entry ? entry.walls : []).forEach(L.bind(function(name, i) {
			add(i, String(i + 1), name.split('.')[0], L.bind(this.loadOmarchy, this, this.kept, i));
		}, this));

		add('image', _('Your image…'), _('A picture from this computer'), L.bind(function() { this.file.click() }, this));
	},

	/* Shows which choices are the current ones. */
	mark() {
		const wall = root.getAttribute('data-o-wall') || 'colors';

		/* a theme chosen elsewhere can change the wallpaper before this panel exists */
		if (!this.box)
			return;

		Object.keys(this.wallButtons).forEach(L.bind(function(key) {
			const on = (key == 'colors' || key == 'image') ? (key == wall) : (wall == 'omarchy' && +key == (this.look.pick || 0));

			this.wallButtons[key].setAttribute('aria-pressed', on ? 'true' : 'false');
		}, this));

		this.rows.forEach(L.bind(function(row) {
			row.setAttribute('aria-pressed', (row.getAttribute('data-id') == this.kept) ? 'true' : 'false');
		}, this));

		this.follow.checked = (this.look.wall == 'omarchy');
		this.blurRow.hidden = (wall == 'colors');
	},

	/* The widgets of the status overview, switched with the switch of each,
	   so that the page itself stops fetching what is not shown. */
	listWidgets() {
		const dock = document.querySelector('#o-fd-wrap') || document.querySelector('#o-dock');
		const sections = document.querySelectorAll('#view .cbi-section:not(.cbi-section .cbi-section)');

		if (this.dockToggleRow)
			this.dockToggleRow.hidden = !dock;
		this.dockRow.hidden = !dock && !document.querySelector('.o-login');

		if (dock)
			this.dockBox.checked = !dock.hidden;
		const rows = [];

		sections.forEach(function(section) {
			const label = section.querySelector(':scope > .cbi-title > h3 > .label');
			const body = section.querySelector(':scope > .cbi-title + div');

			/* LuCI keeps a widget hidden that has nothing to show on this router;
			   Omarchy's overhauled overview also subsumes redundant stock sections. */
			if (label && body && section.style.display != 'none' && !section.classList.contains('o-dash-subsumed'))
				rows.push(E('label', { 'class': 'o-set-check' }, [
					E('input', {
						'type': 'checkbox',
						'checked': label.classList.contains('notice') ? null : '',
						'change': function() { label.click() }
					}),
					label.parentNode.firstChild.data
				]));
		});

		/* the windows of the theme itself go right after the first one */
		if (this.menu.home)
			this.menu.home.windows().forEach(L.bind(function(win, i) {
				rows.splice(1 + i, 0, E('label', { 'class': 'o-set-check' }, [
					E('input', {
						'type': 'checkbox',
						'checked': win.el.hidden ? null : '',
						'change': L.bind(function(ev) {
							this.look.home = this.look.home || {};
							this.look.home[win.key] = ev.target.checked;
							this.save();
							this.menu.home.show(win.key, ev.target.checked);
						}, this)
					}),
					win.title
				]));
			}, this));

		this.widgets.hidden = (rows.length == 0);

		while (this.widgetRows.firstChild)
			this.widgetRows.removeChild(this.widgetRows.firstChild);

		rows.forEach(L.bind(function(row) { this.widgetRows.appendChild(row) }, this));
	},

	/* Leaves no preview of a theme behind. */
	close() {
		this.box.hidden = true;
		this.menu.paint(this.kept);
	},

	build(menu) {
		return L.require('omarchy-palettes').then(L.bind(function(data) {
			this.menu = menu;
			this.list = data.list;
			this.wallButtons = {};
			this.wallRow = E('div', { 'class': 'o-set-row' });
			this.status = E('p', { 'class': 'o-set-status', 'role': 'status' });
			this.file = E('input', { 'type': 'file', 'accept': 'image/*', 'hidden': '', 'change': L.bind(this.pick, this) });
			this.blur = E('input', {
				'type': 'range', 'min': '0', 'max': '40', 'step': '2',
				'value': this.blurValue(),
				'aria-label': _('Blur'),
				'input': L.bind(this.setBlur, this)
			});
			this.blurRow = E('label', { 'class': 'o-set-range' }, [ _('Blur'), this.blur ]);
			this.widgetRows = E('div');
			this.dockBox = E('input', {
				'type': 'checkbox',
				'change': L.bind(function(ev) {
					const fd = document.querySelector('#o-fd-wrap');
					const old = document.querySelector('#o-dock');
					if (fd) fd.hidden = !ev.target.checked;
					if (old) old.hidden = !ev.target.checked;
					this.look.dock = ev.target.checked;
					this.save();
				}, this)
			});
			const curShape = this.look.dockShape || 'square';
			const curRadius = (this.look.uiRadius != null) ? +this.look.uiRadius : 0;
			const applyUiRadius = L.bind(function(rad, sh) {
				this.look.uiRadius = rad;
				if (sh) this.look.dockShape = sh;
				this.save();
				root.style.setProperty('--o-radius', rad + 'px');
				if (radInput) radInput.value = rad;
				if (radVal) radVal.textContent = rad + 'px';
				const activeShape = this.look.dockShape || 'square';
				shapeBtns.forEach(function(b) {
					b.classList.toggle('is-on', b.getAttribute('data-shape') === activeShape);
				});
				if (document.querySelector('#o-fd-wrap'))
					L.require('omarchy-dock').then(function(d) { d.setShape(activeShape, rad); }).catch(function() {});
				this.fireLock();
			}, this);
			const shapeBtns = [ [ 'square', 'Square' ], [ 'rounded', 'Rounded' ], [ 'pill', 'Pill Dock' ] ].map(function(pair) {
				const sh = pair[0], label = pair[1];
				return E('button', {
					'type': 'button',
					'class': 'o-set-shape' + (curShape === sh ? ' is-on' : ''),
					'data-shape': sh,
					'click': function() {
						const r = sh === 'square' ? 0 : (sh === 'rounded' ? (+radInput.value || 10) : +radInput.value);
						applyUiRadius(r, sh);
					}
				}, [ label ]);
			});
			const radVal = E('span', { 'class': 'o-set-rval' }, [ curRadius + 'px' ]);
			const radInput = E('input', {
				'type': 'range', 'min': '0', 'max': '18', 'step': '2',
				'value': curRadius,
				'aria-label': _('UI Roundness'),
				'input': function() {
					const r = +radInput.value;
					const sh = (curShape === 'pill') ? 'pill' : (r === 0 ? 'square' : 'rounded');
					applyUiRadius(r, sh);
				}
			});
			this.dockToggleRow = E('label', { 'class': 'o-set-check' }, [ this.dockBox, _('Show floating dock') ]);
			this.dockRow = E('div', {}, [
				E('h4', {}, [ _('UI & Dock') ]),
				this.dockToggleRow,
				E('div', { 'class': 'o-set-row o-set-shapes' }, shapeBtns),
				E('label', { 'class': 'o-set-range' }, [ _('Roundness'), radInput, radVal ])
			]);

			const curLockBg = this.look.lockBg || 'halftone';
			const curLockCard = this.look.lockCard || 'ascii';
			const curPitch = (this.look.lockPitch != null) ? +this.look.lockPitch : 9;
			const curWallOp = (this.look.lockWallOpacity != null) ? +this.look.lockWallOpacity : 20;
			const curLockBlur = (this.look.lockBlur != null) ? +this.look.lockBlur : 4;

			const lockBgBtns = [
				[ 'halftone', 'Dots' ],
				[ 'aperture', 'Cutout' ],
				[ 'mono', 'Mono' ],
				[ 'plain', 'Plain' ]
			].map(L.bind(function(pair) {
				const k = pair[0];
				return E('button', {
					'type': 'button',
					'class': 'o-set-shape' + (curLockBg === k ? ' is-on' : ''),
					'data-lbg': k,
					'click': L.bind(function() {
						this.look.lockBg = k;
						this.save();
						root.setAttribute('data-o-lock-bg', k);
						lockBgBtns.forEach(function(b) { b.classList.toggle('is-on', b.getAttribute('data-lbg') === k); });
						lockSliders.hidden = (k === 'plain');
						this.fireLock();
					}, this)
				}, [ pair[1] ]);
			}, this));

			const lockCardBtns = [
				[ 'ascii', 'ASCII' ],
				[ 'minimal', 'Minimal' ],
				[ 'pill', 'Pill' ]
			].map(L.bind(function(pair) {
				const k = pair[0];
				return E('button', {
					'type': 'button',
					'class': 'o-set-shape' + (curLockCard === k ? ' is-on' : ''),
					'data-lcard': k,
					'click': L.bind(function() {
						this.look.lockCard = k;
						this.save();
						root.setAttribute('data-o-lock-card', k);
						lockCardBtns.forEach(function(b) { b.classList.toggle('is-on', b.getAttribute('data-lcard') === k); });
						this.fireLock();
					}, this)
				}, [ pair[1] ]);
			}, this));

			const pitchVal = E('span', { 'class': 'o-set-rval' }, [ curPitch + 'px' ]);
			const pitchIn = E('input', {
				'type': 'range', 'min': '7', 'max': '18', 'step': '1', 'value': curPitch,
				'aria-label': _('Dot density'),
				'input': L.bind(function() {
					this.look.lockPitch = +pitchIn.value;
					this.save();
					pitchVal.textContent = pitchIn.value + 'px';
					this.fireLock();
				}, this)
			});

			const wallOpVal = E('span', { 'class': 'o-set-rval' }, [ curWallOp + '%' ]);
			const wallOpIn = E('input', {
				'type': 'range', 'min': '0', 'max': '80', 'step': '5', 'value': curWallOp,
				'aria-label': _('Wall opacity'),
				'input': L.bind(function() {
					this.look.lockWallOpacity = +wallOpIn.value;
					this.save();
					root.style.setProperty('--o-lock-wall-op', String(+wallOpIn.value / 100));
					wallOpVal.textContent = wallOpIn.value + '%';
					this.fireLock();
				}, this)
			});

			const lBlurVal = E('span', { 'class': 'o-set-rval' }, [ curLockBlur + 'px' ]);
			const lBlurIn = E('input', {
				'type': 'range', 'min': '0', 'max': '16', 'step': '2', 'value': curLockBlur,
				'aria-label': _('Lock blur'),
				'input': L.bind(function() {
					this.look.lockBlur = +lBlurIn.value;
					this.save();
					root.style.setProperty('--o-lock-blur', lBlurIn.value + 'px');
					lBlurVal.textContent = lBlurIn.value + 'px';
					this.fireLock();
				}, this)
			});

			const lockSliders = E('div', { 'hidden': (curLockBg === 'plain') ? '' : null }, [
				E('label', { 'class': 'o-set-range' }, [ _('Pitch'), pitchIn, pitchVal ]),
				E('label', { 'class': 'o-set-range' }, [ _('Bg wall'), wallOpIn, wallOpVal ]),
				E('label', { 'class': 'o-set-range' }, [ _('Blur'), lBlurIn, lBlurVal ])
			]);

			this.lockRow = E('div', {}, [
				E('h4', {}, [ _('Lock screen') ]),
				E('div', { 'class': 'o-set-row o-set-shapes' }, lockBgBtns),
				E('div', { 'class': 'o-set-row o-set-shapes', 'style': 'margin-top:6px' }, lockCardBtns),
				lockSliders
			]);

			const chartSel = E('select', {
				'class': 'cbi-input-select',
				'style': 'margin-bottom:6px;width:100%',
				'aria-label': _('Throughput style'),
				'change': L.bind(function(ev) {
					this.look.chartStyle = ev.target.value;
					this.save();
					if (this.menu && this.menu.home && this.menu.home.setChartStyle)
						this.menu.home.setChartStyle(ev.target.value);
				}, this)
			}, [
				E('option', { 'value': 'overlay' }, [ _('Overlaid') ]),
				E('option', { 'value': 'log' }, [ _('Overlaid (Log scale)') ]),
				E('option', { 'value': 'mirror' }, [ _('Mirrored') ]),
				E('option', { 'value': 'mirror-split' }, [ _('Mirrored (Separate scale)') ]),
				E('option', { 'value': 'lanes' }, [ _('Separate lanes') ])
			]);
			chartSel.value = this.look.chartStyle || 'overlay';
			this.chartRow = E('div', { 'style': 'margin-bottom:6px' }, [
				E('div', { 'style': 'font-size:11px;color:var(--o-dim);margin-bottom:3px' }, [ _('Throughput chart style') ]),
				chartSel
			]);
			this.widgets = E('div', {}, [ E('h4', {}, [ _('Home screen') ]), this.chartRow, this.widgetRows ]);

			/* pointing at a theme tries it on, choosing it keeps it */
			this.rows = data.list.map(L.bind(function(p) {
				return E('button', {
					'type': 'button',
					'class': 'o-set-theme',
					'data-id': p.id,
					'mouseenter': function() { menu.paint(p.id, true) },
					'click': L.bind(function() {
						this.kept = p.id;
						menu.keep(p.id);
						this.close();
					}, this)
				}, [
					E('span', {
						'class': 'o-swatch',
						'style': 'background:%s;color:%s;border-color:%s'.format(p.bg, p.fg, p.accent)
					}, [ 'Aa' ]),
					E('span', { 'class': 'o-set-name' }, [ p.name ]),
					E('em', {}, [ p.mode ])
				]);
			}, this));

			/* the wallpapers of the themes, from here as well as from the settings */
			this.follow = E('input', {
				'type': 'checkbox',
				'change': L.bind(function(ev) {
					if (ev.target.checked)
						this.loadOmarchy(this.kept);
					else
						this.useColours();
				}, this)
			});

			this.followRow = E('label', {
				'class': 'o-set-check',
				'title': _('Uses the compressed WebP Omarchy wallpapers stored on the router')
			}, [ this.follow, _("With Omarchy's wallpapers") ]);

			this.themes = E('div', {}, [
				E('h4', {}, [ _('Theme') ]),
				this.followRow,
				E('div', {
					'class': 'o-set-themes',
					'mouseleave': L.bind(function() { menu.paint(this.kept) }, this)
				}, this.rows)
			]);

			this.settings = E('div', {}, [
				E('h4', {}, [ _('Wallpaper') ]),
				this.wallRow,
				this.file,
				this.blurRow,
				this.status,
				this.dockRow,
				this.lockRow,
				this.widgets
			]);

			const tabBtns = [ [ 'theme', _('Themes') ], [ 'settings', _('Settings') ] ].map(L.bind(function(t) {
				return E('button', {
					'type': 'button',
					'class': 'o-set-tab',
					'data-part': t[0],
					'click': L.bind(function() {
						this.part = t[0];
						this.themes.hidden = (t[0] !== 'theme');
						this.settings.hidden = (t[0] !== 'settings');
						tabBtns.forEach(function(b) { b.classList.toggle('is-on', b.getAttribute('data-part') === t[0]); });
					}, this)
				}, [ t[1] ]);
			}, this));
			this.tabBtns = tabBtns;
			this.box = E('div', { 'id': 'o-settings', 'role': 'dialog', 'hidden': '' }, [
				E('div', { 'class': 'o-set-tabs' }, tabBtns),
				this.themes,
				this.settings
			]);

			document.body.appendChild(this.box);

			document.addEventListener('mousedown', L.bind(function(ev) {
				if (!this.box.hidden && !this.box.contains(ev.target) && !ev.target.closest('.o-gear, .o-theme-btn, .o-fd-btn, #o-lock-tune'))
					this.close();
			}, this));

			document.addEventListener('keydown', L.bind(function(ev) {
				if (ev.key == 'Escape' && !this.box.hidden)
					this.close();
			}, this));
		}, this));
	},

	/* Opens the list of themes ('theme') or the rest of the settings. The button
	   of the part that is open closes it, the other one switches over to its part. */
	toggle(menu, part) {
		const ready = this.box ? Promise.resolve() : this.build(menu);

		return ready.then(L.bind(function() {
			if (this.box.hidden)
				this.kept = this.current();
			else if (this.part == part)
				return this.close();

			this.part = part;
			this.themes.hidden = (part != 'theme');
			this.settings.hidden = (part == 'theme');
			if (this.tabBtns)
				this.tabBtns.forEach(function(b) { b.classList.toggle('is-on', b.getAttribute('data-part') === part); });

			/* what a download says shows under the control that started it */
			((part == 'theme') ? this.followRow : this.blurRow).after(this.status);
			this.box.setAttribute('aria-label', (part == 'theme') ? _('Theme') : _('Settings'));

			this.fillWalls();
			this.mark();
			this.listWidgets();
			this.box.hidden = false;
		}, this));
	}
});
