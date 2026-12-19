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
    <h1 style="color:#0066ff;font-size:22px;text-align:center;margin-bottom:8px;"><svg width="14" height="14" viewBox="0 0 14 14" style="vertical-align:-2px" fill="#0036b4"><path d="M7 1l1.8 3.6 4 .6-2.9 2.8.7 4L7 10.1 3.4 12l.7-4L1.2 5.2l4-.6z"/></svg> Nouvelle demande de devis</h1>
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
    <div style="text-align:center;">
      <a href="mailto:${data.email}?subject=Re: Votre demande de devis — MALTY" style="display:inline-block;background:#0066ff;color:#fff;padding:12px 28px;border-radius:10px;text-decoration:none;font-weight:600;font-size:14px;">Répondre au client</a>
    </div>
    <p style="color:#6a8cba;font-size:11px;text-align:center;margin-top:24px;">— MALTY</p>
  </div>`;
}


function confirmationClientHtml(prenom, formule) {
  const esc = (v) => String(v || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const p = (t) => `<p style="margin:0 0 16px;font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.65;color:#1d1c18">${t}</p>`;
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f4f1ea">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ea"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fff;border:1px solid #e4dfd3;border-radius:10px">
<tr><td style="padding:24px 32px 18px;border-bottom:4px solid #0036b4"><div style="font-family:Helvetica,Arial,sans-serif;font-size:22px;font-weight:700;letter-spacing:.16em;color:#062e8f">MALTY</div><div style="font-family:Helvetica,Arial,sans-serif;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#6b6558;margin-top:4px">Création de sites web · Grenoble</div></td></tr>
<tr><td style="padding:30px 32px">
${p('Bonjour ' + esc(prenom) + ',')}
${p('Merci pour votre demande' + (formule ? ' (<strong>' + esc(formule) + '</strong>)' : '') + '. Je l\'ai bien reçue et je vous réponds <strong>sous 24 h</strong> (jours ouvrés) avec une proposition adaptée.')}
${p('Vous pouvez répondre directement à cet email pour ajouter des précisions, des exemples de sites que vous aimez ou votre logo.')}
${p('À très vite,<br><strong>Malty</strong><br><span style="color:#6b6558">Créateur de sites web à Grenoble · <a href="https://www.maltyprod.com" style="color:#0036b4;text-decoration:none">maltyprod.com</a></span>')}
</td></tr></table></td></tr></table></body></html>`;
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
        from: '"MALTY Site" <contact@maltyprod.com>',
        to: 'maltyz@outlook.fr',
        replyTo: data.email,
        subject: `[Devis] ${data.nom} — ${data.formule || 'Conseil'}`,
        html: devisEmailToMalty(data)
      });
    } catch (e) {
      console.error('Email error:', e.message);
    }

    // 2 bis. Accusé de réception au client (il sait que sa demande est bien arrivée)
    try {
      const prenom = String(data.nom).split(' ')[0];
      await transporter.sendMail({
        from: '"MALTY" <contact@maltyprod.com>',
        to: data.email,
        replyTo: 'contact@maltyprod.com',
        subject: 'Votre demande de devis est bien reçue — MALTY',
        text: `Bonjour ${prenom},\n\nMerci pour votre demande${data.formule ? ' (' + data.formule + ')' : ''}. Je l'ai bien reçue et je vous réponds sous 24 h (jours ouvrés) avec une proposition adaptée.\n\nVous pouvez répondre directement à cet email pour ajouter des précisions, des exemples de sites que vous aimez ou votre logo.\n\nÀ très vite,\nMalty\nCréateur de sites web à Grenoble\nhttps://www.maltyprod.com`,
        html: confirmationClientHtml(prenom, data.formule)
      });
    } catch (e) {
      console.error('Confirmation client error:', e.message);
    }

    // 3. Notification Telegram
    try {
      await sendTelegram(
        `NOUVELLE DEMANDE DE DEVIS\n\n` +
        `Nom: ${data.nom}\n` +
        `Email: ${data.email}\n` +
        `Tel: ${data.telephone || '—'}\n` +
        `Ville: ${data.ville || '—'}\n` +
        `Pack: ${data.formule || 'Conseil / Pas encore décidé'}`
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
