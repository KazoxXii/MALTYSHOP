// API Portfolio — réalisations affichées sur maltyprod.com
// GET  /api/portfolio          → liste publique des réalisations ajoutées
// POST /api/portfolio          → ajoute une réalisation (admin seulement, cookie admin_token)
// DELETE /api/portfolio?id=…   → supprime une réalisation (admin seulement)
const { sendTelegram } = require('./telegram');

function getRedis() {
  let url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url) url = url.replace(/\/+$/, '');
  return { url, token };
}

async function redisGet(key) {
  const { url, token } = getRedis();
  if (!url || !token) return null;
  try {
    const res = await fetch(url + '/get/' + encodeURIComponent(key), {
      headers: { Authorization: 'Bearer ' + token }
    });
    const data = await res.json();
    if (data.result === null || data.result === undefined) return null;
    if (typeof data.result === 'string') {
      try { return JSON.parse(data.result); } catch (e) { return data.result; }
    }
    return data.result;
  } catch (e) { return null; }
}

async function redisSet(key, value) {
  const { url, token } = getRedis();
  if (!url || !token) return null;
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  try {
    const res = await fetch(url + '/set/' + encodeURIComponent(key), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'text/plain' },
      body: serialized
    });
    return await res.json();
  } catch (e) { return null; }
}

async function redisDel(key) {
  const { url, token } = getRedis();
  if (!url || !token) return null;
  try {
    await fetch(url + '/del/' + encodeURIComponent(key), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: '{}'
    });
  } catch (e) {}
}

const JWT_SECRET = process.env.JWT_SECRET || '';

// Même jeton admin que api/admin.js (signature HMAC identique)
function verifyToken(token) {
  if (!token || !JWT_SECRET) return false;
  try {
    const [data, signature] = token.split('.');
    if (!data || !signature) return false;
    const expectedSig = require('crypto').createHmac('sha256', JWT_SECRET).update(data).digest('hex');
    if (expectedSig.length !== signature.length) return false;
    if (!require('crypto').timingSafeEqual(Buffer.from(expectedSig), Buffer.from(signature))) return false;
    const payload = JSON.parse(Buffer.from(data, 'base64').toString());
    if (!payload.authenticated || Date.now() > payload.expires) return false;
    return true;
  } catch (err) {
    return false;
  }
}

function isAdmin(req) {
  const cookies = req.headers.cookie || '';
  const m = cookies.match(/admin_token=([^;]+)/);
  return verifyToken(m ? m[1] : null);
}

const KEY = 'portfolio:items';
const MAX_ITEMS = 30;

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', 'https://maltyshop.vercel.app');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const items = (await redisGet(KEY)) || [];
  const list = Array.isArray(items) ? items : [];

  // ---- lecture publique ----
  if (req.method === 'GET') {
    return res.status(200).json({ items: list });
  }

  // ---- écriture : admin uniquement ----
  if (!isAdmin(req)) {
    return res.status(401).json({ error: 'Session administrateur requise' });
  }

  if (req.method === 'POST') {
    const { name, url, note } = req.body || {};
    const cleanName = String(name || '').trim().slice(0, 120);
    if (!cleanName) return res.status(400).json({ error: 'Nom du client requis' });

    // doublon : même client déjà présent → on met à jour
    const cleanUrl = String(url || '').trim().slice(0, 300);
    const cleanNote = String(note || '').trim().slice(0, 200);
    const existing = list.findIndex(
      (i) => String(i.name || '').toLowerCase() === cleanName.toLowerCase()
    );
    const item = {
      id: existing >= 0 ? list[existing].id : 'p' + Date.now().toString(36),
      name: cleanName,
      url: cleanUrl,
      note: cleanNote,
      date: new Date().toISOString()
    };
    if (existing >= 0) list[existing] = item;
    else {
      list.push(item);
      if (list.length > MAX_ITEMS) list.shift();
    }
    await redisSet(KEY, list);
    try {
      await sendTelegram(
        '🌐 RÉALISATION AJOUTÉE AU SITE\n\n' +
        cleanName + (cleanUrl ? '\n' + cleanUrl : '') +
        (cleanNote ? '\n' + cleanNote : '') +
        '\n' + new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })
      );
    } catch (e) { /* Telegram optionnel */ }
    return res.status(200).json({ ok: true, item });
  }

  if (req.method === 'DELETE') {
    const url = new URL(req.url, `https://${req.headers.host}`);
    const id = url.searchParams.get('id');
    if (!id) return res.status(400).json({ error: 'id requis' });
    const idx = list.findIndex((i) => i.id === id);
    if (idx < 0) return res.status(404).json({ error: 'Réalisation introuvable' });
    const removed = list.splice(idx, 1)[0];
    await redisSet(KEY, list);
    return res.status(200).json({ ok: true, removed });
  }

  res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
  return res.status(405).json({ error: 'Méthode non autorisée' });
};
