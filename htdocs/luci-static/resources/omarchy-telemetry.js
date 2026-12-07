'use strict';
'require baseclass';
'require rpc';

/*
 * Telemetry model, rolling 5-minute series, Experience scoring and topology
 * curve helpers for Omarchy's Vantage-inspired Overview.
 * Reads standard OpenWrt 25.12 ubus objects plus optional omarchy-* statuses.
 */

const STORE_KEY = 'omarchy.hist.v1';
const ALIAS_KEY = 'omarchy.aliases.v1';
const WINDOW_MS = 5 * 60 * 1000;
const HIST_MAX = 90;
const GONE_KEEP_MS = 5 * 60 * 1000;
const MAX_BPS = 400e9;
const WEAK_DBM = -75;

const callBoard = rpc.declare({ object: 'system', method: 'board' });
const callInfo = rpc.declare({ object: 'system', method: 'info' });
const callRead = rpc.declare({ object: 'file', method: 'read', params: [ 'path' ], expect: { data: '' } });
const callIfDump = rpc.declare({ object: 'network.interface', method: 'dump', expect: { 'interface': [] } });
const callDevs = rpc.declare({ object: 'network.device', method: 'status', expect: { '': {} } });
const callWifiDevs = rpc.declare({ object: 'luci-rpc', method: 'getWirelessDevices', expect: { '': {} } });
const callHints = rpc.declare({ object: 'luci-rpc', method: 'getHostHints', expect: { '': {} } });
const callLeases = rpc.declare({ object: 'luci-rpc', method: 'getDHCPLeases', expect: { '': {} } });
const callAssoc = rpc.declare({ object: 'iwinfo', method: 'assoclist', params: [ 'device' ], expect: { results: [] } });
const callRrdns = rpc.declare({ object: 'network.rrdns', method: 'lookup', params: [ 'addrs', 'timeout', 'limit' ], expect: { '': {} } });
const callAg = rpc.declare({ object: 'omarchy-adguard', method: 'status' });
const callTs = rpc.declare({ object: 'omarchy-tailscale', method: 'status' });
const callGw = rpc.declare({ object: 'guestwifi', method: 'status' });

const hapdCache = {};
function hostapdClients(ifname) {
	if (!/^[A-Za-z0-9_.-]{1,48}$/.test(ifname || ''))
		return Promise.resolve(null);
	const obj = 'hostapd.' + ifname;
	if (!hapdCache[obj])
		hapdCache[obj] = rpc.declare({ object: obj, method: 'get_clients', expect: { '': {} } });
	return L.resolveDefault(hapdCache[obj](), null);
}

const BANDS = {
	'2g': { label: '2.4 GHz', short: '2.4', lo: 2400, hi: 2495, base: 2407 },
	'5g': { label: '5 GHz', short: '5', lo: 5150, hi: 5895, base: 5000 },
	'6g': { label: '6 GHz', short: '6', lo: 5925, hi: 7125, base: 5950 },
	'wired': { label: 'Ethernet', short: 'LAN', lo: 0, hi: 0, base: 0 }
};

const ICON_KINDS = [
	[ 'phone', [ 'iphone', 'android', 'pixel', 'galaxy', 'redmi', 'oneplus', 'phone', 'poco' ] ],
	[ 'tablet', [ 'ipad', 'tablet', 'tab' ] ],
	[ 'laptop', [ 'macbook', 'laptop', 'notebook', 'thinkpad', 'xps' ] ],
	[ 'desktop', [ 'imac', 'desktop', 'workstation', 'pc' ] ],
	[ 'tv', [ 'tv', 'roku', 'chromecast', 'firestick', 'appletv', 'bravia' ] ],
	[ 'printer', [ 'printer', 'epson', 'laserjet', 'brother' ] ],
	[ 'game', [ 'xbox', 'playstation', 'ps5', 'nintendo', 'switch', 'steamdeck' ] ],
	[ 'router', [ 'openwrt', 'router', 'unifi', 'mikrotik', 'ap-' ] ]
];

