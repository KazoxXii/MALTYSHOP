const nodemailer = require('nodemailer');
const { sendTelegram } = require('./telegram');

const transporter = nodemailer.createTransport({
  host: 'smtp-relay.brevo.com',
  port: 587,
  secure: false,
  auth: {
    user: process.env.BREVO_SMTP_LOGIN,
    pass: process.env.BREVO_SMTP_KEY
  }
});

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

async function saveRequest(reqData) {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const request = { id, ...reqData, status: 'pending', response: null, respondedAt: null };
  await redisSet('request:' + id, request);
  const listRaw = await redisGet('request:ids');
  const list = Array.isArray(listRaw) ? listRaw : [];
  list.unshift(id);
  await redisSet('request:ids', list);
  return request;
}

function devisEmailToMalty(data) {
  return `
  <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1a;color:#e0e8f0;padding:40px;border-radius:12px;">
    <div style="text-align:center;margin-bottom:32px;">
      <div style="background:#0066ff;width:60px;height:60px;border-radius:16px;display:inline-flex;align-items:center;justify-content:center;font-size:28px;font-weight:900;color:#fff;">M</div>
    </div>
    <h1 style="color:#0066ff;font-size:22px;text-align:center;margin-bottom:8px;">📦 Nouvelle demande de devis</h1>
    <p style="color:#6a8cba;text-align:center;margin-bottom:32px;">Un visiteur a rempli le formulaire du site.</p>
    <div style="background:#111f35;border:1px solid #1a2a4a;border-radius:12px;padding:24px;margin-bottom:24px;">
      <table style="width:100%;border-collapse:collapse;">
        <tr><td style="padding:8px 0;color:#6a8cba;font-size:13px;width:120px;">Nom</td><td style="padding:8px 0;font-weight:600;">${data.nom}</td></tr>
        <tr><td style="padding:8px 0;color:#6a8cba;font-size:13px;">Email</td><td style="padding:8px 0;"><a href="mailto:${data.email}" style="color:#0066ff;text-decoration:none;">${data.email}</a></td></tr>
        <tr><td style="padding:8px 0;color:#6a8cba;font-size:13px;">Téléphone</td><td style="padding:8px 0;">${data.telephone || 'Non précisé'}</td></tr>
        <tr><td style="padding:8px 0;color:#6a8cba;font-size:13px;">Ville / Secteur</td><td style="padding:8px 0;">${data.ville || 'Non précisé'}</td></tr>
        <tr><td style="padding:8px 0;color:#6a8cba;font-size:13px;">Pack</td><td style="padding:8px 0;font-weight:600;color:#0066ff;">${data.formule || 'Conseil / Pas encore décidé'}</td></tr>
      </table>
    </div>
    <div style="background:#0d1a2e;border-left:4px solid #f59e0b;padding:16px;border-radius:0 8px 8px 0;margin-bottom:24px;">
      <p style="margin:0;font-size:14px;color:#b0c4de;">💰 <strong style="color:#f59e0b;">Rappel :</strong> proposer un <strong style="color:#ffffff;">acompte de 50 %</strong> (Payment Link Stripe ou PayPal) — solde avant mise en ligne.</p>
    </div>
    <div style="text-align:center;">
      <a href="mailto:${data.email}?subject=Re: Votre demande de devis — MALTY" style="display:inline-block;background:#0066ff;color:#fff;padding:12px 28px;border-radius:10px;text-decoration:none;font-weight:600;font-size:14px;">Répondre au client</a>
    </div>
    <p style="color:#6a8cba;font-size:11px;text-align:center;margin-top:24px;">— MALTY</p>
  </div>`;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Méthode non autorisée' });
  }
  try {
    let data = req.body;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (e) { data = {}; }
    }
    data = data || {};

    if (!data.nom || !data.email) {
      return res.status(400).json({ error: 'Champs manquants' });
    }

    const now = new Date().toISOString();

    // 1. Enregistrement dans Redis → visible dans l'onglet Demandes du dashboard
    try {
      const msg = 'Pack: ' + (data.formule || 'Conseil') +
        ' | Tél: ' + (data.telephone || '—') +
        ' | Ville: ' + (data.ville || '—');
      await saveRequest({
        nom: data.nom,
        email: data.email,
        type: 'Demande de devis',
        site: data.ville || '',
        message: msg,
        date: now
      });
    } catch (e) {
      console.error('Redis save error:', e.message);
    }

    // 2. Email à MALTY via Brevo
    try {
      await transporter.sendMail({
        from: '"MALTY Site" <maltyz@outlook.fr>',
        to: 'maltyz@outlook.fr',
        replyTo: data.email,
        subject: `[Devis] ${data.nom} — ${data.formule || 'Conseil'}`,
        html: devisEmailToMalty(data)
      });
    } catch (e) {
      console.error('Email error:', e.message);
    }

    // 3. Notification Telegram
    try {
      await sendTelegram(
        `📦 NOUVELLE DEMANDE DE DEVIS\n\n` +
        `👤 Nom: ${data.nom}\n` +
        `📧 Email: ${data.email}\n` +
        `📞 Tel: ${data.telephone || '—'}\n` +
        `📍 Ville: ${data.ville || '—'}\n` +
        `🛍️ Pack: ${data.formule || 'Conseil / Pas encore décidé'}\n` +
        `💰 Rappel: acompte 50 % à proposer (Stripe/PayPal) — solde avant mise en ligne`
      );
    } catch (e) {
      console.error('Telegram error:', e.message);
    }

    return res.status(200).json({ ok: true, message: 'Demande envoyée' });
  } catch (err) {
    console.error('Devis API error:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
};
