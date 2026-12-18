// GET /api/sensors
// Membaca Datastream Blynk lewat HTTP API. Auth Token dibaca dari
// environment variable Vercel dan TIDAK PERNAH dikirim ke browser.

const config = require('../config.js');

const SERVER_RE = /^(?:[a-z0-9-]+\.)*blynk\.cloud$/i;
const PIN_RE = /^v\d{1,3}$/i;

class BlynkError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const MESSAGES = {
  NOT_CONFIGURED: 'Server dashboard belum dikonfigurasi dengan benar.',
  INVALID_TOKEN: 'Auth Token Blynk di server tidak valid.',
  BLYNK_UNREACHABLE: 'Server Blynk tidak dapat dihubungi.',
  BLYNK_REQUEST_ERROR: 'Blynk menolak permintaan. Periksa Virtual Pin / Datastream.',
  METHOD_NOT_ALLOWED: 'Metode tidak diizinkan.',
};

function send(res, status, body, cacheable) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  // Cache singkat di CDN Vercel: banyak pengunjung tidak membebani kuota Blynk.
  res.setHeader(
    'Cache-Control',
    cacheable ? 'public, max-age=0, s-maxage=5, stale-while-revalidate=5' : 'no-store'
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

function fail(res, status, code) {
  send(res, status, { ok: false, code, message: MESSAGES[code] || 'Terjadi kesalahan.' }, false);
}

async function blynkRequest(server, path, query, timeoutMs) {
  const url = `https://${server}/external/api/${path}?${query}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let status;
  let text;
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    status = r.status;
    text = await r.text();
  } catch (_) {
    // Pesan error asli sengaja tidak diteruskan (bisa memuat URL berisi token).
    throw new BlynkError('BLYNK_UNREACHABLE');
  } finally {
    clearTimeout(timer);
  }

  if (status >= 200 && status < 300) return text.trim();
  if (status >= 500 || status === 429) throw new BlynkError('BLYNK_UNREACHABLE');
  if (/token/i.test(text)) throw new BlynkError('INVALID_TOKEN');
  throw new BlynkError('BLYNK_REQUEST_ERROR');
}

// Blynk mengembalikan nilai polos (123), string ("123"), array (["123"])
// atau objek ({"v0":"123"}) tergantung versi. Semua ditangani di sini.
function parseValue(text, pin) {
  if (text === '' || text == null) return null;
  let v = text;
  try { v = JSON.parse(text); } catch (_) { /* nilai polos */ }
  if (Array.isArray(v)) v = v[0];
  if (v && typeof v === 'object') {
    if ('error' in v) return null;
    const key = Object.keys(v).find((k) => k.toLowerCase() === pin.toLowerCase());
    v = key ? v[key] : null;
    if (Array.isArray(v)) v = v[0];
  }
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function convert(cfg, raw) {
  if (raw == null) return null;
  const c = cfg.calibration;
  if (c && c.mode === 'dryWet' && c.dry !== c.wet) {
    return clamp(((c.dry - raw) / (c.dry - c.wet)) * 100, cfg.scale.min, cfg.scale.max);
  }
  if (c && c.mode === 'direct') return clamp(raw, cfg.scale.min, cfg.scale.max);
  return raw;
}

function buildLevels(cfg) {
  let from = cfg.scale.min;
  return cfg.levels.map((l) => {
    const to = l.max == null ? cfg.scale.max : Math.min(l.max, cfg.scale.max);
    const out = { key: l.key, label: l.label, text: l.text, from, to };
    from = to;
    return out;
  });
}

function pickLevel(levels, v) {
  return levels.find((l) => v <= l.to) || levels[levels.length - 1];
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return fail(res, 405, 'METHOD_NOT_ALLOWED');
  }

  const token = (process.env.BLYNK_AUTH_TOKEN || '').trim();
  const server = String(config.blynk.server || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');

  const ids = Object.keys(config.sensors);
  const pinsValid = ids.every((id) => PIN_RE.test(String(config.sensors[id].pin || '').trim()));

  if (!token || !SERVER_RE.test(server) || !pinsValid) {
    return fail(res, 503, 'NOT_CONFIGURED');
  }

  const enc = encodeURIComponent(token);
  const timeout = config.blynk.timeoutMs || 8000;

  const tasks = [
    blynkRequest(server, 'isHardwareConnected', `token=${enc}`, timeout),
    ...ids.map((id) => {
      const pin = String(config.sensors[id].pin).trim().toLowerCase();
      return blynkRequest(server, 'get', `token=${enc}&${pin}`, timeout);
    }),
  ];

  const results = await Promise.allSettled(tasks);

  // Semua permintaan gagal -> laporkan penyebab paling relevan.
  if (results.every((r) => r.status === 'rejected')) {
    const codes = results.map((r) => r.reason && r.reason.code);
    const code =
      codes.find((c) => c === 'INVALID_TOKEN') ||
      codes.find((c) => c === 'BLYNK_UNREACHABLE') ||
      codes[0] ||
      'BLYNK_UNREACHABLE';
    return fail(res, 502, code);
  }

  const [connRes, ...valRes] = results;
  const online = connRes.status === 'fulfilled' ? connRes.value === 'true' : null;

  const sensors = ids.map((id, i) => {
    const cfg = config.sensors[id];
    const pin = String(cfg.pin).trim().toUpperCase();
    const levels = buildLevels(cfg);
    const r = valRes[i];

    let rawValue = null;
    let error = null;
    if (r.status === 'fulfilled') rawValue = parseValue(r.value, pin);
    else error = (r.reason && r.reason.code) || 'BLYNK_UNREACHABLE';

    let value = convert(cfg, rawValue);
    if (value != null) {
      const f = 10 ** (cfg.decimals || 0);
      value = Math.round(value * f) / f;
    }
    const level = value == null ? null : pickLevel(levels, value);

    return {
      id,
      name: cfg.name,
      title: cfg.title,
      pin,
      unit: cfg.unit,
      decimals: cfg.decimals || 0,
      chart: cfg.chart || 'fixed',
      scale: cfg.scale,
      value,
      rawValue,
      level: level && { key: level.key, label: level.label, text: level.text },
      levels,
      note: cfg.note || null,
      error,
    };
  });

  return send(res, 200, { ok: true, fetchedAt: Date.now(), device: { online }, sensors }, true);
};
