// GET /api/health - cek konfigurasi tanpa membuka token.
const config = require('../config.js');

module.exports = function handler(req, res) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(
    JSON.stringify({
      ok: true,
      tokenConfigured: Boolean((process.env.BLYNK_AUTH_TOKEN || '').trim()),
      server: config.blynk.server,
      pins: Object.fromEntries(
        Object.entries(config.sensors).map(([id, s]) => [id, String(s.pin).toUpperCase()])
      ),
    })
  );
};
