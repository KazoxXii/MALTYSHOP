#!/usr/bin/env node
// Publication automatique Instagram pour @malty_web (API officielle Instagram de Meta).
//
//   node instagram/instagram.js verifier   → teste la connexion au compte
//   node instagram/instagram.js etat       → liste les posts prévus / publiés
//   node instagram/instagram.js publier    → publie le prochain post dont la date est arrivée
//   node instagram/instagram.js publier --id post-03   → publie ce post tout de suite
//
// Données (hors du site) : ~/Documents/MALTY - docs internes/instagram/
//   .env               INSTAGRAM_TOKEN=...   (jeton longue durée, rafraîchi automatiquement)
//   file-attente.json  posts : { id, date, image, legende, publie }
// Les images doivent être publiques : elles sont servies par le site, dans /ig/.

const fs = require('fs');
const path = require('path');
const os = require('os');

const DIR = path.join(os.homedir(), 'Documents', 'MALTY - docs internes', 'instagram');
const ENV = path.join(DIR, '.env');
const FILE = path.join(DIR, 'file-attente.json');
const LOG = path.join(DIR, 'journal.log');
const IMAGES_URL = 'https://www.maltyprod.com/ig/';
// Deux types de clés : « IG… » (connexion Instagram, graph.instagram.com, 60 jours)
// ou « EAA… » (connexion unifiée Meta / utilisateur système, graph.facebook.com, sans expiration).
const apiFor = (t) => (t.startsWith('EAA') ? 'https://graph.facebook.com/v23.0' : 'https://graph.instagram.com/v23.0');
let API = 'https://graph.instagram.com/v23.0';

function log(m) { const l = `[${new Date().toISOString()}] ${m}`; console.log(l); fs.appendFileSync(LOG, l + '\n'); }
function env() {
  if (!fs.existsSync(ENV)) throw new Error(`Fichier manquant : ${ENV} (ajoute INSTAGRAM_TOKEN=...)`);
  const o = {};
  for (const l of fs.readFileSync(ENV, 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m) o[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
  if (!o.INSTAGRAM_TOKEN) throw new Error('INSTAGRAM_TOKEN vide dans ' + ENV);
  return o;
}
function saveEnv(o) { fs.writeFileSync(ENV, Object.entries(o).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 }); }

async function call(method, url, params) {
  const u = new URL(url);
  const opts = { method };
  if (method === 'GET') Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  else { opts.headers = { 'Content-Type': 'application/x-www-form-urlencoded' }; opts.body = new URLSearchParams(params).toString(); }
  const r = await fetch(u, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error((j.error && j.error.message) || `HTTP ${r.status}`);
  return j;
}

// Le jeton longue durée vaut 60 jours : on le renouvelle quand il a plus de 7 jours.
async function token() {
  const e = env();
  API = apiFor(e.INSTAGRAM_TOKEN);
  if (e.INSTAGRAM_TOKEN.startsWith('EAA')) return e.INSTAGRAM_TOKEN; // utilisateur système : n'expire pas
  const age = e.INSTAGRAM_TOKEN_DATE ? (Date.now() - Date.parse(e.INSTAGRAM_TOKEN_DATE)) / 864e5 : 99;
  if (age > 7) {
    try {
      const j = await call('GET', 'https://graph.instagram.com/refresh_access_token', { grant_type: 'ig_refresh_token', access_token: e.INSTAGRAM_TOKEN });
      e.INSTAGRAM_TOKEN = j.access_token; e.INSTAGRAM_TOKEN_DATE = new Date().toISOString(); saveEnv(e);
      log('Jeton renouvelé (valable ' + Math.round(j.expires_in / 86400) + ' jours)');
    } catch (err) { log('Renouvellement du jeton impossible : ' + err.message); }
  }
  return e.INSTAGRAM_TOKEN;
}

async function verifier() {
  const t = await token();
  let me;
  if (!t.startsWith('EAA')) {
    me = await call('GET', API + '/me', { fields: 'user_id,username,account_type', access_token: t });
  } else {
    const id = env().INSTAGRAM_USER_ID;
    if (id) me = await call('GET', `${API}/${id}`, { fields: 'id,username', access_token: t });
    else {
      const a = await call('GET', API + '/me/assigned_instagram_accounts', { fields: 'id,username', access_token: t }).catch(() => ({ data: [] }));
      let ig = (a.data || [])[0];
      if (!ig) {
        const pages = await call('GET', API + '/me/accounts', { fields: 'instagram_business_account{id,username}', access_token: t }).catch(() => ({ data: [] }));
        ig = (pages.data || []).map((x) => x.instagram_business_account).find(Boolean);
      }
      if (!ig) throw new Error('Compte Instagram introuvable avec cette clé : ajoute INSTAGRAM_USER_ID=... dans le .env');
      me = ig;
    }
    me.user_id = me.id;
  }
  console.log(`Connecté à @${me.username}, id ${me.user_id}`);
  return { me, t };
}

const today = () => new Date().toISOString().slice(0, 10);
const load = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));