function num(v) { v = +v; return isFinite(v) ? v : 0; }
function finite(v) { return typeof v === 'number' && isFinite(v); }
function own(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
function isDisabled(v) { return v === true || v === '1' || v === 1 || v === 'true'; }
function r1(v) { return Math.round(v * 10) / 10; }
function normMac(m) {
	const s = String(m || '').trim().toUpperCase().replace(/-/g, ':');
	return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(s) ? s : '';
}

const fmt = {
	DASH: '—',
	bitsParts(bps) {
		if (!finite(bps) || bps < 0) return { v: '—', u: '' };
		const u = [ 'bit/s', 'kbit/s', 'Mbit/s', 'Gbit/s', 'Tbit/s' ];
		let i = 0;
		while (bps >= 1000 && i < u.length - 1) { bps /= 1000; i++; }
		const v = i === 0 ? bps.toFixed(0) : (bps >= 100 ? bps.toFixed(0) : bps >= 10 ? bps.toFixed(1) : bps.toFixed(2).replace(/\.?0+$/, '') || '0');
		return { v: v, u: u[i] };
	},
	bits(bps) {
		const p = this.bitsParts(bps);
		return p.u ? (p.v + ' ' + p.u) : p.v;
	},
	bitsShort(bps) {
		if (!finite(bps) || bps <= 0) return '0';
		const u = [ '', 'k', 'M', 'G', 'T' ];
		let i = 0;
		while (bps >= 1000 && i < u.length - 1) { bps /= 1000; i++; }
		return (bps >= 10 ? bps.toFixed(0) : String(+bps.toFixed(1))) + u[i];
	},
	bytes(b) {
		if (!finite(b) || b < 0) return '—';
		const u = [ 'B', 'KiB', 'MiB', 'GiB', 'TiB' ];
		let i = 0;
		while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
		return (i === 0 ? b.toFixed(0) : b >= 100 ? b.toFixed(0) : b >= 10 ? b.toFixed(1) : b.toFixed(2)) + ' ' + u[i];
	},
	phyRate(kbit) {
		return (finite(kbit) && kbit > 0) ? this.bits(kbit * 1000) : '—';
	},
	duration(s) {
		if (!finite(s) || s < 0) return '—';
		s = Math.floor(s);
		const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
		if (d) return d + 'd ' + h + 'h';
		if (h) return h + 'h ' + m + 'm';
		if (m) return m + 'm ' + (s % 60) + 's';
		return s + 's';
	},
	ago(ms) {
		if (!finite(ms) || ms < 0) return '—';
		const s = Math.round(ms / 1000);
		if (s < 3) return 'just now';
		if (s < 60) return s + 's ago';
		if (s < 3600) return Math.floor(s / 60) + 'm ago';
		return Math.floor(s / 3600) + 'h ago';
	},
	dbm(v) {
		return (finite(v) && v !== 0) ? ((v < 0 ? '−' + Math.abs(v) : String(v)) + ' dBm') : '—';
	}
};

function parseStat(text) {
	const out = { all: null, cores: [] };
	String(text || '').split('\n').forEach(function(line) {
		const m = line.match(/^cpu(\d*)\s+([\d\s]+)$/);
		if (!m) return;
		const f = m[2].trim().split(/\s+/).map(num);
		const idle = f[3] + (f[4] || 0);
		let total = 0;
		for (let i = 0; i < Math.min(f.length, 8); i++) total += f[i];
		if (m[1] === '') out.all = { idle: idle, total: total };
		else out.cores[+m[1]] = { idle: idle, total: total };
	});
	out.cores = out.cores.filter(Boolean);
	return out.all ? out : null;
}

function cpuPct(prev, cur) {
	if (!prev || !cur) return null;
	const dt = cur.total - prev.total, di = cur.idle - prev.idle;
	if (!(dt > 0)) return null;
	return Math.max(0, Math.min(100, (1 - di / dt) * 100));
}

function cpuUsage(prev, cur) {
	if (!prev || !cur) return null;
	const pct = cpuPct(prev.all, cur.all);
	if (pct == null) return null;
	return { pct: pct, cores: cur.cores.map(function(c, i) { return cpuPct(prev.cores[i], c); }) };
}

function computeRates(prevMap, counters, at) {
	const next = Object.create(null), out = Object.create(null);
	Object.keys(counters || {}).forEach(function(k) {
		const c = counters[k];
		if (!c) return;
		const p = own(prevMap, k) ? prevMap[k] : null;
		const cur = { at: at, rx: num(c.rx), tx: num(c.tx) };
		if (p && finite(p.at)) {
			const dt = (cur.at - p.at) / 1000;
			if (dt < 1) {
				next[k] = p;
				return;
			}
			const rx = (cur.rx - p.rx) * 8 / dt;
			const tx = (cur.tx - p.tx) * 8 / dt;
			if (rx >= 0 && tx >= 0 && rx <= MAX_BPS && tx <= MAX_BPS)
				out[k] = { rx: rx, tx: tx };
		}
		next[k] = cur;
	});
	return { next: next, rates: out };
}

function htmodeInfo(mode) {
	const m = String(mode || '').toUpperCase().match(/^(EHT|HE|VHT|HT|NOHT)(\d+)?/);
	if (!m) return { std: null, gen: null, width: null };
	const map = { EHT: 'Wi-Fi 7', HE: 'Wi-Fi 6', VHT: 'Wi-Fi 5', HT: 'Wi-Fi 4', NOHT: 'legacy' };
	return { std: m[1] === 'NOHT' ? null : m[1], gen: map[m[1]], width: m[2] ? +m[2] : (m[1] === 'NOHT' ? 20 : null) };
}

function signalMeta(dbm) {
	dbm = num(dbm);
	if (!dbm || dbm >= 0) return { bars: 0, level: 'none', word: 'No signal' };
	if (dbm >= -55) return { bars: 4, level: 'ok', word: 'Excellent' };
	if (dbm >= -67) return { bars: 3, level: 'ok', word: 'Good' };
	if (dbm >= -75) return { bars: 2, level: 'warn', word: 'Fair' };
	return { bars: 1, level: 'err', word: 'Weak' };
}

function spectrumBand(band, chan, width) {
	const b = BANDS[band];
	if (!b || !chan || !b.hi) return null;
	const c = (band === '2g') ? (chan === 14 ? 2484 : 2407 + 5 * chan) : (b.base + 5 * chan);
	const w = num(width) || 20;
	const lo = c - w / 2, hi = c + w / 2, span = b.hi - b.lo;
	const clamp = function(v) { return Math.max(0, Math.min(1, v)); };
	return { from: clamp((lo - b.lo) / span), to: clamp((hi - b.lo) / span), lo: lo, hi: hi, centre: c, bandLo: b.lo, bandHi: b.hi };
}

function phyParse(r) {
	if (!r || typeof r !== 'object') return null;
	const std = r.eht ? 'EHT' : r.he ? 'HE' : r.vht ? 'VHT' : r.ht ? 'HT' : 'legacy';
	const mhz = num(r.mhz) || null, rate = num(r.rate) || null;
	const detail = [];
	if (r.mcs != null && finite(+r.mcs)) detail.push('MCS ' + r.mcs);
	if (r.nss != null && +r.nss > 0) detail.push(r.nss + 'x' + r.nss);
	if (r.short_gi || +r.he_gi > 0 || +r.eht_gi > 0) detail.push('short GI');
	return {
		rate: rate, mhz: mhz, std: std,
		label: [ fmt.phyRate(rate), mhz ? (mhz + ' MHz') : null, std ].filter(Boolean).join(' · '),
		detail: detail.join(' · ')
	};
}

function expScore(c) {
	if (c.band === 'wired')
		return { score: 100, grade: 'Direct', level: 'ok', reason: 'Wired Ethernet link', short: 'Direct GbE', factors: [] };
	const factors = [], s = c.signal;
	if (s == null) factors.push({ cost: 0, text: 'Signal not reported', short: 'Unknown signal' });
	else if (s < -80) factors.push({ cost: 70, text: 'Very weak signal (' + fmt.dbm(s) + '); expect drops', short: 'Very weak signal' });
	else if (s < WEAK_DBM) factors.push({ cost: 55, text: 'Weak signal (' + fmt.dbm(s) + '); roaming/rate suffers', short: 'Weak signal' });
	else if (s < -67) factors.push({ cost: 30, text: 'Fair signal (' + fmt.dbm(s) + '); reduced rate at range', short: 'Fair signal' });
	else if (s < -60) factors.push({ cost: 10, text: 'Good signal (' + fmt.dbm(s) + ')', short: 'Good signal' });
	const best = Math.max(c.rx && c.rx.rate || 0, c.tx && c.tx.rate || 0);
	if (best > 0 && best < 20000 && (c.inactive == null || c.inactive < 10000) && s != null && s >= -70)
		factors.push({ cost: 20, text: 'Low PHY rate ' + fmt.phyRate(best) + ' for its signal', short: 'Low link rate' });
	const sent = num(c.txPackets) + num(c.txFailed);
	if (sent >= 200) {
		const fail = num(c.txFailed) / sent * 100;
		if (fail >= 10) factors.push({ cost: 25, text: fail.toFixed(1) + '% frame failures; interference likely', short: fail.toFixed(0) + '% fail' });
		else if (fail >= 4) factors.push({ cost: 10, text: fail.toFixed(1) + '% frame failures', short: fail.toFixed(0) + '% fail' });
	}
	if (c.legacyOnRadio)
		factors.push({ cost: 5, text: 'Older ' + c.gen + ' device using more airtime', short: 'Older ' + c.gen });
	const cost = factors.reduce(function(a, f) { return a + f.cost; }, 0);
	const score = Math.max(0, Math.min(100, 100 - cost));
	const grade = score >= 85 ? 'Excellent' : score >= 65 ? 'Good' : score >= 40 ? 'Fair' : 'Poor';
	const level = score >= 65 ? 'ok' : score >= 40 ? 'warn' : 'err';
	const worst = factors.slice().sort(function(a, b) { return b.cost - a.cost; })[0];
	const reason = (worst && worst.cost > 0) ? worst.text : ('Strong signal ' + fmt.dbm(s) + (best ? ', ' + fmt.phyRate(best) : ''));
	const short = (worst && worst.cost > 0) ? worst.short : ('Strong' + (best ? ' · ' + fmt.phyRate(best) : ''));
	return { score: score, grade: grade, level: level, reason: reason, short: short, factors: factors };
}

function guessIcon(name) {
	const low = String(name || '').toLowerCase();
	for (let i = 0; i < ICON_KINDS.length; i++)
		for (let j = 0; j < ICON_KINDS[i][1].length; j++)
			if (low.indexOf(ICON_KINDS[i][1][j]) >= 0) return ICON_KINDS[i][0];
	return 'device';
}

/* Series & smooth spline math */
const series = {
	push(arr, pt, winMs, maxLen) {
		if (!Array.isArray(arr)) arr = [];
		if (arr.length && arr[arr.length - 1][0] >= pt[0]) return arr;
		arr.push(pt);
		const cut = pt[0] - (winMs || WINDOW_MS);
		while (arr.length && (arr[0][0] < cut || (maxLen > 0 && arr.length > maxLen))) arr.shift();
		return arr;
	},
	valid(arr, width, maxLen, now, maxVal) {
		if (!Array.isArray(arr)) return [];
		const out = [];
		let lastT = -Infinity;
		for (let i = 0; i < arr.length; i++) {
			const p = arr[i];
			let ok = Array.isArray(p) && p.length === width;
			for (let j = 0; ok && j < width; j++)
				ok = finite(p[j]) && (j === 0 || (p[j] >= 0 && (maxVal == null || p[j] <= maxVal)));
			if (!ok || p[0] <= lastT || (now != null && p[0] > now)) continue;
			out.push(p.slice());
			lastT = p[0];
		}
		return out.length > maxLen ? out.slice(-maxLen) : out;
	},
	niceCeil(v) {
		if (!finite(v) || v <= 0) return 1;
		const e = Math.pow(10, Math.floor(Math.log10(v))), f = v / e;
		const steps = [ 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10 ];
		for (let i = 0; i < steps.length; i++) if (f <= steps[i] * 1.000001) return steps[i] * e;
		return 10 * e;
	},
	stats(sr, idx, t0) {
		let n = 0, sum = 0, peak = null, now = null;
		(sr || []).forEach(function(p) {
			if (!Array.isArray(p) || !finite(p[idx]) || (t0 != null && p[0] < t0)) return;
			n++; sum += p[idx];
			if (peak == null || p[idx] > peak) peak = p[idx];
			now = p[idx];
		});
		return { now: now, peak: peak, avg: n ? sum / n : null, n: n };
	},
	domain(list, t1, minMs, maxMs) {
		let first = Infinity;
		(list || []).forEach(function(sr) {
			(sr || []).forEach(function(p) { if (Array.isArray(p) && finite(p[0]) && p[0] < first) first = p[0]; });
		});
		const span = isFinite(first) ? Math.max(minMs, Math.min(maxMs, t1 - first)) : minMs;
		return { t0: t1 - span, t1: t1, span: span, age: isFinite(first) ? Math.min(maxMs, t1 - first) : 0, full: span >= maxMs - 1000 };
	},
	chartGeom(style, peakDn, peakUp) {
		const floor = 1e4;
		const nice = function(v) { return series.niceCeil(Math.max(finite(v) ? Math.min(v, 1e13) * 1.05 : 0, floor)); };
		const clamp = function(x) { return Math.max(0, Math.min(1, x)); };
		const lin = function(scale, top, base) {
			return { scale: scale, base: base, flip: base < top, frac: function(v) { return base + (top - base) * clamp(v / scale); } };
		};
		const shared = nice(Math.max(peakDn || 0, peakUp || 0)), sd = nice(peakDn || 0), su = nice(peakUp || 0);
		if (style === 'log') {
			const lo = 1e3, hi = Math.max(1e6, Math.pow(10, Math.ceil(Math.log10(Math.max(peakDn || 0, peakUp || 0, 1) * 1.05))));
			const span = Math.log10(hi / lo), grid = [];
			const lf = function(v) { return 1 - clamp(Math.log10(Math.max(v, lo) / lo) / span); };
			for (let v = lo * 10; v < hi; v *= 10) grid.push(lf(v));
			const dir = { scale: hi, base: 1, flip: false, frac: lf };
			return { dn: dir, up: dir, grid: [ 0 ].concat(grid), axis: [ 1 ], labels: [ { at: 0, v: hi }, { at: 1, v: lo, below: true } ] };
		}
		if (style === 'mirror')
			return { dn: lin(shared, 0, .5), up: lin(shared, 1, .5), grid: [ 0, 1 ], axis: [ .5 ], labels: [ { at: 0, v: shared }, { at: 1, v: shared, below: true } ] };
		if (style === 'mirror-split')
			return { dn: lin(sd, 0, .5), up: lin(su, 1, .5), grid: [ 0, 1 ], axis: [ .5 ], labels: [ { at: 0, v: sd, dir: 'dn' }, { at: 1, v: su, dir: 'up', below: true } ] };
		if (style === 'lanes')
			return { dn: lin(sd, 0, .36), up: lin(su, .64, 1), grid: [ 0, .64 ], axis: [ .36, 1 ], labels: [ { at: 0, v: sd, dir: 'dn' }, { at: .64, v: su, dir: 'up' } ] };
		return { dn: lin(shared, 0, 1), up: lin(shared, 0, 1), grid: [ 0, .5 ], axis: [ 1 ], labels: [ { at: 0, v: shared } ] };
	},
	trace(sr, idx, t0, t1, w, h, maxGap, frac) {
		const segs = [], span = (t1 - t0) || 1;
		let cur = null, lastT = null;
		(sr || []).forEach(function(p) {
			const v = p[idx];
			if (!finite(v) || p[0] < t0 - (maxGap || 0)) { cur = null; return; }
			if (cur && maxGap && lastT != null && p[0] - lastT > maxGap) cur = null;
			if (!cur) { cur = []; segs.push(cur); }
			cur.push([ r1((p[0] - t0) / span * w), r1(frac(v) * h) ]);
			lastT = p[0];
		});
		return segs;
	},
	curvePath(segs) {
		return (segs || []).filter(function(s) { return s.length > 0; }).map(function(p) {
			const n = p.length;
			if (n < 3) return n === 1 ? ('M' + p[0][0] + ' ' + p[0][1] + 'h0.1') : ('M' + p[0][0] + ' ' + p[0][1] + 'L' + p[1][0] + ' ' + p[1][1]);
			const d = [], m = [];
			for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / ((p[i + 1][0] - p[i][0]) || 1));
			m[0] = d[0]; m[n - 1] = d[n - 2];
			for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
			for (let i = 0; i < n - 1; i++) {
				if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
				const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
				if (s > 9) { const k = 3 / Math.sqrt(s); m[i] = k * a * d[i]; m[i + 1] = k * b * d[i]; }
			}
			let out = 'M' + p[0][0] + ' ' + p[0][1];
			for (let i = 0; i < n - 1; i++) {
				const h = (p[i + 1][0] - p[i][0]) / 3;
				out += 'C' + r1(p[i][0] + h) + ' ' + r1(p[i][1] + m[i] * h) + ' ' + r1(p[i + 1][0] - h) + ' ' + r1(p[i + 1][1] - m[i + 1] * h) + ' ' + p[i + 1][0] + ' ' + p[i + 1][1];
			}
			return out;
		}).join('');
	},
	curveArea(segs, base) {
		return (segs || []).filter(function(s) { return s.length > 1; }).map(function(s) {
			return series.curvePath([ s ]) + 'L' + s[s.length - 1][0] + ' ' + base + 'L' + s[0][0] + ' ' + base + 'Z';
		}).join('');
	},
	nearest(sr, t) {
		let best = -1, bd = Infinity;
		(sr || []).forEach(function(p, i) { const d = Math.abs(p[0] - t); if (d < bd) { bd = d; best = i; } });
		return best;
	}
};

