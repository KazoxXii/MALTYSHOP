// =====================================================================
// Socle partagé de l'API MALTY
// ---------------------------------------------------------------------
// Stockage, HTTP/CORS, session admin, mots de passe, email.
// Chaque fichier placé dans api/ devient une fonction serverless (le plan
// Hobby en accepte 12 au maximum) : tout le socle est donc regroupé ici,
// en un seul fichier.
//
// Ce module sert aussi d'endpoint : il renvoie un 404 explicite si
// quelqu'un appelle /api/lib. Les helpers sont attachés à la fonction
// exportée, donc `const { rGet } = require('./lib')` fonctionne.
// =====================================================================

const crypto = require('crypto');
const nodemailer = require('nodemailer');

// =====================================================================
// 1. STOCKAGE — Upstash Redis (REST)
// ---------------------------------------------------------------------
// Conventions de clés :
//   user:<email>     compte client        user:emails    index des emails
//   verify:<email>   code (TTL 600 s)     reset:<email>  code (TTL 600 s)
//   request:<id>     demande / prospect   request:ids    index des demandes
//   maint:<id>       maintenance          maint:ids      index maintenance
//   visit:<ts>       visiteur             visit:ids      index des visites
//   admin:fail:<ip>  tentatives admin
// =====================================================================

function getRedis() {
  let url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url) url = url.replace(/\/+$/, '');
  return { url, token };
}

function isConfigured() {
  const { url, token } = getRedis();
  return !!(url && token);
}

// Erreur explicite si le stockage n'est pas configuré : mieux vaut un échec
// visible qu'une écriture silencieusement ignorée.
function assertConfigured() {
  if (!isConfigured()) throw new Error('Redis not configured');
}

function parseResult(data) {
  if (!data || data.result === null || data.result === undefined) return null;
  if (typeof data.result === 'string') {
    try { return JSON.parse(data.result); } catch (e) { return data.result; }
  }
  return data.result;
}

async function rGet(key) {
  const { url, token } = getRedis();
  if (!url || !token) return null;
  try {
    const res = await fetch(url + '/get/' + encodeURIComponent(key), {
      headers: { Authorization: 'Bearer ' + token }
    });
    return parseResult(await res.json());
  } catch (e) {
    return null;
  }
}

async function rSet(key, value) {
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
  } catch (e) {
    return null;
  }
}

async function rSetEx(key, value, seconds) {
  const { url, token } = getRedis();
  if (!url || !token) return null;
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  try {
    const res = await fetch(url + '/setex/' + encodeURIComponent(key) + '/' + seconds, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'text/plain' },
      body: serialized
    });
    return await res.json();
  } catch (e) {
    return null;
  }
}

async function rDel(key) {
  const { url, token } = getRedis();
  if (!url || !token) return;
  try {
    await fetch(url + '/del/' + encodeURIComponent(key), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: '{}'
    });
  } catch (e) {}
}

async function rListGet(key) {
  const raw = await rGet(key);
  return Array.isArray(raw) ? raw : [];
}

async function rListPush(key, value, max) {
  const list = await rListGet(key);
  if (list.indexOf(value) === -1) list.push(value);
  await rSet(key, max ? list.slice(0, max) : list);
  return list;
}

async function rListUnshift(key, value, max) {
  const list = await rListGet(key);
  const i = list.indexOf(value);
  if (i !== -1) list.splice(i, 1);
  list.unshift(value);
  await rSet(key, max ? list.slice(0, max) : list);
  return list;
}

// =====================================================================
// 2. HTTP — CORS, réponses, cookies
// ---------------------------------------------------------------------
// Règle CORS : on ne renvoie que les origines du projet. Les pages sont
// servies en same-origin (maltyprod.com), le CORS ne sert qu'aux
// prévisualisations Vercel et au développement local.
// =====================================================================

