// Socle partagé de l'API — voir api/lib/
const crypto = require('crypto');
const { assertConfigured, rGet, rSet, rDel, rSetEx, setCors, sendEmail, hashPassword, verifyPassword, needsMigration } = require('./lib');

// Mots de passe : scrypt avec sel, migration automatique des anciens hashes.

async function sendVerifyEmail(to, code) {
  const html = `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1a;color:#e0e8f0;padding:0;border-radius:16px;overflow:hidden;border:1px solid #1a2a4a;">
    <div style="background:linear-gradient(135deg,#0066ff,#0044cc);padding:40px;text-align:center;">
      <div style="font-size:48px;margin-bottom:12px;">★</div>
      <h1 style="color:#ffffff;font-size:26px;margin:0;font-weight:700;">Vérifiez votre email</h1>
      <p style="color:rgba(255,255,255,0.8);font-size:14px;margin:8px 0 0;">Code de confirmation MALTY</p>
    </div>
    <div style="padding:32px 40px;text-align:center;">
      <p style="font-size:15px;color:#b0c4de;margin:0 0 24px;">Voici votre code de vérification :</p>
      <div style="background:#111f35;border:2px dashed #0066ff;border-radius:16px;padding:24px;margin-bottom:24px;">
        <p style="font-size:42px;font-weight:900;color:#0066ff;letter-spacing:12px;margin:0;font-family:monospace;">${code}</p>
      </div>
      <p style="font-size:14px;color:#6a8cba;margin:0 0 16px;">Ce code expire dans <strong style="color:#e0e8f0;">10 minutes</strong>.</p>
      <p style="font-size:13px;color:#4a6a8a;">Si vous n'avez pas créé de compte, ignorez cet email.</p>
    </div>
    <div style="background:#0d1525;padding:20px 40px;text-align:center;border-top:1px solid #1a2a4a;">
      <p style="margin:0;font-size:13px;color:#4a6a8a;">— L'équipe MALTY</p>
      <p style="margin:4px 0 0;font-size:11px;color:#3a5a7a;">maltyprod.com</p>
    </div>
  </div>`;
  return await sendEmail(to, '[MALTY] Code de vérification — ' + code, html);
}

function genCode() { return Math.floor(100000 + Math.random() * 900000).toString(); }

// Codes a 6 chiffres : 5 essais maximum, fenetre de 10 minutes non prolongee.
const VERIFY_TTL = 600;
const MAX_CODE_ATTEMPTS = 5;

function expiresAt() { return Math.floor(Date.now() / 1000) + VERIFY_TTL; }

function remainingTtl(payload) {
  var left = (payload && payload.expiresAt) ? payload.expiresAt - Math.floor(Date.now() / 1000) : VERIFY_TTL;
  return left < 30 ? 30 : left;
}

// Compteur d'essais partage par verify-email et reset-password.
// Retourne { ok:true } si le code est bon, sinon { ok:false, status, error }.
async function checkCode(key, payload, code) {
  if (!payload) return { ok: false, status: 400, error: 'Code expiré. Recommencez.' };
  if (payload.code !== code) {
    var attempts = (payload.attempts || 0) + 1;
    if (attempts >= MAX_CODE_ATTEMPTS) {
      await rDel(key);
      return { ok: false, status: 429, error: 'Trop d\'essais. Recommencez depuis le début.' };
    }
    payload.attempts = attempts;
    await rSetEx(key, payload, remainingTtl(payload));
    return { ok: false, status: 400, error: 'Code incorrect' };
  }
  return { ok: true };
}

async function notify(msg) {
  const BOT = process.env.TELEGRAM_BOT_TOKEN;
  const CHAT = process.env.TELEGRAM_CHAT_ID;
  if (!BOT || !CHAT) return;
  try {
    await fetch('https://api.telegram.org/bot' + BOT + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ chat_id: CHAT, text: msg })
    });
  } catch(e) {}
}

function genToken() { return crypto.randomBytes(32).toString('hex'); }