function etat() {
  for (const p of load().posts) console.log(`${p.publie ? '✓' : p.date <= today() ? '→' : '·'} ${p.date}  ${p.id}  ${p.publie ? 'publié ' + p.publie.slice(0, 10) : ''}`);
}

async function attendre(id, t, essais) {
  // Instagram traite l'image ou la vidéo avant de pouvoir la publier.
  for (let i = 0; i < essais; i++) {
    const s = await call('GET', `${API}/${id}`, { fields: 'status_code', access_token: t });
    if (s.status_code === 'FINISHED') return;
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error('Instagram a refusé le média : ' + s.status_code);
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error('Instagram n\'a pas fini de traiter le média à temps');
}
async function enLigne(fichier) {
  const url = IMAGES_URL + encodeURIComponent(fichier);
  const head = await fetch(url, { method: 'HEAD' });
  if (!head.ok) throw new Error(`Fichier introuvable en ligne (${head.status}) : ${url}`);
  return url;
}
async function publierMedia(me, t, params, essais) {
  const c = await call('POST', `${API}/${me.user_id}/media`, { ...params, access_token: t });
  await attendre(c.id, t, essais);
  const pub = await call('POST', `${API}/${me.user_id}/media_publish`, { creation_id: c.id, access_token: t });
  return pub.id;
}

// Publie ce qui est dû aujourd'hui : au plus un post (+ sa story) et un Reel par passage.
async function publier(o) {
  const db = load();
  let lot;
  if (o.id) lot = db.posts.filter((x) => x.id === o.id && !x.publie);
  else {
    const dus = db.posts.filter((x) => !x.publie && x.date <= today());
    lot = [dus.find((x) => x.type !== 'REELS'), dus.find((x) => x.type === 'REELS')].filter(Boolean);
  }
  if (!lot.length) { log('Rien à publier aujourd\'hui.'); return; }
  const { me, t } = await verifier();
  for (const p of lot) {
    if (p.type === 'REELS') {
      p.mediaId = await publierMedia(me, t, { media_type: 'REELS', video_url: await enLigne(p.video), caption: p.legende, share_to_feed: 'true' }, 60);
    } else {
      p.mediaId = await publierMedia(me, t, { image_url: await enLigne(p.image), caption: p.legende }, 20);
    }
    p.publie = new Date().toISOString();
    fs.writeFileSync(FILE, JSON.stringify(db, null, 1));
    log(`Publié ${p.id} sur @${me.username} (media ${p.mediaId})`);
    if (p.story && !p.storyPubliee) {
      try {
        await publierMedia(me, t, { media_type: 'STORIES', image_url: await enLigne(p.story) }, 20);
        p.storyPubliee = new Date().toISOString();
        fs.writeFileSync(FILE, JSON.stringify(db, null, 1));
        log(`Story publiée pour ${p.id}`);
      } catch (e) { log(`Story ${p.id} non publiée : ${e.message}`); }
    }
  }
}

const [cmd, ...rest] = process.argv.slice(2);
const o = {}; for (let i = 0; i < rest.length; i++) if (rest[i].startsWith('--')) o[rest[i].slice(2)] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true;
async function story(o) {
  const db = load(); const p = db.posts.find((x) => x.id === o.id);
  if (!p || !p.story) throw new Error('Post ou story introuvable : ' + o.id);
  const { me, t } = await verifier();
  await publierMedia(me, t, { media_type: 'STORIES', image_url: await enLigne(p.story) }, 20);
  p.storyPubliee = new Date().toISOString(); fs.writeFileSync(FILE, JSON.stringify(db, null, 1));
  log(`Story publiée pour ${p.id}`);
}
const CMDS = { verifier, etat, publier, story };
if (!CMDS[cmd]) { console.log('Commandes : verifier | etat | publier [--id post-03]'); process.exit(1); }
Promise.resolve(CMDS[cmd](o)).catch((e) => { log('ERREUR ' + cmd + ' : ' + e.message); process.exit(1); });