const ALLOWED_ORIGINS = [
  'https://www.maltyprod.com',
  'https://maltyprod.com',
  'https://maltyshop.vercel.app',
  'http://localhost:3000',
  'http://localhost:8787',
  'http://127.0.0.1:8787'
];

function resolveOrigin(req) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.indexOf(origin) !== -1) return origin;
  return 'https://www.maltyprod.com';
}

function setCors(req, res, opts) {
  const options = opts || {};
  res.setHeader('Access-Control-Allow-Origin', resolveOrigin(req));
  res.setHeader('Access-Control-Allow-Methods', options.methods || 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', options.headers || 'Content-Type');
  res.setHeader('Vary', 'Origin');
  if (options.credentials) res.setHeader('Access-Control-Allow-Credentials', 'true');
}

function json(res, status, body) {
  if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json(body);
}

function ipOf(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.headers['x-real-ip'] || 'Inconnu';
}

// Parse "a=1; b=2" → { a: '1', b: '2' }
function readCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  String(raw).split(';').forEach(function (part) {
    const i = part.indexOf('=');
    if (i === -1) return;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = v;
  });
  return out;
}

// Cookie de session sûr : HttpOnly + Secure + SameSite=Strict
function setSessionCookie(res, name, value, maxAgeSeconds) {
  const parts = [name + '=' + value, 'Path=/', 'HttpOnly', 'Secure', 'SameSite=Strict'];
  parts.push(maxAgeSeconds > 0 ? 'Max-Age=' + maxAgeSeconds : 'Max-Age=0');
  res.setHeader('Set-Cookie', parts.join('; '));
}

// =====================================================================
// 3. SESSION ADMIN — jeton HMAC + signature des liens d'action
// ---------------------------------------------------------------------
// Le jeton est un payload base64 signé HMAC-SHA256 avec JWT_SECRET.
// Aucun secret en dur : sans JWT_SECRET, on refuse de signer.
// =====================================================================

const JWT_SECRET = process.env.JWT_SECRET || '';
const TOKEN_EXPIRY = 24 * 60 * 60 * 1000; // 24 h

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hmac(data) {
  return crypto.createHmac('sha256', JWT_SECRET).update(data).digest('hex');
}

function createAdminToken(username, password, adminUsername, adminPassword) {
  if (!JWT_SECRET) return null;
  if (!adminUsername || !adminPassword) return null;
  if (!safeEqual(username, adminUsername)) return null;
  if (!safeEqual(password, adminPassword)) return null;
  const payload = { authenticated: true, created: Date.now(), expires: Date.now() + TOKEN_EXPIRY };
  const data = Buffer.from(JSON.stringify(payload)).toString('base64');
  return data + '.' + hmac(data);
}

function verifyAdminToken(token) {
  if (!token || !JWT_SECRET) return false;
  try {
    const parts = String(token).split('.');
    const data = parts[0];
    const signature = parts[1];
    if (!data || !signature) return false;
    const expected = hmac(data);
    if (expected.length !== signature.length) return false;
    if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return false;
    const payload = JSON.parse(Buffer.from(data, 'base64').toString());
    if (!payload.authenticated || Date.now() > payload.expires) return false;
    return true;
  } catch (err) {
    return false;
  }
}

// Liens d'action ouvrables depuis Telegram (pas de cookie admin) mais
// inutilisables par un tiers : il faut connaître JWT_SECRET.
function signAction(action, id) {
  if (!JWT_SECRET) return null;
  return hmac('action:' + action + ':' + id).slice(0, 32);
}

function verifyAction(action, id, signature) {
  if (!JWT_SECRET || !signature) return false;
  const expected = signAction(action, id);
  if (!expected) return false;
  return safeEqual(expected, String(signature));
}