/* Bezier topology wire curves */
const wires = {
	speed(bps) { return bps > 100e6 ? 3 : bps > 5e6 ? 2 : 1; },
	curve(a, b) {
		const pts = [];
		const f1 = function(v) { return v.toFixed(1); };
		if (b.l >= a.r - 2) {
			const x1 = a.r, y1 = a.cy, x2 = b.l, y2 = b.cy, mx = (x1 + x2) / 2;
			for (let i = 0; i <= 24; i++) {
				const t = i / 24, u = 1 - t;
				pts.push([ u * u * u * x1 + 3 * u * t * mx + t * t * t * x2, (u * u * u + 3 * u * u * t) * y1 + (3 * u * t * t + t * t * t) * y2 ]);
			}
			return { d: 'M' + f1(x1) + ' ' + f1(y1) + 'C' + f1(mx) + ' ' + f1(y1) + ' ' + f1(mx) + ' ' + f1(y2) + ' ' + f1(x2) + ' ' + f1(y2), pts: pts };
		}
		const x1 = a.l + 18, y1 = a.b, x2 = b.l, y2 = b.cy;
		if (x2 <= x1 + 6) return { d: 'M' + f1(x1) + ' ' + f1(y1) + 'V' + f1(b.t), pts: [ [ x1, y1 ], [ x1, b.t ] ] };
		const rad = Math.min(8, Math.max(0, y2 - y1));
		pts.push([ x1, y1 ]);
		for (let i = 0; i <= 8; i++) {
			const s = i / 8, v = 1 - s;
			pts.push([ v * v * x1 + 2 * v * s * x1 + s * s * (x1 + rad), v * v * (y2 - rad) + 2 * v * s * y2 + s * s * y2 ]);
		}
		pts.push([ x2, y2 ]);
		return { d: 'M' + f1(x1) + ' ' + f1(y1) + 'V' + f1(y2 - rad) + 'Q' + f1(x1) + ' ' + f1(y2) + ' ' + f1(x1 + rad) + ' ' + f1(y2) + 'H' + f1(x2), pts: pts };
	},
	resample(pts, step) {
		const cum = [ 0 ], out = [];
		for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
		const len = cum[cum.length - 1];
		if (!(len > 0)) return { pts: [], len: 0 };
		const n = Math.max(1, Math.ceil(len / step));
		let j = 1;
		for (let i = 0; i <= n; i++) {
			const s = len * i / n;
			while (j < pts.length - 1 && cum[j] < s) j++;
			const seg = cum[j] - cum[j - 1], f = seg > 0 ? (s - cum[j - 1]) / seg : 0;
			out.push([ pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * f, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * f ]);
		}
		return { pts: out, len: len };
	},
	keyframes(samples) {
		return samples.map(function(p) { return { transform: 'translate(' + p[0].toFixed(1) + 'px,' + p[1].toFixed(1) + 'px)' }; });
	}
};