module.exports = async function handler(req, res) {
  setCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  assertConfigured();

  const b = req.body || {};
  const action = b.action;
  const email = b.email;
  const password = b.password;
  const token = b.token; // session envoyee par le navigateur (check / updateProfile / changePassword)
  const nom = b.nom;
  const phone = b.phone;
  const ip = req.headers['x-forwarded-for'] || 'Inconnu';
  const now = new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });

  // REGISTER — Step 1: Send verification code
  if (action === 'register') {
    if (!email || !password || !nom) {
      return res.status(400).json({ error: 'Champs manquants' });
    }
    var em = email.toLowerCase();
    var exists = await rGet('user:' + em);
    if (exists) {
      return res.status(409).json({ error: 'Un compte existe deja avec cet email' });
    }
    var code = genCode();
    var pendingUser = { nom: nom, email: em, phone: phone || '', password: hashPassword(password), createdAt: new Date().toISOString() };
    await rSetEx('verify:' + em, { code: code, user: pendingUser, attempts: 0, expiresAt: expiresAt() }, VERIFY_TTL);

    var emailResult = await sendVerifyEmail(em, code);
    if (!emailResult || emailResult.ok !== true) {
      await rDel('verify:' + em);
      notify('ECHEC D ENVOI EMAIL INSCRIPTION\n\nEmail: ' + em + '\nErreur: ' + ((emailResult && emailResult.error) || 'inconnue') + '\nDate: ' + now);
      return res.status(502).json({ error: 'L\'email de vérification n\'a pas pu être envoyé. Réessayez dans quelques minutes.' });
    }

    notify('NOUVELLE INSCRIPTION EN ATTENTE\n\nNom: ' + nom + '\nEmail: ' + em + '\nTel: ' + (phone || 'N/A') + '\nDate: ' + now + '\nIP: ' + ip);

    return res.status(200).json({ ok: true, step: 'verify', email: em, message: 'Code envoyé par email' });
  }

  // VERIFY EMAIL — Step 2: Confirm code and create account
  if (action === 'verify-email') {
    if (!email || !b.code) {
      return res.status(400).json({ error: 'Code requis' });
    }
    var em = email.toLowerCase();
    var pending = await rGet('verify:' + em);
    var verdict = await checkCode('verify:' + em, pending, b.code);
    if (!verdict.ok) return res.status(verdict.status).json({ error: verdict.error });

    var u = pending.user;
    var tk = genToken();
    u.token = tk;
    await rSet('user:' + em, u);
    await rDel('verify:' + em);

    var listRaw = await rGet('user:emails');
    var list = Array.isArray(listRaw) ? listRaw : [];
    if (list.indexOf(em) === -1) { list.push(em); await rSet('user:emails', list); }

    notify('✓ COMPTE VALIDÉ\n\nNom: ' + u.nom + '\nEmail: ' + em + '\nDate: ' + now);

    return res.status(200).json({ ok: true, token: tk, user: { nom: u.nom, email: u.email, phone: u.phone } });
  }

  // RESEND CODE
  if (action === 'resend-code') {
    if (!email) {
      return res.status(400).json({ error: 'Email requis' });
    }
    var em = email.toLowerCase();
    var pending = await rGet('verify:' + em);
    if (!pending) {
      return res.status(400).json({ error: 'Aucun code en attente. Recommencez l\'inscription.' });
    }
    var code = genCode();
    pending.code = code;
    pending.attempts = 0;
    pending.expiresAt = expiresAt();
    await rSetEx('verify:' + em, pending, VERIFY_TTL);

    var emailResult = await sendVerifyEmail(em, code);
    if (!emailResult || emailResult.ok !== true) {
      notify('ECHEC RENVOI CODE INSCRIPTION\n\nEmail: ' + em + '\nErreur: ' + ((emailResult && emailResult.error) || 'inconnue') + '\nDate: ' + now);
      return res.status(502).json({ error: 'L\'email n\'a pas pu être envoyé. Réessayez dans quelques minutes.' });
    }

    return res.status(200).json({ ok: true, message: 'Nouveau code envoyé' });
  }

  // LOGIN
  if (action === 'login') {
    if (!email || !password) {
      return res.status(400).json({ error: 'Email et mot de passe requis' });
    }
    var em = email.toLowerCase();
    var u = await rGet('user:' + em);
    if (!u || !verifyPassword(password, u.password)) {
      return res.status(401).json({ error: 'Email ou mot de passe incorrect' });
    }
    var tk = genToken();
    u.token = tk;
    // Migration silencieuse des anciens hashes SHA-256 vers scrypt
    if (needsMigration(u.password)) u.password = hashPassword(password);
    await rSet('user:' + em, u);

    notify('CONNEXION\n\nNom: ' + u.nom + '\nEmail: ' + em + '\nDate: ' + now + '\nIP: ' + ip);

    return res.status(200).json({ ok: true, token: tk, user: { nom: u.nom, email: u.email, phone: u.phone, plan: u.plan } });
  }

  // CHECK
  if (action === 'check') {
    if (!email || !token) {
      return res.status(400).json({ error: 'Token requis' });
    }
    var em = email.toLowerCase();
    var u = await rGet('user:' + em);
    if (!u || u.token !== token) {
      return res.status(401).json({ error: 'Token invalide' });
    }
    return res.status(200).json({ ok: true, user: { nom: u.nom, email: u.email, phone: u.phone, plan: u.plan } });
  }

  // LOGOUT
  if (action === 'logout') {
    if (email) {
      var em = email.toLowerCase();
      var u = await rGet('user:' + em);
      if (u) { u.token = null; await rSet('user:' + em, u); }
    }
    return res.status(200).json({ ok: true });
  }

  // UPDATE PROFILE
  if (action === 'updateProfile') {
    if (!email || !token || !b.newNom || !b.newEmail) {
      return res.status(400).json({ error: 'Champs manquants' });
    }
    var em = email.toLowerCase();
    var u = await rGet('user:' + em);
    if (!u || u.token !== token) {
      return res.status(401).json({ error: 'Non autorise' });
    }
    var newEm = b.newEmail.toLowerCase();
    var newNom = b.newNom;
    var newPhone = b.newPhone || '';

    if (newEm !== em) {
      var exists = await rGet('user:' + newEm);
      if (exists) return res.status(409).json({ error: 'Cet email est deja utilise' });
      u.nom = newNom; u.email = newEm; u.phone = newPhone;
      await rSet('user:' + newEm, u);
      await rDel('user:' + em);
      var listRaw = await rGet('user:emails');
      var list = Array.isArray(listRaw) ? listRaw : [];
      var idx = list.indexOf(em);
      if (idx !== -1) list.splice(idx, 1);
      if (list.indexOf(newEm) === -1) list.push(newEm);
      await rSet('user:emails', list);
      var ntk = genToken(); u.token = ntk;
      await rSet('user:' + newEm, u);
      return res.status(200).json({ ok: true, token: ntk, user: { nom: newNom, email: newEm, phone: newPhone } });
    }

    u.nom = newNom; u.phone = newPhone;
    await rSet('user:' + em, u);
    return res.status(200).json({ ok: true, user: { nom: newNom, email: em, phone: newPhone } });
  }

  // CHANGE PASSWORD
  if (action === 'changePassword') {
    if (!email || !token || !b.oldPassword || !b.newPassword) {
      return res.status(400).json({ error: 'Champs manquants' });
    }
    var em = email.toLowerCase();
    var u = await rGet('user:' + em);
    if (!u || u.token !== token) return res.status(401).json({ error: 'Non autorise' });
    if (!verifyPassword(b.oldPassword, u.password)) return res.status(401).json({ error: 'Mot de passe actuel incorrect' });
    if (b.newPassword.length < 6) return res.status(400).json({ error: 'Minimum 6 caracteres' });
    u.password = hashPassword(b.newPassword);
    await rSet('user:' + em, u);
    notify('MOT DE PASSE CHANGÉ\n\nNom: ' + u.nom + '\nEmail: ' + em + '\nDate: ' + now);
    return res.status(200).json({ ok: true });
  }

  // FORGOT PASSWORD — Send reset code
  if (action === 'forgot-password') {
    if (!email) {
      return res.status(400).json({ error: 'Email requis' });
    }
    var em = email.toLowerCase();
    var u = await rGet('user:' + em);
    if (!u) {
      return res.status(200).json({ ok: true, message: 'Si cet email existe, un code de réinitialisation a été envoyé.' });
    }
    var code = genCode();
    await rSetEx('reset:' + em, { code: code, email: em, attempts: 0, expiresAt: expiresAt() }, VERIFY_TTL);

    var html = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1a;color:#e0e8f0;padding:0;border-radius:16px;overflow:hidden;border:1px solid #1a2a4a;">
      <div style="background:linear-gradient(135deg,#0066ff,#0044cc);padding:40px;text-align:center;">
        <div style="font-size:48px;margin-bottom:12px;">★</div>
        <h1 style="color:#ffffff;font-size:26px;margin:0;font-weight:700;">Réinitialisation</h1>
        <p style="color:rgba(255,255,255,0.8);font-size:14px;margin:8px 0 0;">Code de réinitialisation MALTY</p>
      </div>
      <div style="padding:32px 40px;text-align:center;">
        <p style="font-size:15px;color:#b0c4de;margin:0 0 24px;">Voici votre code de réinitialisation de mot de passe :</p>
        <div style="background:#111f35;border:2px dashed #0066ff;border-radius:16px;padding:24px;margin-bottom:24px;">
          <p style="font-size:42px;font-weight:900;color:#0066ff;letter-spacing:12px;margin:0;font-family:monospace;">${code}</p>
        </div>
        <p style="font-size:14px;color:#6a8cba;margin:0 0 16px;">Ce code expire dans <strong style="color:#e0e8f0;">10 minutes</strong>.</p>
        <p style="font-size:13px;color:#4a6a8a;">Si vous n'avez pas demandé cette réinitialisation, ignorez cet email.</p>
      </div>
      <div style="background:#0d1525;padding:20px 40px;text-align:center;border-top:1px solid #1a2a4a;">
        <p style="margin:0;font-size:13px;color:#4a6a8a;">— L'équipe MALTY</p>
        <p style="margin:4px 0 0;font-size:11px;color:#3a5a7a;">maltyprod.com</p>
      </div>
    </div>`;
    var emailResult = await sendEmail(em, '[MALTY] Code de réinitialisation — ' + code, html);
    if (!emailResult || emailResult.ok !== true) {
      notify('ECHEC ENVOI EMAIL REINITIALISATION\n\nEmail: ' + em + '\nErreur: ' + ((emailResult && emailResult.error) || 'inconnue') + '\nDate: ' + now);
      return res.status(502).json({ error: 'L\'email n\'a pas pu être envoyé. Réessayez dans quelques minutes.' });
    }
    notify('RÉINITIALISATION MOT DE PASSE\n\nEmail: ' + em + '\nDate: ' + now + '\nIP: ' + ip);
    return res.status(200).json({ ok: true, message: 'Si cet email existe, un code de réinitialisation a été envoyé.' });
  }

  // RESET PASSWORD — Verify code and update password
  if (action === 'reset-password') {
    if (!email || !b.code || !b.newPassword) {
      return res.status(400).json({ error: 'Champs manquants' });
    }
    if (b.newPassword.length < 6) {
      return res.status(400).json({ error: 'Minimum 6 caracteres' });
    }
    var em = email.toLowerCase();
    var reset = await rGet('reset:' + em);
    var verdict = await checkCode('reset:' + em, reset, b.code);
    if (!verdict.ok) return res.status(verdict.status).json({ error: verdict.error });
    var u = await rGet('user:' + em);
    if (!u) {
      return res.status(400).json({ error: 'Compte introuvable' });
    }
    u.password = hashPassword(b.newPassword);
    await rSet('user:' + em, u);
    await rDel('reset:' + em);
    notify('✓ MOT DE PASSE RÉINITIALISÉ\n\nEmail: ' + em + '\nDate: ' + now + '\nIP: ' + ip);
    return res.status(200).json({ ok: true, message: 'Mot de passe réinitialisé. Vous pouvez vous connecter.' });
  }

  return res.status(400).json({ error: 'Action inconnue' });
};
