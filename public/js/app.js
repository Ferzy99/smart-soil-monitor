/* SMART SOIL MONITOR - logika dashboard
 * Mengambil data dari /api/sensors (backend Vercel) setiap 10 detik.
 * Tidak ada token atau kunci rahasia di berkas ini. */
(() => {
  'use strict';

  /* ------------------------------------------------------------ konstanta */
  const REFRESH_MS = 10000;
  const FETCH_TIMEOUT_MS = 12000;
  const API_URL = '/api/sensors';
  const KEY_LAST = 'ssm.last.v1';
  const KEY_HIST = 'ssm.history.v1';
  const HIST_MAX_AGE = 6 * 3600 * 1000;
  const HIST_MAX_POINTS = 2200;
  const GAP_MS = 45000; // jeda lebih dari ini memutus garis grafik
  const RING_C = 2 * Math.PI * 52;
  const CORE_TOP = 4;
  const CORE_H = 132;

  /* --------------------------------------------------------------- helper */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  const fmtClock = (ts, withSec = true) => {
    const d = new Date(ts);
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + (withSec ? ':' + pad(d.getSeconds()) : '');
  };
  const fmtDate = (ts) => new Date(ts).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtNum = (v, dec = 0) =>
    v == null || Number.isNaN(v)
      ? '--'
      : Number(v).toLocaleString('id-ID', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: false });
  function fmtAgo(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 5) return 'baru saja';
    if (s < 60) return s + ' detik lalu';
    const m = Math.floor(s / 60);
    if (m < 60) return m + ' menit lalu';
    const h = Math.floor(m / 60);
    if (h < 24) return h + ' jam lalu';
    return Math.floor(h / 24) + ' hari lalu';
  }

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* penyimpanan penuh / diblokir */ } },
  };

  const ICONS = {
    soil: '<path d="M12 3s6 6.2 6 10.5a6 6 0 0 1-12 0C6 9.2 12 3 12 3z"/>',
    mq135: '<path d="M3 8h10a3 3 0 1 0-3-3"/><path d="M3 12h15a3 3 0 1 1-3 3"/><path d="M3 16h7"/>',
    default: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  };
  const ALERT_ICON = {
    bad: '<path d="M2 8.8a15 15 0 0 1 20 0"/><path d="M5 12.5a10 10 0 0 1 14 0"/><path d="M8.5 16a5 5 0 0 1 7 0"/><path d="M3 3l18 18"/>',
    warn: '<path d="M12 3l10 18H2L12 3z"/><path d="M12 10v5"/><path d="M12 18h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>',
  };

  const ERRORS = {
    OFFLINE: { lv: 'warn', title: 'Perangkat Anda sedang offline', text: 'Menampilkan data tersimpan terakhir. Dashboard akan menyambung kembali otomatis saat internet tersedia.' },
    NETWORK: { lv: 'warn', title: 'Server dashboard tidak dapat dihubungi', text: 'Periksa koneksi internet Anda. Data terakhir tetap ditampilkan dan pembaruan dicoba lagi otomatis.' },
    BLYNK_UNREACHABLE: { lv: 'bad', title: 'Koneksi ke Blynk terputus', text: 'Server Blynk tidak merespons. Data terakhir tetap ditampilkan dan pembaruan dicoba lagi tiap 10 detik.' },
    BLYNK_REQUEST_ERROR: { lv: 'bad', title: 'Blynk menolak permintaan', text: 'Virtual Pin atau Datastream kemungkinan tidak cocok. Pemilik dashboard perlu memeriksa pin di config.js.' },
    INVALID_TOKEN: { lv: 'bad', title: 'Dashboard belum terhubung ke Blynk', text: 'Auth Token di server tidak valid. Pemilik dashboard perlu memperbaiki BLYNK_AUTH_TOKEN di Vercel.' },
    NOT_CONFIGURED: { lv: 'bad', title: 'Dashboard belum dikonfigurasi', text: 'Auth Token atau pin belum diatur di server. Pemilik dashboard perlu mengisi Environment Variables di Vercel.' },
    DEFAULT: { lv: 'bad', title: 'Gagal mengambil data', text: 'Terjadi kesalahan tak terduga. Pembaruan dicoba lagi otomatis.' },
  };

  /* ---------------------------------------------------------------- state */
  const state = {
    data: null,
    history: {},
    range: 3600000,
    loading: false,
    timer: null,
    cycleStart: Date.now(),
    nextAt: 0,
    error: null,
    stale: false,
    sig: '',
    charts: {},
    installEvent: null,
  };

  /* -------------------------------------------------------------- riwayat */
  function loadHistory() {
    const raw = store.get(KEY_HIST);
    const out = {};
    const minT = Date.now() - HIST_MAX_AGE;
    if (raw && typeof raw === 'object') {
      for (const id of Object.keys(raw)) {
        if (Array.isArray(raw[id])) out[id] = raw[id].filter((p) => Array.isArray(p) && p[0] >= minT && Number.isFinite(p[1]));
      }
    }
    return out;
  }
  function recordHistory(body, isDuplicate) {
    if (isDuplicate || (body.device && body.device.online === false)) return;
    const t = body._receivedAt;
    const minT = t - HIST_MAX_AGE;
    for (const s of body.sensors) {
      if (s.value == null) continue;
      const arr = (state.history[s.id] = state.history[s.id] || []);
      arr.push([t, s.value]);
      while (arr.length && (arr[0][0] < minT || arr.length > HIST_MAX_POINTS)) arr.shift();
    }
    store.set(KEY_HIST, state.history);
  }
  const visiblePoints = (id) => {
    const from = Date.now() - state.range;
    return (state.history[id] || []).filter((p) => p[0] >= from);
  };

  /* --------------------------------------------------------- pengambilan */
  async function fetchData() {
    if (state.loading) return;
    clearTimeout(state.timer);
    state.loading = true;
    setBusy(true);

    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(API_URL, { cache: 'no-store', signal: ctrl.signal, headers: { Accept: 'application/json' } });
      let body = null;
      try { body = await res.json(); } catch (_) { /* bukan JSON */ }
      if (!res.ok || !body || !body.ok || !Array.isArray(body.sensors)) {
        const e = new Error('api');
        e.code = body && body.code ? body.code : 'DEFAULT';
        throw e;
      }
      onSuccess(body);
    } catch (err) {
      onFailure(err);
    } finally {
      clearTimeout(to);
      state.loading = false;
      setBusy(false);
      scheduleNext();
    }
  }

  function onSuccess(body) {
    const duplicate = state.data && state.data.fetchedAt === body.fetchedAt;
    body._receivedAt = Date.now();
    state.data = body;
    state.error = null;
    state.stale = false;
    recordHistory(body, duplicate);
    store.set(KEY_LAST, body);
    renderAll();
  }

  function onFailure(err) {
    let code = err && err.code;
    if (!code) code = err && err.name === 'AbortError' ? 'NETWORK' : 'NETWORK';
    if (!navigator.onLine) code = 'OFFLINE';
    state.error = { code };
    state.stale = true;
    renderAll();
  }

  function scheduleNext() {
    state.cycleStart = Date.now();
    state.nextAt = state.cycleStart + REFRESH_MS;
    clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      if (document.hidden) return; // dilanjutkan saat tab terlihat lagi
      fetchData();
    }, REFRESH_MS);
  }

  function setBusy(on) {
    const btn = $('#btnRefresh');
    btn.disabled = on;
    btn.classList.toggle('busy', on);
    $('#refreshBar').classList.toggle('busy', on);
  }

  /* --------------------------------------------------------------- render */
  function renderAll() {
    renderAlerts();
    renderStatus();
    renderSensors();
    renderCharts();
    renderGuide();
  }

  function renderAlerts() {
    const list = [];
    const d = state.data;
    if (state.error) {
      list.push(ERRORS[state.error.code] || ERRORS.DEFAULT);
    } else if (d) {
      if (d.device && d.device.online === false) {
        list.push({ lv: 'warn', title: 'ESP32 sedang offline', text: 'Nilai yang tampil adalah data terakhir yang tersimpan di Blynk. Periksa daya dan Wi-Fi ESP32.' });
      }
      d.sensors.forEach((s) => {
        if (s.error) list.push({ lv: 'warn', title: 'Pembacaan ' + s.name + ' gagal', text: 'Pin ' + s.pin + ' tidak dapat dibaca. Periksa Datastream di Blynk dan nomor pin di config.js.' });
        else if (s.value == null) list.push({ lv: 'info', title: s.name + ' belum punya data', text: 'Belum ada nilai pada pin ' + s.pin + '. Pastikan firmware ESP32 mengirim data ke pin ini.' });
      });
    }
    $('#alerts').innerHTML = list
      .map((a) => `<div class="alert lv-${a.lv}"><svg viewBox="0 0 24 24" aria-hidden="true">${ALERT_ICON[a.lv] || ALERT_ICON.info}</svg><div><b>${esc(a.title)}</b><span>${esc(a.text)}</span></div></div>`)
      .join('');
  }

  function setCell(id, lv, label, sub) {
    const cell = $('#' + id);
    cell.className = 'cell lv-' + lv;
    return cell;
  }

  function renderStatus() {
    const d = state.data;
    // ESP32
    let lv = 'idle', label = 'Memuat', sub = 'Menghubungi Blynk';
    if (state.error) {
      label = 'Tidak diketahui';
      sub = d ? 'Status terakhir: ' + (d.device.online ? 'online' : d.device.online === false ? 'offline' : 'tidak diketahui') : 'Belum ada data';
    } else if (d) {
      if (d.device.online === true) { lv = 'good'; label = 'Online'; sub = 'ESP32 terhubung ke Blynk'; }
      else if (d.device.online === false) { lv = 'bad'; label = 'Offline'; sub = 'ESP32 tidak terhubung ke Blynk'; }
      else { label = 'Tidak diketahui'; sub = 'Status perangkat tidak terbaca'; }
    }
    setCell('espCell', lv);
    $('#espLabel').textContent = label;
    $('#espSub').textContent = sub;

    // Koneksi Blynk
    let llv = 'idle', llabel = 'Memuat';
    if (state.error) { llv = 'bad'; llabel = 'Terputus'; }
    else if (d) { llv = 'good'; llabel = 'Terhubung'; }
    setCell('linkCell', llv);
    $('#linkLabel').textContent = llabel;

    // Pembaruan terakhir
    if (d && d._receivedAt) $('#lastTime').textContent = fmtClock(d._receivedAt);
    updateTicker();
  }

  function sensorSignature() {
    return state.data ? state.data.sensors.map((s) => s.id).join(',') : '';
  }

  /* ---------- kartu sensor */
  function coreSvg() {
    const ticks = [75, 50, 25].map((p) => {
      const y = CORE_TOP + (1 - p / 100) * CORE_H;
      return `<line class="core-tick" x1="8" x2="72" y1="${y}" y2="${y}"/><text class="core-label" x="70" y="${y - 2.5}" text-anchor="end">${p}</text>`;
    }).join('');
    return `<svg class="core" viewBox="0 0 80 140" role="img" aria-label="Penampang tanah dengan tinggi air sesuai kelembapan">
      <defs>
        <linearGradient id="soilGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="s1"/><stop offset="1" class="s2"/></linearGradient>
        <clipPath id="coreClip"><rect x="4" y="4" width="72" height="132" rx="18"/></clipPath>
      </defs>
      <g clip-path="url(#coreClip)">
        <rect x="4" y="4" width="72" height="132" fill="url(#soilGrad)"/>
        <circle class="core-pebble" cx="18" cy="38" r="4"/><circle class="core-pebble" cx="55" cy="26" r="3"/>
        <circle class="core-pebble" cx="32" cy="68" r="5"/><circle class="core-pebble" cx="62" cy="86" r="4"/>
        <circle class="core-pebble" cx="20" cy="108" r="3.5"/><circle class="core-pebble" cx="48" cy="120" r="5"/>
        <circle class="core-pebble" cx="66" cy="56" r="3"/>
        <g class="core-water" data-k="water" style="transform: translateY(140px)">
          <path d="M0 0 Q10 -5 20 0 T40 0 T60 0 T80 0 V150 H0 Z"/>
        </g>
        ${ticks}
      </g>
      <rect class="core-frame" x="4" y="4" width="72" height="132" rx="18"/>
    </svg>`;
  }

  function ringSvg(unit) {
    return `<div class="ring">
      <svg viewBox="0 0 120 120" aria-hidden="true"><circle class="ring-track" cx="60" cy="60" r="52"/><circle class="ring-arc" data-k="arc" cx="60" cy="60" r="52" stroke-dasharray="0 ${RING_C}"/></svg>
      <div class="ring-center"><span class="big" data-k="valueRing">--</span><span class="ring-unit">${esc(unit)}</span></div>
    </div>`;
  }

  function buildSensorCard(s) {
    const el = document.createElement('article');
    el.className = 'sensor lv-idle';
    el.dataset.sensor = s.id;
    const icon = ICONS[s.id] || ICONS.default;
    const visual = s.id === 'soil' ? coreSvg() : ringSvg(s.unit);
    const bigValue = s.id === 'soil' ? `<div class="big"><span data-k="value">--</span><small>${esc(s.unit)}</small></div>` : '';
    el.innerHTML = `
      <div class="card-head">
        <div class="chip" aria-hidden="true"><svg viewBox="0 0 24 24">${icon}</svg></div>
        <div class="card-title"><h2>${esc(s.name)}</h2><p>${esc(s.title)}</p></div>
        <span class="badge"><i></i><b data-k="badgeText">Memuat</b></span>
      </div>
      <div class="reading">
        ${visual}
        <div class="reading-info">
          ${bigValue}
          <h3 data-k="levelLabel">Memuat</h3>
          <p data-k="levelText"></p>
          <p class="tiny" data-k="meta"></p>
        </div>
      </div>
      <div class="scale">
        <div class="scale-track" data-k="segs"></div>
        <div class="scale-marker" data-k="marker" style="left:0%"></div>
        <div class="scale-ends"><span data-k="min"></span><span data-k="max"></span></div>
      </div>
      <p class="note" data-k="note" hidden></p>`;
    return el;
  }

  function updateSensorCard(s) {
    const card = $(`.sensor[data-sensor="${s.id}"]`);
    if (!card) return;
    const k = (name) => $(`[data-k="${name}"]`, card);
    const span = s.scale.max - s.scale.min || 1;
    const hasValue = s.value != null;
    const frac = hasValue ? clamp((s.value - s.scale.min) / span, 0, 1) : 0;
    const lvKey = s.level ? s.level.key : 'idle';

    card.className = 'sensor lv-' + lvKey + (state.stale ? ' stale' : '');

    const valueText = fmtNum(s.value, s.decimals);
    if (k('value')) k('value').textContent = valueText;
    if (k('valueRing')) k('valueRing').textContent = valueText;

    const arc = k('arc');
    if (arc) arc.setAttribute('stroke-dasharray', `${(frac * RING_C).toFixed(1)} ${RING_C.toFixed(1)}`);
    const water = k('water');
    if (water) water.style.transform = `translateY(${hasValue ? (CORE_TOP + (1 - frac) * CORE_H).toFixed(1) : 140}px)`;

    k('badgeText').textContent = s.level ? s.level.label : s.error ? 'Gagal dibaca' : 'Belum ada data';
    k('levelLabel').textContent = s.level ? s.level.label : s.error ? 'Pembacaan gagal' : 'Belum ada data';
    k('levelText').textContent = s.level ? s.level.text : s.error ? 'Pin ' + s.pin + ' tidak dapat dibaca dari Blynk.' : 'Menunggu kiriman data dari ESP32.';

    let meta = 'Virtual Pin ' + s.pin;
    if (hasValue && s.rawValue != null && s.rawValue !== s.value) meta += ', nilai mentah ' + fmtNum(s.rawValue, 0);
    k('meta').textContent = meta;

    // skala berwarna
    k('segs').innerHTML = s.levels
      .map((l) => {
        const on = hasValue && s.level && l.key === s.level.key && l.label === s.level.label ? ' on' : '';
        return `<span class="seg lv-${esc(l.key)}${on}" style="flex:${Math.max(l.to - l.from, 0.0001)}" title="${esc(l.label)}"></span>`;
      })
      .join('');
    k('marker').style.left = (frac * 100).toFixed(1) + '%';
    k('marker').hidden = !hasValue;
    k('min').textContent = fmtNum(s.scale.min, 0) + ' ' + s.unit;
    k('max').textContent = fmtNum(s.scale.max, 0) + ' ' + s.unit;

    const note = k('note');
    note.hidden = !s.note;
    note.textContent = s.note || '';
  }

  function renderSensors() {
    const d = state.data;
    if (!d) return;
    const host = $('#sensorGrid');
    const sig = sensorSignature();
    if (sig !== state.sig) {
      host.innerHTML = '';
      d.sensors.forEach((s) => host.appendChild(buildSensorCard(s)));
      state.charts = {};
      $('#chartGrid').innerHTML = '';
      state.sig = sig;
    }
    d.sensors.forEach(updateSensorCard);
  }

  /* ---------- grafik */
  const CHART_COLOR = { soil: '--c-soil', mq135: '--c-air' };

  function buildChartCard(s) {
    const el = document.createElement('article');
    el.className = 'chart-card';
    el.dataset.chart = s.id;
    el.innerHTML = `
      <div class="card-head">
        <div class="card-title"><h2>${esc(s.name)}</h2><p>${esc(s.title)}</p></div>
        <div class="chart-now"><b data-k="now">--</b><span>${esc(s.unit)}</span></div>
      </div>
      <div class="chart-wrap"><canvas role="img" aria-label="Grafik ${esc(s.name)}"></canvas><div class="tip" hidden></div></div>
      <div class="chart-stats">
        <div><span>Minimum</span><b data-k="min">--</b></div>
        <div><span>Rata-rata</span><b data-k="avg">--</b></div>
        <div><span>Maksimum</span><b data-k="max">--</b></div>
        <div><span>Titik data</span><b data-k="n">0</b></div>
      </div>`;
    const wrap = $('.chart-wrap', el);
    const chart = { el, wrap, canvas: $('canvas', wrap), tip: $('.tip', wrap), hover: null, sensor: s, touchTimer: null };

    const setHover = (e) => {
      clearTimeout(chart.touchTimer);
      chart.hover = e.clientX - wrap.getBoundingClientRect().left;
      drawChart(s.id);
    };
    const clearHover = (e) => {
      if (e && e.pointerType === 'touch') {
        clearTimeout(chart.touchTimer);
        chart.touchTimer = setTimeout(() => { chart.hover = null; drawChart(s.id); }, 1800);
      } else {
        chart.hover = null;
        drawChart(s.id);
      }
    };
    wrap.addEventListener('pointermove', setHover);
    wrap.addEventListener('pointerdown', setHover);
    wrap.addEventListener('pointerleave', clearHover);
    wrap.addEventListener('pointercancel', clearHover);

    state.charts[s.id] = chart;
    if ('ResizeObserver' in window) new ResizeObserver(() => requestAnimationFrame(() => drawChart(s.id))).observe(wrap);
    return el;
  }

  function niceTicks(min, max, n) {
    const span = max - min;
    if (!(span > 0)) return [min];
    const raw = span / n;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
    const out = [];
    for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) out.push(+v.toFixed(10));
    out.step = step;
    return out;
  }

  function rgba(hex, a) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  }

  function drawChart(id) {
    const c = state.charts[id];
    if (!c) return;
    const s = c.sensor;
    const W = c.wrap.clientWidth;
    const H = c.wrap.clientHeight;
    if (!W || !H) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const cv = c.canvas;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const css = getComputedStyle(document.documentElement);
    const col = (n) => css.getPropertyValue(n).trim();
    const font = '11px ' + (col('--sans') || 'sans-serif');
    const lineColor = col(CHART_COLOR[id] || '--accent');
    const muted = col('--muted');
    const grid = col('--grid');

    const pts = visiblePoints(id);
    const pad = { l: 46, r: 12, t: 12, b: 26 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;

    // rentang Y
    let y0 = s.scale.min;
    let y1 = s.scale.max;
    if (s.chart === 'auto' && pts.length) {
      let mn = Infinity, mx = -Infinity;
      for (const p of pts) { if (p[1] < mn) mn = p[1]; if (p[1] > mx) mx = p[1]; }
      const span = Math.max(mx - mn, (s.scale.max - s.scale.min) * 0.05);
      y0 = Math.max(s.scale.min, mn - span * 0.25);
      y1 = Math.min(s.scale.max, mx + span * 0.25);
      if (y1 - y0 < 1e-9) y1 = y0 + 1;
    }

    // rentang X
    const now = Date.now();
    let xa = now - 60000, xb = now;
    if (pts.length) {
      xa = Math.max(now - state.range, pts[0][0]);
      xb = Math.max(pts[pts.length - 1][0], xa + 30000);
    }
    const X = (t) => pad.l + ((t - xa) / (xb - xa)) * iw;
    const Y = (v) => pad.t + (1 - (v - y0) / (y1 - y0)) * ih;

    // pita level
    for (const l of s.levels) {
      const a = Math.max(l.from, y0), b = Math.min(l.to, y1);
      if (b > a) {
        ctx.fillStyle = rgba(col('--' + l.key), 0.07);
        ctx.fillRect(pad.l, Y(b), iw, Y(a) - Y(b));
      }
    }

    // grid + label Y
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    const ticks = niceTicks(y0, y1, 4);
    const dec = ticks.step && ticks.step < 1 ? 1 : 0;
    ctx.lineWidth = 1;
    for (const v of ticks) {
      const y = Math.round(Y(v)) + 0.5;
      ctx.strokeStyle = grid;
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
      ctx.fillStyle = muted;
      ctx.fillText(fmtNum(v, dec), pad.l - 8, y);
    }

    // label X
    ctx.textBaseline = 'alphabetic';
    const withSec = xb - xa < 600000;
    for (let i = 0; i < 4; i++) {
      const t = xa + ((xb - xa) * i) / 3;
      ctx.textAlign = i === 0 ? 'left' : i === 3 ? 'right' : 'center';
      ctx.fillStyle = muted;
      ctx.fillText(fmtClock(t, withSec), i === 0 ? pad.l : i === 3 ? W - pad.r : X(t), H - 8);
    }

    if (!pts.length) {
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = muted;
      ctx.fillText('Menunggu data pertama', pad.l + iw / 2, pad.t + ih / 2);
      c.tip.hidden = true;
      updateChartStats(id, pts);
      return;
    }

    // segmen (putus bila ada jeda panjang)
    const segs = [];
    let cur = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      if (pts[i][0] - pts[i - 1][0] > GAP_MS) { segs.push(cur); cur = []; }
      cur.push(pts[i]);
    }
    segs.push(cur);

    const grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + ih);
    grad.addColorStop(0, rgba(lineColor, 0.28));
    grad.addColorStop(1, rgba(lineColor, 0));
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const sg of segs) {
      if (sg.length < 2) continue;
      ctx.beginPath();
      sg.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1]))));
      ctx.lineTo(X(sg[sg.length - 1][0]), pad.t + ih);
      ctx.lineTo(X(sg[0][0]), pad.t + ih);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 2.2;
    for (const sg of segs) {
      if (sg.length < 2) continue;
      ctx.beginPath();
      sg.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1]))));
      ctx.stroke();
    }

    // titik terakhir
    const last = pts[pts.length - 1];
    ctx.fillStyle = rgba(lineColor, 0.25);
    ctx.beginPath(); ctx.arc(X(last[0]), Y(last[1]), 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = lineColor;
    ctx.beginPath(); ctx.arc(X(last[0]), Y(last[1]), 3.5, 0, Math.PI * 2); ctx.fill();

    // hover / sentuh
    if (c.hover != null) {
      let best = pts[0], bd = Infinity;
      for (const p of pts) {
        const d = Math.abs(X(p[0]) - c.hover);
        if (d < bd) { bd = d; best = p; }
      }
      const px = X(best[0]), py = Y(best[1]);
      ctx.strokeStyle = muted; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(px, pad.t); ctx.lineTo(px, pad.t + ih); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = col('--surface'); ctx.strokeStyle = lineColor; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      c.tip.innerHTML = `<b>${fmtNum(best[1], s.decimals)} ${esc(s.unit)}</b><br>${fmtClock(best[0])}`;
      c.tip.hidden = false;
      const tw = c.tip.offsetWidth || 90;
      c.tip.style.left = clamp(px - tw / 2, 2, W - tw - 2) + 'px';
    } else {
      c.tip.hidden = true;
    }
    updateChartStats(id, pts);
  }

  function updateChartStats(id, pts) {
    const c = state.charts[id];
    const s = c.sensor;
    const set = (k, v) => { $(`[data-k="${k}"]`, c.el).textContent = v; };
    if (!pts.length) { set('min', '--'); set('avg', '--'); set('max', '--'); set('n', '0'); return; }
    let mn = Infinity, mx = -Infinity, sum = 0;
    for (const p of pts) { if (p[1] < mn) mn = p[1]; if (p[1] > mx) mx = p[1]; sum += p[1]; }
    const dec = s.decimals;
    set('min', fmtNum(mn, dec));
    set('avg', fmtNum(sum / pts.length, dec));
    set('max', fmtNum(mx, dec));
    set('n', String(pts.length));
  }

  function renderCharts() {
    const d = state.data;
    if (!d) return;
    const host = $('#chartGrid');
    d.sensors.forEach((s) => {
      if (!state.charts[s.id]) host.appendChild(buildChartCard(s));
      else state.charts[s.id].sensor = s;
      const c = state.charts[s.id];
      $('[data-k="now"]', c.el).textContent = fmtNum(s.value, s.decimals);
    });
    drawAllCharts();
  }
  const drawAllCharts = () => Object.keys(state.charts).forEach(drawChart);

  /* ---------- panduan */
  function renderGuide() {
    const d = state.data;
    if (!d) return;
    $('#guideGrid').innerHTML = d.sensors
      .map((s) => {
        const items = s.levels
          .map((l) => {
            const cur = s.level && s.level.label === l.label ? ' current' : '';
            return `<li class="lv-${esc(l.key)}${cur}"><div><b>${esc(l.label)}</b><small>${fmtNum(l.from, 0)} sampai ${fmtNum(l.to, 0)} ${esc(s.unit)}</small><span>${esc(l.text)}</span></div></li>`;
          })
          .join('');
        return `<article class="guide-card"><h3>${esc(s.name)}: ${esc(s.title)}</h3><ul class="levels">${items}</ul>${s.note ? `<p class="note" style="margin-top:12px">${esc(s.note)}</p>` : ''}</article>`;
      })
      .join('');
  }

  /* ------------------------------------------------------ ticker 4x/detik */
  function updateTicker() {
    const now = Date.now();
    const bar = $('#refreshBar span');
    if (!state.loading) bar.style.transform = `scaleX(${clamp((now - state.cycleStart) / REFRESH_MS, 0, 1)})`;

    const d = state.data;
    if (d && d._receivedAt) {
      const ago = fmtAgo(now - d._receivedAt);
      $('#lastSub').textContent = state.error
        ? 'Pembaruan gagal. Data diambil ' + ago
        : fmtDate(d._receivedAt) + ', ' + ago;
    }
    let linkSub;
    if (state.loading) linkSub = 'Mengambil data terbaru';
    else if (document.hidden) linkSub = 'Dijeda saat tab tidak terlihat';
    else linkSub = 'Diperbarui otomatis tiap 10 detik, berikutnya ' + Math.max(0, Math.ceil((state.nextAt - now) / 1000)) + ' detik';
    $('#linkSub').textContent = linkSub;
  }

  /* ----------------------------------------------------------------- PWA */
  const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  function setupInstall() {
    const btn = $('#btnInstall');
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.installEvent = e;
      if (!isStandalone()) btn.hidden = false;
    });
    btn.addEventListener('click', async () => {
      const ev = state.installEvent;
      if (!ev) return;
      ev.prompt();
      try { await ev.userChoice; } catch (_) { /* diabaikan */ }
      state.installEvent = null;
      btn.hidden = true;
    });
    window.addEventListener('appinstalled', () => { btn.hidden = true; });
    if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !isStandalone()) $('#iosHint').hidden = false;

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
    }
  }

  /* ----------------------------------------------------------------- init */
  function init() {
    state.history = loadHistory();

    const last = store.get(KEY_LAST);
    if (last && Array.isArray(last.sensors) && last._receivedAt) {
      state.data = last;
      state.stale = true;
      renderAll();
    }

    $('#btnRefresh').addEventListener('click', fetchData);
    $('#btnTheme').addEventListener('click', () => {
      if (window.ssmTheme) window.ssmTheme.toggle();
      drawAllCharts();
    });
    $$('.tabs button').forEach((b) =>
      b.addEventListener('click', () => {
        state.range = Number(b.dataset.range);
        $$('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
        drawAllCharts();
      })
    );

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Date.now() - state.cycleStart >= REFRESH_MS) fetchData();
    });
    window.addEventListener('online', fetchData);
    window.addEventListener('offline', () => onFailure({ code: 'OFFLINE' }));
    window.matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => setTimeout(drawAllCharts, 50));

    setupInstall();
    setInterval(updateTicker, 250);
    setInterval(drawAllCharts, 30000); // menggeser sumbu waktu saat data tidak berubah
    fetchData();
  }

  init();
})();