function readStore() {
	try { return JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null'); } catch (e) { return null; }
}
function writeStore(v) {
	try { sessionStorage.setItem(STORE_KEY, JSON.stringify(v)); } catch (e) {}
}

return baseclass.extend({
	fmt: fmt,
	BANDS: BANDS,
	WEAK_DBM: WEAK_DBM,
	series: series,
	wires: wires,

	getAliases() {
		try { return JSON.parse(localStorage.getItem(ALIAS_KEY) || '{}') || {}; } catch (e) { return {}; }
	},

	setAlias(mac, name, iconName) {
		const key = normMac(mac);
		if (!key) return false;
		const map = this.getAliases();
		const clean = String(name || '').trim().slice(0, 48);
		if (!clean && !iconName) delete map[key];
		else map[key] = { name: clean, icon: iconName || '' };
		try { localStorage.setItem(ALIAS_KEY, JSON.stringify(map)); } catch (e) {}
		return true;
	},

	initState(board) {
		const st = readStore() || {}, now = Date.now(), net = Object.create(null);
		if (st.net && typeof st.net === 'object')
			Object.keys(st.net).forEach(function(k) {
				if (/^[A-Za-z0-9_.:-]{1,40}$/.test(k)) net[k] = series.valid(st.net[k], 3, HIST_MAX, now, MAX_BPS);
			});
		const clientHist = Object.create(null);
		if (st.clients && typeof st.clients === 'object')
			Object.keys(st.clients).slice(0, 64).forEach(function(k) {
				const mac = normMac(k);
				if (mac) clientHist[mac] = series.valid(st.clients[k], 4, 150, now, MAX_BPS);
			});
		return {
			board: board || {},
			stat: null,
			cpu: null,
			devPrev: null,
			staPrev: null,
			devRates: Object.create(null),
			staRates: Object.create(null),
			radioRates: Object.create(null),
			ssidRates: Object.create(null),
			uplinkRate: null,
			hist: { net: net, cpu: series.valid(st.cpu, 2, HIST_MAX, now), mem: series.valid(st.mem, 2, HIST_MAX, now) },
			clientHist: clientHist,
			presence: { baseline: null, present: {}, gone: {}, firstSeen: {} },
			rdns: Object.create(null),
			rdnsBusy: false,
			rdnsOff: false,
			lastOk: 0,
			lastErr: null
		};
	},

	fetchAll(isFirst) {
		const jobs = [
			callInfo(),
			L.resolveDefault(callRead('/proc/stat'), ''),
			L.resolveDefault(callRead('/sys/class/thermal/thermal_zone0/temp'), ''),
			L.resolveDefault(callIfDump(), []),
			L.resolveDefault(callDevs(), {}),
			L.resolveDefault(callWifiDevs(), {}),
			L.resolveDefault(callHints(), {}),
			L.resolveDefault(callLeases(), {}),
			L.resolveDefault(callAg(), null),
			L.resolveDefault(callTs(), null),
			L.resolveDefault(callGw(), null)
		];
		if (isFirst) jobs.push(L.resolveDefault(callBoard(), {}));
		return Promise.all(jobs).then(function(r) {
			if (!r[0] || typeof r[0].uptime !== 'number')
				throw new Error('RPC unavailable');
			const wifi = r[5] || {};
			const apIfs = [];
			Object.keys(wifi).forEach(function(rn) {
				((wifi[rn] && wifi[rn].interfaces) || []).forEach(function(iface) {
					const mode = iface.config && iface.config.mode;
					if (iface.ifname && mode === 'ap' && !isDisabled(iface.config.disabled) && apIfs.indexOf(iface.ifname) < 0)
						apIfs.push(iface.ifname);
				});
			});
			const per = [];
			apIfs.forEach(function(ifn) {
				per.push(L.resolveDefault(callAssoc(ifn), []).then(function(v) { return [ 'assoc', ifn, v ]; }));
				per.push(hostapdClients(ifn).then(function(v) { return [ 'hapd', ifn, v ]; }));
			});
			return Promise.all(per).then(function(parts) {
				const assoc = Object.create(null), hapd = Object.create(null);
				parts.forEach(function(p) { if (p[0] === 'assoc') assoc[p[1]] = p[2]; else hapd[p[1]] = p[2]; });
				return {
					info: r[0], stat: r[1], tempRaw: r[2], ifaces: r[3], devs: r[4],
					wifi: wifi, hints: r[6], leases: (r[7] && r[7].dhcp_leases) || [],
					ag: r[8], ts: r[9], gw: r[10], board: isFirst ? r[11] : null,
					assoc: assoc, hapd: hapd, at: Date.now()
				};
			});
		});
	},

	ingest(state, raw) {
		if (raw.board) state.board = raw.board;
		const at = raw.at || Date.now();
		const stat = parseStat(raw.stat);
		if (stat) {
			const cpu = cpuUsage(state.stat, stat);
			if (cpu) {
				state.cpu = cpu;
				series.push(state.hist.cpu, [ at, cpu.pct ], WINDOW_MS, HIST_MAX);
			}
			if (!state.stat || stat.all.total !== state.stat.all.total) state.stat = stat;
		}

		const info = raw.info || {};
		const devs = raw.devs || {};
		const ifaces = Array.isArray(raw.ifaces) ? raw.ifaces : [];
		const aliases = this.getAliases();

		/* Memory & Storage */
		let memory = null;
		if (info.memory && info.memory.total > 0) {
			const m = info.memory, tot = num(m.total), free = Math.min(Math.max(num(m.free), 0), tot);
			const avail = finite(m.available) ? Math.min(Math.max(m.available, free), tot) : Math.min(tot, free + num(m.buffered) + num(m.cached));
			const used = tot - avail, cache = avail - free;
			memory = {
				total: tot, available: avail, used: used, cache: cache, free: free,
				availPct: avail / tot * 100, usedPct: used / tot * 100,
				segments: [
					{ key: 'used', label: 'In use', bytes: used, pct: used / tot * 100 },
					{ key: 'cache', label: 'Cache', bytes: cache, pct: cache / tot * 100 },
					{ key: 'free', label: 'Free', bytes: free, pct: free / tot * 100 }
				]
			};
			series.push(state.hist.mem, [ at, memory.usedPct ], WINDOW_MS, HIST_MAX);
		}
		const storage = [];
		if (info.root && info.root.total > 0) {
			const t = info.root.total * 1024, u = info.root.used * 1024;
			storage.push({ label: 'Overlay /', total: t, used: u, free: Math.max(0, t - u), usedPct: u / t * 100 });
		}
		if (info.tmp && info.tmp.total > 0) {
			const t = info.tmp.total * 1024, u = info.tmp.used * 1024;
			storage.push({ label: 'Temp /tmp', total: t, used: u, free: Math.max(0, t - u), usedPct: u / t * 100 });
		}

		let tempC = null;
		const tv = parseInt(String(raw.tempRaw || '').trim(), 10);
		if (isFinite(tv) && tv > 0) tempC = tv >= 1000 ? (tv / 1000) : tv;

		/* Device byte counters */
		const devCounters = Object.create(null);
		Object.keys(devs).forEach(function(n) {
			const s = devs[n] && devs[n].statistics;
			if (s) devCounters[n] = { rx: s.rx_bytes, tx: s.tx_bytes };
		});
		const dr = computeRates(state.devPrev, devCounters, at);
		state.devPrev = dr.next;
		if (Object.keys(dr.rates).length || !Object.keys(devCounters).length) state.devRates = dr.rates;

		/* Resolve Uplink */
		const upIfaces = ifaces.filter(function(i) { return i && i.up && i.interface !== 'loopback' && (i.l3_device || i.device); });
		const defRoute = function(i) {
			return (i.route || []).filter(function(r) { return r && +r.mask === 0 && (r.target === '0.0.0.0' || r.target === '::'); })[0] || null;
		};
		const pick = upIfaces.filter(function(i) { return /^wan6?$|^wwan$/i.test(i.interface); })[0]
			|| upIfaces.filter(defRoute)[0]
			|| upIfaces.filter(function(i) { return /wan/i.test(i.interface); })[0]
			|| null;

		let uplink = null;
		if (pick) {
			const l3 = pick.l3_device || pick.device;
			let devName = l3, d = devs[devName];
			if (d && (d.type === 'bridge' || d.devtype === 'bridge') && Array.isArray(d['bridge-members']) && d['bridge-members'].length) {
				const eth = d['bridge-members'].filter(function(x) { return devs[x] && devs[x].devtype === 'ethernet'; })[0];
				devName = eth || d['bridge-members'][0];
				d = devs[devName] || d;
			}
			const statsDev = (d && d.devtype === 'dsa' && d['hw-tc-offload'] && d.conduit && devs[d.conduit]) ? d.conduit : devName;
			const route = defRoute(pick);
			const spM = d && d.speed ? String(d.speed).match(/^(\d+)([FH])?/) : null;
			uplink = {
				iface: pick.interface, l3dev: l3, dev: devName, statsDev: statsDev, proto: pick.proto || '',
				uptime: finite(pick.uptime) ? pick.uptime : null,
				carrier: d ? d.carrier !== false : null,
				speed: spM ? { mbps: +spM[1], duplex: spM[2] === 'H' ? 'half' : 'full' } : null,
				ipv4: (pick['ipv4-address'] || []).map(function(a) { return a.address + '/' + a.mask; }),
				ipv6: (pick['ipv6-address'] || []).map(function(a) { return a.address + '/' + a.mask; }),
				gateway: route && route.nexthop && route.nexthop !== '0.0.0.0' ? route.nexthop : null,
				dns: (pick['dns-server'] || []).filter(function(x) { return typeof x === 'string'; }),
				stats: d && d.statistics ? d.statistics : {}
			};
			state.uplinkRate = state.devRates[statsDev] || state.devRates[l3] || null;
			if (state.uplinkRate)
				series.push(state.hist.net.uplink = state.hist.net.uplink || [], [ at, state.uplinkRate.rx, state.uplinkRate.tx ], WINDOW_MS, HIST_MAX);
		} else {
			state.uplinkRate = null;
		}

		/* Radios & SSIDs */
		const radios = [], ssids = [], staUplinks = [], radioByIf = {};
		const apClientsRaw = [], devMap = {};
		const wifi = raw.wifi || {};
		Object.keys(wifi).sort().forEach(function(rn) {
			const r = wifi[rn];
			if (!r || typeof r !== 'object') return;
			const cfg = r.config || {};
			const ifacesList = Array.isArray(r.interfaces) ? r.interfaces : [];
			const firstIw = (ifacesList.filter(function(i) { return i.iwinfo && i.iwinfo.frequency; })[0] || {}).iwinfo || {};
			const band = BANDS[cfg.band] ? cfg.band : ((firstIw.frequency && firstIw.frequency > 4900) ? '5g' : '2g');
			const hm = htmodeInfo(cfg.htmode);
			const chan = finite(+cfg.channel) ? +cfg.channel : (firstIw.channel || null);
			const rawNoise = firstIw.noise;
			const noise = (finite(rawNoise) && rawNoise < 0 && rawNoise > -120) ? rawNoise : null;
			const radioIfs = [];
			let rClients = 0;

			ifacesList.forEach(function(ifc) {
				const ic = ifc.config || {};
				const ifname = ifc.ifname || '';
				if (ic.mode === 'sta') {
					staUplinks.push({ ifname: ifname, ssid: ic.ssid || 'Uplink', band: band, up: !!r.up && !isDisabled(r.disabled) && !isDisabled(ic.disabled) && !!ifname });
					return;
				}
				if (ic.mode !== 'ap') return;
				if (ifname) { radioIfs.push(ifname); radioByIf[ifname] = rn; }
				const iw = ifc.iwinfo || {};
				const isStandby = isDisabled(ic.disabled) || (!ifname && /guest/i.test(ifc.section || ''));
				const encStr = typeof ic.encryption === 'string' ? ic.encryption : (iw.encryption && iw.encryption.enabled ? 'psk2' : 'none');
				const secTone = encStr === 'none' ? 'open' : (/^psk$|^wep|mixed/.test(encStr) ? 'weak' : 'ok');
				const assocList = ifname ? (raw.assoc[ifname] || []) : [];
				const hapdMap = (ifname && raw.hapd[ifname] && raw.hapd[ifname].clients) || {};
				const ssidId = rn + ':' + (ifc.section || ifname || ic.ssid);
				const count = assocList.length;
				rClients += count;

				ssids.push({
					id: ssidId, radio: rn, band: band, ifname: ifname,
					ssid: ic.ssid || iw.ssid || ifname || '(hidden)',
					hidden: !!ic.hidden, standby: isStandby,
					security: { short: encStr.toUpperCase(), tone: secTone },
					clients: count
				});

				assocList.forEach(function(sta) {
					const mac = normMac(sta.mac);
					if (!mac) return;
					const hp = hapdMap[mac.toLowerCase()] || {};
					const sig = finite(sta.signal) ? sta.signal : (finite(hp.signal) ? hp.signal : null);
					const rxP = phyParse(sta.rx), txP = phyParse(sta.tx);
					const order = [ 'legacy', 'HT', 'VHT', 'HE', 'EHT' ];
					let bestIdx = Math.max(rxP ? order.indexOf(rxP.std) : -1, txP ? order.indexOf(txP.std) : -1);
					if (hp.eht) bestIdx = Math.max(bestIdx, 4);
					else if (hp.he) bestIdx = Math.max(bestIdx, 3);
					else if (hp.vht) bestIdx = Math.max(bestIdx, 2);
					else if (hp.ht) bestIdx = Math.max(bestIdx, 1);
					const std = bestIdx >= 0 ? order[bestIdx] : null;
					const genMap = { EHT: 'Wi-Fi 7', HE: band === '6g' ? 'Wi-Fi 6E' : 'Wi-Fi 6', VHT: 'Wi-Fi 5', HT: 'Wi-Fi 4', legacy: 'legacy' };
					const gen = std ? genMap[std] : null;
					const radioIdx = order.indexOf(hm.std);
					apClientsRaw.push({
						mac: mac, band: band, bandLabel: BANDS[band].label, radio: rn,
						ssid: ic.ssid || iw.ssid || ifname, ssidId: ssidId, ifname: ifname,
						signal: sig,
						level: signalMeta(sig),
						noise: finite(sta.noise) && sta.noise < 0 ? sta.noise : noise,
						tx: txP, rx: rxP, std: std, gen: gen,
						legacyOnRadio: !!(radioIdx >= 3 && bestIdx >= 0 && bestIdx <= 1),
						connected: finite(sta.connected_time) ? sta.connected_time : 0,
						inactive: finite(sta.inactive) ? sta.inactive : null,
						rxBytes: (hp.bytes && finite(hp.bytes.rx)) ? hp.bytes.rx : (sta.rx && num(sta.rx.bytes) || 0),
						txBytes: (hp.bytes && finite(hp.bytes.tx)) ? hp.bytes.tx : (sta.tx && num(sta.tx.bytes) || 0),
						txPackets: sta.tx ? num(sta.tx.packets) : 0,
						txRetries: sta.tx ? num(sta.tx.retries) : 0,
						txFailed: sta.tx ? num(sta.tx.failed) : 0,
						wmm: !!(hp.wmm || sta.wme), mfp: !!(hp.mfp || sta.mfp),
						rrm: !!(hp.rrm && hp.rrm.length), mbo: !!hp.mbo
					});
				});
			});

			let rxSum = 0, txSum = 0, hasR = false;
			radioIfs.forEach(function(ifn) {
				const rt = state.devRates[ifn];
				if (rt) { rxSum += rt.rx; txSum += rt.tx; hasR = true; }
			});
			state.radioRates[rn] = hasR ? { rx: rxSum, tx: txSum } : null;
			if (hasR)
				series.push(state.hist.net[rn] = state.hist.net[rn] || [], [ at, rxSum, txSum ], WINDOW_MS, HIST_MAX);

			radios.push({
				id: rn, band: band, bandLabel: BANDS[band].label, up: !!r.up, disabled: isDisabled(r.disabled),
				channel: chan, width: hm.width, gen: hm.gen, htmode: cfg.htmode || '',
				txpower: firstIw.txpower != null ? firstIw.txpower : (cfg.txpower != null ? +cfg.txpower : null),
				noise: noise, country: cfg.country || firstIw.country || '',
				spectrum: spectrumBand(band, chan, hm.width),
				ifnames: radioIfs, clients: rClients
			});
		});

		/* Physical Switch Ports */
		const portNames = Object.keys(devs).filter(function(k) { return /^(lan\d+|wan\d*)$/.test(k); }).sort(function(a, b) {
			if (a.indexOf('wan') === 0 && b.indexOf('wan') !== 0) return 1;
			if (b.indexOf('wan') === 0 && a.indexOf('wan') !== 0) return -1;
			return a.localeCompare(b, undefined, { numeric: true });
		});
		const ports = portNames.map(function(n) {
			const d = devs[n] || {}, st = d.statistics || {}, spM = d.speed ? String(d.speed).match(/^(\d+)([FH])?/) : null;
			return {
				name: n, label: n.toUpperCase(), up: !!d.carrier,
				mbps: spM ? +spM[1] : 0, speed: spM ? (spM[1] === '1000' ? '1 GbE' : spM[1] + 'M') : (d.carrier ? 'Link' : 'No link'),
				rxBytes: num(st.rx_bytes), txBytes: num(st.tx_bytes), rate: state.devRates[n] || null
			};
		});

		/* Unified Wired + Wireless Clients */
		const rawHints = raw.hints || {}, hints = {};
		Object.keys(rawHints).forEach(function(k) { const nm = normMac(k); if (nm) hints[nm] = rawHints[k]; });
		const leaseByMac = {};
		(raw.leases || []).forEach(function(l) {
			const m = normMac(l.macaddr);
			if (m) leaseByMac[m] = l;
		});
		const apByMac = {};
		apClientsRaw.forEach(function(c) { apByMac[c.mac] = c; });

		const staCounters = {};
		apClientsRaw.forEach(function(c) { staCounters[c.mac] = { rx: c.rxBytes, tx: c.txBytes }; });
		const sr = computeRates(state.staPrev, staCounters, at);
		state.staPrev = sr.next;
		if (Object.keys(sr.rates).length || !apClientsRaw.length) state.staRates = sr.rates;

		const brLan = devs['br-lan'];
		const clients = apClientsRaw.slice();
		Object.keys(hints).forEach(function(rawM) {
			const mac = normMac(rawM);
			if (!mac || apByMac[mac]) return;
			const h = hints[rawM] || {}, ips = (h.ipaddrs || []).concat(h.ip6addrs || []);
			const ls = leaseByMac[mac];
			if (!ls && !(h.ipaddrs && h.ipaddrs.length)) return;
			// Skip WAN gateway or router own MACs
			if (uplink && uplink.gateway && (h.ipaddrs || []).indexOf(uplink.gateway) >= 0) return;
			clients.push({
				mac: mac, band: 'wired', bandLabel: 'Ethernet', radio: 'lan',
				ssid: 'Wired LAN', ssidId: 'wired:lan', ifname: 'br-lan',
				signal: null, level: { bars: 4, level: 'ok', word: '1 Gbps FD' },
				rx: { rate: 1000000, mhz: null, std: 'Eth', label: '1 Gbit/s · Full Duplex' },
				tx: { rate: 1000000, mhz: null, std: 'Eth', label: '1 Gbit/s · Full Duplex' },
				std: 'Eth', gen: 'GbE', connected: 0, inactive: 0,
				rxBytes: 0, txBytes: 0, txPackets: 0, txRetries: 0, txFailed: 0
			});
		});

		clients.forEach(function(c) {
			const h = hints[c.mac] || {};
			const ls = leaseByMac[c.mac];
			const ips = [];
			if (ls && ls.ipaddr) ips.push(ls.ipaddr);
			(h.ipaddrs || []).forEach(function(ip) { if (ips.indexOf(ip) < 0) ips.push(ip); });
			const al = aliases[c.mac];
			const rdns = ips[0] && state.rdns[ips[0]] ? state.rdns[ips[0]] : '';
			const hintName = (h.name && h.name !== '?') ? h.name : '';
			const dhcpName = (ls && ls.hostname && ls.hostname !== '*') ? ls.hostname : '';
			c.alias = (al && al.name) ? al.name : '';
			c.name = c.alias || hintName || dhcpName || rdns || ips[0] || c.mac;
			c.nameSource = c.alias ? 'alias' : (hintName || dhcpName ? 'dhcp' : (rdns ? 'dns' : 'mac'));
			c.ips = ips;
			c.secondary = ips[0] || c.mac;
			c.isPrivate = (parseInt(c.mac.slice(0, 2), 16) & 2) === 2;
			c.icon = (al && al.icon) ? al.icon : guessIcon(c.name);
			c.exp = expScore(c);
			const hSeries = state.clientHist[c.mac] = state.clientHist[c.mac] || [];
			const rt = state.staRates[c.mac];
			series.push(hSeries, [ at, c.signal != null ? -c.signal : NaN, rt ? rt.tx : NaN, rt ? rt.rx : NaN ], 10 * 60 * 1000, 150);
		});

		/* Presence tracking */
		const pres = state.presence;
		const nextPresent = {}, isNew = {};
		clients.forEach(function(c) {
			nextPresent[c.mac] = c;
			pres.firstSeen[c.mac] = pres.firstSeen[c.mac] || at;
			if (pres.baseline && pres.baseline.indexOf(c.mac) < 0) isNew[c.mac] = true;
			c.isNew = !!isNew[c.mac];
			c.firstSeen = pres.firstSeen[c.mac];
		});
		Object.keys(pres.present).forEach(function(mac) {
			if (!nextPresent[mac]) pres.gone[mac] = { client: pres.present[mac], at: at };
		});
		Object.keys(pres.gone).forEach(function(mac) {
			if (nextPresent[mac] || (at - pres.gone[mac].at >= GONE_KEEP_MS)) delete pres.gone[mac];
		});
		pres.baseline = pres.baseline || Object.keys(nextPresent);
		pres.present = nextPresent;

		const goneList = Object.keys(pres.gone).map(function(k) { return pres.gone[k]; }).sort(function(a, b) { return b.at - a.at; });

		/* Persist 5-min history */
		const keepClients = {};
		Object.keys(state.clientHist).slice(0, 32).forEach(function(mac) {
			keepClients[mac] = state.clientHist[mac].slice(-60).filter(function(p) { return p.every(finite); });
		});
		writeStore({ net: state.hist.net, cpu: state.hist.cpu, mem: state.hist.mem, clients: keepClients });

		/* Top talkers */
		const talkers = [];
		let talkSum = 0;
		clients.forEach(function(c) {
			const r = state.staRates[c.mac];
			if (!r || !(r.rx + r.tx > 0)) return;
			const tot = r.rx + r.tx;
			talkSum += tot;
			talkers.push({ mac: c.mac, name: c.name, down: r.tx, up: r.rx, total: tot });
		});
		talkers.sort(function(a, b) { return b.total - a.total; });
		talkers.forEach(function(t) { t.share = talkSum > 0 ? t.total / talkSum : 0; });

		/* Health Checks */
		const health = [];
		if (!uplink)
			health.push({ id: 'uplink', level: 'err', title: 'Uplink', value: 'Down', reason: 'No active default route', page: [ 'admin', 'network', 'network' ] });
		else {
			const ur = state.uplinkRate;
			health.push({
				id: 'uplink', level: uplink.carrier === false ? 'err' : 'ok', title: 'Uplink',
				value: ur ? ('↓ ' + fmt.bits(ur.rx)) : 'Up',
				reason: ur ? ('↑ ' + fmt.bits(ur.tx)) : uplink.dev,
				drawer: [ 'uplink', 'uplink' ]
			});
		}
		if (state.cpu) {
			const cp = state.cpu.pct;
			health.push({
				id: 'cpu', level: cp >= 90 ? 'err' : cp >= 70 ? 'warn' : 'ok', title: 'CPU',
				value: cp.toFixed(0) + '%', reason: (tempC != null ? tempC.toFixed(1) + ' °C · ' : '') + state.cpu.cores.length + ' cores',
				drawer: [ 'device', 'device' ]
			});
		}
		if (memory) {
			health.push({
				id: 'mem', level: memory.usedPct >= 90 ? 'err' : memory.usedPct >= 80 ? 'warn' : 'ok', title: 'Memory',
				value: memory.availPct.toFixed(0) + '% free', reason: fmt.bytes(memory.available) + ' avail',
				drawer: [ 'device', 'device' ]
			});
		}
		const wifiClients = clients.filter(function(c) { return c.band !== 'wired'; });
		const weak = wifiClients.filter(function(c) { return c.signal != null && c.signal < WEAK_DBM; }).sort(function(a, b) { return a.signal - b.signal; })[0];
		if (weak)
			health.push({ id: 'wifi', level: 'warn', title: 'Wi-Fi', value: fmt.dbm(weak.signal), reason: weak.name + ' weak', drawer: [ 'client', weak.mac ] });
		else
			health.push({
				id: 'wifi', level: 'ok', title: 'Wi-Fi',
				value: radios.filter(function(r) { return r.up; }).length + ' up',
				reason: wifiClients.length + ' wireless',
				drawer: radios[0] ? [ 'radio', radios[0].id ] : null
			});

		if (raw.ag && typeof raw.ag.running === 'boolean')
			health.push({
				id: 'adguard', level: (raw.ag.running && raw.ag.protection) ? 'ok' : (raw.ag.running ? 'warn' : 'err'),
				title: 'AdGuard', value: raw.ag.running ? (raw.ag.protection ? 'Protected' : 'Paused') : 'Offline',
				reason: raw.ag.port ? (':' + raw.ag.port) : '',
				drawer: [ 'adguard', 'adguard' ]
			});
		if (raw.ts && raw.ts.installed)
			health.push({
				id: 'tailscale', level: raw.ts.running ? 'ok' : 'info',
				title: 'Tailscale', value: raw.ts.running ? (raw.ts.ip || 'Connected') : (raw.ts.state || 'Stopped'),
				reason: raw.ts.exit_node ? 'Exit Node' : 'Mesh',
				drawer: [ 'tailscale', 'tailscale' ]
			});

		/* Resolve rDNS quietly for IP-only clients */
		const unknownIps = [];
		clients.forEach(function(c) {
			if (c.nameSource === 'mac' && c.ips[0] && !(c.ips[0] in state.rdns) && unknownIps.length < 16)
				unknownIps.push(c.ips[0]);
		});
		if (unknownIps.length && !state.rdnsBusy && !state.rdnsOff) {
			state.rdnsBusy = true;
			unknownIps.forEach(function(ip) { state.rdns[ip] = ''; });
			L.resolveDefault(callRrdns(unknownIps, 1200, 100), {}).then(function(res) {
				Object.keys(res || {}).forEach(function(ip) { if (typeof res[ip] === 'string') state.rdns[ip] = res[ip]; });
			}).catch(function() { state.rdnsOff = true; }).finally(function() { state.rdnsBusy = false; });
		}

		const warnCount = health.filter(function(h) { return h.level === 'warn' || h.level === 'err'; }).length;
		const summaryLevel = health.some(function(h) { return h.level === 'err'; }) ? 'err' : (warnCount ? 'warn' : 'ok');

		return {
			device: {
				model: (state.board && state.board.model) || 'OpenWrt Router',
				hostname: (state.board && state.board.hostname) || 'OpenWrt',
				target: (state.board && state.board.release && state.board.release.target) || '',
				firmware: (state.board && state.board.release && state.board.release.description) || 'OpenWrt',
				kernel: (state.board && state.board.kernel) || '',
				uptime: info.uptime,
				localtime: info.localtime,
				load: Array.isArray(info.load) ? info.load : [ 0, 0, 0 ],
				tempC: tempC,
				memory: memory,
				storage: storage
			},
			uplink: uplink,
			staUplinks: staUplinks,
			radios: radios,
			ssids: ssids,
			ports: ports,
			brLan: brLan || null,
			clients: clients,
			gone: goneList,
			talkers: talkers.slice(0, 5),
			health: health,
			services: { ag: raw.ag || null, ts: raw.ts || null },
			summary: {
				level: summaryLevel,
				count: warnCount,
				headline: warnCount === 0 ? 'Everything looks healthy' : (warnCount === 1 ? '1 check needs attention' : warnCount + ' checks need attention')
			}
		};
	}
});