// ---------------------------------------------------------------------
// Jeton de service — écriture depuis MALTY Pilotage (ce Mac).
// Le navigateur ne le voit jamais : server.py le lit dans portfolio.conf
// et l'ajoute au moment du proxy. Comparaison à durée constante ; refusé
// si la variable n'est pas définie (jamais de clé devinée).
// Reconnu par les variables SITE_TOKEN ou PORTFOLIO_TOKEN.
// ---------------------------------------------------------------------
function hasServiceToken(req) {
  const expected = process.env.SITE_TOKEN || process.env.PORTFOLIO_TOKEN || '';
  if (!expected) return false;
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(String(header));
  if (!match) return false;
  return safeEqual(match[1].trim(), expected);
}

// =====================================================================
// 4. MOTS DE PASSE — scrypt avec sel
// ---------------------------------------------------------------------
// Format : scrypt$<sel hex>$<dérivé hex (64 octets)>
// Les anciens hashes SHA-256 sans sel restent acceptés à la connexion,
// puis sont migrés automatiquement.
// =====================================================================

const PASSWORD_PREFIX = 'scrypt$';
const PASSWORD_KEYLEN = 64;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, PASSWORD_KEYLEN).toString('hex');
  return PASSWORD_PREFIX + salt + '$' + derived;
}

function legacyHash(password) {
  return crypto.createHash('sha256').update(String(password)).digest('hex');
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;

  if (stored.indexOf(PASSWORD_PREFIX) === 0) {
    const parts = stored.split('$');
    if (parts.length !== 3 || !parts[1] || !parts[2]) return false;
    try {
      const derived = crypto.scryptSync(String(password), parts[1], PASSWORD_KEYLEN);
      const expected = Buffer.from(parts[2], 'hex');
      if (expected.length !== derived.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch (e) {
      return false;
    }
  }

  const candidate = legacyHash(password);
  if (candidate.length !== stored.length) return false;
  return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(stored));
}

function needsMigration(stored) {
  return typeof stored === 'string' && stored.indexOf(PASSWORD_PREFIX) !== 0;
}

// =====================================================================
// 5. EMAIL — Brevo SMTP
// =====================================================================

let mailTransporter = null;

function getTransporter() {
  if (mailTransporter) return mailTransporter;
  if (!process.env.BREVO_SMTP_LOGIN || !process.env.BREVO_SMTP_KEY) return null;
  mailTransporter = nodemailer.createTransport({
    host: 'smtp-relay.brevo.com',
    port: 587,
    secure: false,
    auth: {
      user: process.env.BREVO_SMTP_LOGIN,
      pass: process.env.BREVO_SMTP_KEY
    }
  });
  return mailTransporter;
}

// Envoie un email. Ne lève jamais : un échec d'envoi ne doit pas casser
// la requête en cours. Retourne { ok, id } ou { ok:false, error }.
async function sendEmail(to, subject, html, text) {
  const t = getTransporter();
  if (!t || !to) return { ok: false, error: 'Email non configuré' };
  try {
    const info = await t.sendMail({
      from: '"MALTY" <contact@maltyprod.com>',
      to: to,
      subject: subject,
      text: text || undefined,
      html: html
    });
    return { ok: true, id: info.messageId };
  } catch (err) {
    console.error('Email error:', err.message);
    return { ok: false, error: err.message };
  }
}

// =====================================================================
// 6. ENDPOINT — /api/lib n'existe pas
// =====================================================================

function libEndpoint(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(404).json({ error: 'Not found' });
}

module.exports = libEndpoint;

Object.assign(module.exports, {
  // stockage
  getRedis, isConfigured, assertConfigured,
  rGet, rSet, rSetEx, rDel, rListGet, rListPush, rListUnshift,
  // http
  ALLOWED_ORIGINS, resolveOrigin, setCors, json, ipOf, readCookies, setSessionCookie,
  // session
  JWT_SECRET, TOKEN_EXPIRY, safeEqual, hmac,
  createAdminToken, verifyAdminToken, signAction, verifyAction, hasServiceToken,
  // mots de passe
  hashPassword, legacyHash, verifyPassword, needsMigration,
  // email
  sendEmail
});
