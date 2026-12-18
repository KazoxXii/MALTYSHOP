// API Portfolio — réalisations affichées sur maltyprod.com
// GET    /api/portfolio          → liste publique des réalisations
// POST   /api/portfolio          → ajoute une réalisation
// DELETE /api/portfolio?id=…     → supprime une réalisation
//
// Écriture autorisée à :
//   1. une session admin (cookie admin_token) — le site ;
//   2. le jeton de service PORTFOLIO_TOKEN (Authorization: Bearer …) —
//      MALTY Pilotage, qui injecte ce jeton depuis son serveur local.
//      Le navigateur ne le voit jamais : il est lu dans un fichier local
//      sur le Mac et ajouté au moment du proxy.
const { sendTelegram } = require('./telegram');
const { setCors, verifyAdminToken, safeEqual, rGet, rSet } = require('./lib');

const KEY = 'portfolio:items';
const MAX_ITEMS = 30;

function isAdmin(req) {
  const cookies = req.headers.cookie || '';
  const m = cookies.match(/admin_token=([^;]+)/);
  return verifyAdminToken(m ? m[1] : null);
}

// Jeton de service : comparaison à durée constante, refusé si absent de la
// configuration (on ne devine jamais une clé vide).
function hasServiceToken(req) {
  const expected = process.env.PORTFOLIO_TOKEN || '';
  if (!expected) return false;
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(String(header));
  if (!match) return false;
  return safeEqual(match[1].trim(), expected);
}

function canWrite(req) {
  return isAdmin(req) || hasServiceToken(req);
}

async function notify(text) {
  try {
    await sendTelegram(text);
  } catch (e) { /* Telegram optionnel */ }
}

module.exports = async (req, res) => {
  setCors(req, res, { methods: 'GET, POST, DELETE, OPTIONS', credentials: true });
  if (req.method === 'OPTIONS') return res.status(200).end();

  const list = (await rGet(KEY)) || [];
  const items = Array.isArray(list) ? list : [];

  // ---- lecture publique ----
  if (req.method === 'GET') {
    return res.status(200).json({ items: items });
  }

  // ---- écriture : admin ou jeton de service ----
  if (!canWrite(req)) {
    return res.status(401).json({ error: 'Session administrateur requise' });
  }

  if (req.method === 'POST') {
    const { name, url, note } = req.body || {};
    const cleanName = String(name || '').trim().slice(0, 120);
    if (!cleanName) return res.status(400).json({ error: 'Nom du client requis' });

    const cleanUrl = String(url || '').trim().slice(0, 300);
    const cleanNote = String(note || '').trim().slice(0, 200);

    // même client déjà présent → mise à jour
    const existing = items.findIndex(
      (i) => String(i.name || '').toLowerCase() === cleanName.toLowerCase()
    );
    const item = {
      id: existing >= 0 ? items[existing].id : 'p' + Date.now().toString(36),
      name: cleanName,
      url: cleanUrl,
      note: cleanNote,
      date: new Date().toISOString()
    };
    if (existing >= 0) items[existing] = item;
    else {
      items.push(item);
      if (items.length > MAX_ITEMS) items.shift();
    }
    await rSet(KEY, items);

    await notify(
      'RÉALISATION ' + (existing >= 0 ? 'MISE À JOUR' : 'AJOUTÉE') + ' AU SITE\n\n' +
      cleanName + (cleanUrl ? '\n' + cleanUrl : '') +
      (cleanNote ? '\n' + cleanNote : '') +
      '\n' + new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })
    );
    return res.status(200).json({ ok: true, item: item });
  }

  if (req.method === 'DELETE') {
    const url = new URL(req.url, `https://${req.headers.host}`);
    const id = url.searchParams.get('id');
    if (!id) return res.status(400).json({ error: 'id requis' });
    const idx = items.findIndex((i) => i.id === id);
    if (idx < 0) return res.status(404).json({ error: 'Réalisation introuvable' });
    const removed = items.splice(idx, 1)[0];
    await rSet(KEY, items);

    await notify(
      'RÉALISATION SUPPRIMÉE DU SITE\n\n' +
      (removed.name || '') + (removed.url ? '\n' + removed.url : '') +
      '\n' + new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })
    );
    return res.status(200).json({ ok: true, removed: removed });
  }

  res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
  return res.status(405).json({ error: 'Méthode non autorisée' });
};
