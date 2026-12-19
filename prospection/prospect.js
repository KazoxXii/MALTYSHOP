#!/usr/bin/env node
// Prospection MALTY : trouve des entreprises locales, audite leur site,
// prépare des emails personnalisés et les envoie (avec plafond quotidien).
//
//   node prospection/prospect.js chercher  [--ville Grenoble] [--audit 120]
//   node prospection/prospect.js emails    [--max 20]       -> brouillons à relire (HTML)
//   node prospection/prospect.js envoyer   [--max 15] [--confirmer]
//   node prospection/prospect.js relancer  [--max 15] [--confirmer]
//   node prospection/prospect.js appels                     -> liste d'appels (sans email)
//   node prospection/prospect.js stop email@exemple.fr      -> ne plus jamais contacter
//   node prospection/prospect.js auto                       -> chercher + envoyer + relancer (pour l'automatisation)
//
// Sans --confirmer, « envoyer » et « relancer » n'envoient RIEN : ils affichent ce qui partirait.
// Les données (prospects, envois, désinscrits) sont stockées HORS du site,
// dans ~/Documents/MALTY - docs internes/prospection/ (modifiable via PROSPECTION_DIR).

'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const CFG = require('./config.js');
const DATA_DIR = process.env.PROSPECTION_DIR || path.join(os.homedir(), 'Documents', 'MALTY - docs internes', 'prospection');
const DB_FILE = path.join(DATA_DIR, 'prospects.json');
const ENV_FILE = path.join(DATA_DIR, '.env');

// ---------------------------------------------------------------- utilitaires
function args() {
  const a = process.argv.slice(3), o = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith('--')) { const k = a[i].slice(2); const v = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; o[k] = v; }
    else (o._ = o._ || []).push(a[i]);
  }
  return o;
}
function loadEnv() {
  if (!fs.existsSync(ENV_FILE)) return;
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
function loadDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) return { prospects: {}, stop: [], envois: [] };
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}
function saveDb(db) { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 1)); }
const today = () => new Date().toISOString().slice(0, 10);
const daysSince = (iso) => (Date.now() - new Date(iso).getTime()) / 86400000;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchText(url, ms = 9000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MALTY-audit/1.0)' } });
    const text = (await r.text()).slice(0, 400000);
    return { ok: r.ok, status: r.status, url: r.url, text, ms: Date.now() - t0 };
  } catch (e) { return { ok: false, error: e.name === 'AbortError' ? 'timeout' : e.message, ms: Date.now() - t0 }; }
  finally { clearTimeout(t); }
}

// ---------------------------------------------------------------- 1. chercher
const CAT_LABELS = {
  restaurant: 'restaurant', cafe: 'café', bar: 'bar', fast_food: 'restauration rapide', dentist: 'cabinet dentaire',
  doctors: 'cabinet médical', veterinary: 'clinique vétérinaire', hairdresser: 'salon de coiffure', beauty: 'institut de beauté',
  bakery: 'boulangerie', butcher: 'boucherie', florist: 'fleuriste', clothes: 'boutique de vêtements', optician: 'opticien',
  car_repair: 'garage', bicycle: 'magasin de vélos', electrician: 'électricien', plumber: 'plombier', carpenter: 'menuisier',
  painter: 'peintre', photographer: 'photographe', estate_agent: 'agence immobilière', lawyer: 'cabinet d\'avocats',
  accountant: 'cabinet comptable', architect: 'cabinet d\'architecte', tattoo: 'salon de tatouage', massage: 'salon de massage'
};
function categorie(t) {
  const v = t.amenity || t.shop || t.craft || t.office || t.beauty || 'commerce';
  return CAT_LABELS[v] || v.replace(/_/g, ' ');
}

async function overpass(ville) {
  const q = `[out:json][timeout:90];
area["name"="${ville}"]["admin_level"="8"]->.a;
(
 nwr(area.a)["shop"]["name"];
 nwr(area.a)["craft"]["name"];
 nwr(area.a)["amenity"~"^(${CFG.amenities.join('|')})$"]["name"];
 nwr(area.a)["office"]["name"];
 nwr(area.a)["beauty"]["name"];
);
out tags center;`;
  const serveurs = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  let err;
  for (let essai = 0; essai < 6; essai++) {
    try {
      const r = await fetch(serveurs[essai % serveurs.length], {
        method: 'POST', headers: { 'User-Agent': 'malty-prospection/1.0', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(q)
      });
      if (r.ok) return (await r.json()).elements;
      err = new Error('Overpass HTTP ' + r.status);
    } catch (e) { err = e; }
    await sleep(5000 * (essai + 1));
  }
  throw err;
}

const EMAIL_OK = /@[a-z0-9.-]+\.(fr|com|net|org|eu|info|biz|io|co)$/;
const BAD_EMAIL = /(example|exemple|sentry|wixpress|domain\.com|\.png|\.jpg|\.webp|\.gif|@2x|u003e)/i;
function extraireEmails(html) {
  const set = new Set();
  for (const m of html.matchAll(/mailto:([^"'?\s>]+)/gi)) set.add(decodeURIComponent(m[1]).toLowerCase());
  for (const m of html.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)) set.add(m[0].toLowerCase());
  return [...set].filter((e) => !BAD_EMAIL.test(e) && e.length < 60);
}

// Audit simple et vérifiable : chaque défaut retenu est un fait observé.
async function auditSite(url) {
  if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
  const r = await fetchText(url);
  const a = { url, defauts: [], emails: [] };
  if (!r.ok) { a.injoignable = r.error || ('HTTP ' + r.status); return a; }
  const h = r.text, low = h.toLowerCase();
  a.urlFinale = r.url;
  if (r.url.startsWith('http://')) {
    // Le site est peut-être aussi servi en https sans redirection : on vérifie avant de le reprocher.
    const s = await fetchText(r.url.replace(/^http:/, 'https:'), 7000);
    if (!s.ok) a.defauts.push('pas_https');
  }
  if (!/<meta[^>]+name=["']viewport/i.test(h)) a.defauts.push('pas_mobile');
  if (r.ms > 6000) a.lent = true; // mesuré une seule fois : indicatif, jamais cité seul
  const years = [...h.matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?(20\d{2})/gi)].map((m) => +m[1]);
  if (years.length && Math.max(...years) <= new Date().getFullYear() - 5) { a.defauts.push('ancien'); a.annee = Math.max(...years); }
  if (/wix\.com|wixstatic/.test(low)) a.plateforme = 'Wix';
  else if (/wp-content|wordpress/.test(low)) a.plateforme = 'WordPress';
  else if (/facebook\.com\/|instagram\.com\//.test(r.url)) { a.plateforme = 'réseau social'; a.defauts.push('pas_de_vrai_site'); }
  a.emails = extraireEmails(h);
  if (!a.emails.length) {
    const m = h.match(/href=["']([^"']*(?:contact|nous-contacter|mentions)[^"']*)["']/i);
    if (m) {
      try {
        const u = new URL(m[1], r.url).href;
        const c = await fetchText(u, 7000);
        if (c.ok) a.emails = extraireEmails(c.text);
      } catch (e) { /* lien invalide */ }
    }
  }
  return a;
}

function choisirEmail(emails, siteUrl) {
  if (!emails.length) return null;
  let host = '';
  try { host = new URL(siteUrl).hostname.replace(/^www\./, ''); } catch (e) { /* */ }
  // Seulement une adresse du domaine du site ou une messagerie grand public :
  // une adresse d'un autre domaine est souvent celle de l'agence web, pas du commerçant.
  const FREE = /@(gmail|orange|wanadoo|free|hotmail|outlook|live|yahoo|laposte|sfr|neuf|icloud|aol)\./;
  const pool = emails.filter((e) => (host && e.endsWith('@' + host)) || FREE.test(e));
  if (!pool.length) return null;
  return pool.find((e) => /^(contact|info|bonjour|hello|accueil|reservation)/.test(e)) || pool[0];
}

async function chercher(o) {
  const db = loadDb();
  const ville = o.ville || CFG.ville;
  console.log(`Recherche des entreprises à ${ville} (OpenStreetMap)…`);
  const els = await overpass(ville);
  let nouveaux = 0;
  for (const e of els) {
    const t = e.tags || {};
    const id = e.type + '/' + e.id;
    if (db.prospects[id]) continue;
    if (CFG.exclure.some((x) => (t.shop === x || t.amenity === x || t.office === x || t.brand))) continue; // chaînes et catégories exclues
    db.prospects[id] = {
      id, nom: t.name, categorie: categorie(t), categorieConnue: !!CAT_LABELS[t.amenity || t.shop || t.craft || t.office || t.beauty], categorieBrute: t.amenity || t.shop || t.craft || t.office || t.beauty || '', ville,
      adresse: [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' '),
      site: t.website || t['contact:website'] || t.url || null,
      email: (t.email || t['contact:email'] || '').split(/[;,]/)[0].trim().toLowerCase() || null,
      tel: t.phone || t['contact:phone'] || null,
      ajoute: today(), statut: 'nouveau'
    };
    nouveaux++;
  }
  console.log(`${els.length} entreprises trouvées, ${nouveaux} nouvelles.`);

  // Un email à domaine propre (contact@monsalon.fr) trahit un site : on le teste avant de dire « pas de site ».
  const FREE = /@(gmail|orange|wanadoo|free|hotmail|outlook|live|yahoo|laposte|sfr|neuf|icloud|aol)\./;
  for (const p of Object.values(db.prospects)) {
    if (!p.site && p.email && !FREE.test(p.email) && !p.domaineTeste) { p.site = 'https://' + p.email.split('@')[1]; p.siteDeduit = true; }
    p.domaineTeste = true;
  }

  // Audit des sites non encore audités (par lots, pour rester poli avec les serveurs).
  const aAuditer = Object.values(db.prospects).filter((p) => p.site && !p.audit).slice(0, +(o.audit || CFG.auditParJour));
  console.log(`Audit de ${aAuditer.length} sites…`);
  for (let i = 0; i < aAuditer.length; i += 6) {
    await Promise.all(aAuditer.slice(i, i + 6).map(async (p) => {
      p.audit = await auditSite(p.site);
      if (!p.email) p.email = choisirEmail(p.audit.emails, p.audit.urlFinale || p.site);
    }));
    process.stdout.write(`  ${Math.min(i + 6, aAuditer.length)}/${aAuditer.length}\r`);
    saveDb(db);
  }
  console.log('');
  saveDb(db);
  resume(db);
}

// ---------------------------------------------------------------- 2. qualifier
// Un prospect est « à contacter par email » s'il a un email et une vraie raison d'avoir besoin de MALTY.
function segment(p) {
  if (!p.site) return 'sans_site';
  if (!p.audit) return null;
  if (p.siteDeduit && p.audit.injoignable) return null; // domaine muet : impossible d'affirmer qu'il n'y a pas de site
  if (p.audit.injoignable) return null; // peut-être un blocage de notre robot : on ne l'affirme pas au client
  if (p.audit.defauts.length) return 'site_a_refaire';
  return null; // site correct : on ne dérange pas
}
const EXCLU = new Set(CFG.exclure);
function cibles(db) {
  const stop = new Set(db.stop);
  const marques = new Set(CFG.domainesExclus || []);
  const dejaPris = new Set(Object.values(db.prospects).filter((p) => p.statut !== 'nouveau').map((p) => p.email));
  const vus = new Set();
  return Object.values(db.prospects).filter((p) => {
    if (!p.email || !EMAIL_OK.test(p.email) || /^(dpo|rgpd|privacy|protection|delegue|donnees|noreply|no-reply|ne-pas-repondre|recrutement|rh|jobs|compta|factur)/i.test(p.email) || EXCLU.has(p.categorieBrute) || marques.has(p.email.split('@')[1]) || stop.has(p.email) || dejaPris.has(p.email) || vus.has(p.email) || p.statut !== 'nouveau' || !segment(p)) return false;
    vus.add(p.email); return true; // une seule entreprise par adresse email
  });
}
function resume(db) {
  const all = Object.values(db.prospects);
  const c = cibles(db);
  const parSeg = {};
  c.forEach((p) => { const s = segment(p); parSeg[s] = (parSeg[s] || 0) + 1; });
  console.log(`Base : ${all.length} entreprises. Prêtes à contacter par email : ${c.length}`, parSeg);
  console.log(`Sans email mais avec téléphone (à appeler) : ${all.filter((p) => !p.email && p.tel && segment(p)).length}`);
}

// ---------------------------------------------------------------- 3. rédiger
const PHRASES = {
  pas_https: 'il ne s\'ouvre pas en connexion sécurisée (pas de cadenas https) : Chrome affiche « Non sécurisé » à vos visiteurs',
  pas_mobile: 'il n\'est pas adapté aux téléphones, alors que la majorité de vos clients vous cherchent depuis leur mobile',
  ancien: null, // rempli dynamiquement
  pas_de_vrai_site: 'votre adresse web renvoie vers un réseau social, que Google met rarement en avant quand on cherche votre métier'
};
// « le site de Le Tord Boyaux » -> « le site du Tord Boyaux », « de Étoile » -> « d'Étoile »
function de(nom) {
  if (/^le\s/i.test(nom)) return 'du ' + nom.slice(3);
  if (/^les\s/i.test(nom)) return 'des ' + nom.slice(4);
  if (/^[aeiouyhàâéèêëîïôöùûü]/i.test(nom)) return "d'" + nom;
  return 'de ' + nom;
}
function rediger(p, relance) {
  const s = segment(p);
  const nom = p.nom;
  let constat, points;
  const requete = p.categorieConnue ? `« ${p.categorie} ${p.ville} »` : `votre activité à ${p.ville}`;
  if (s === 'sans_site') constat = `j'ai cherché ${nom} en ligne et je n'ai pas trouvé de site internet. Quand quelqu'un cherche ${requete} sur Google, ce sont donc d'autres adresses qui ressortent.`;
  if (s === 'sans_site') points = [`Je n'ai pas trouvé de site internet pour ${nom}.`, `Quand quelqu'un cherche ${requete} sur Google, ce sont donc d'autres adresses qui ressortent.`];
  else {
    const d = p.audit.defauts.slice(0, 2).map((k) => k === 'ancien' ? `le bas de page affiche encore « © ${p.audit.annee} », ce qui donne l'impression d'un site qui n'est plus suivi` : PHRASES[k]);
    points = d.map((t) => t.charAt(0).toUpperCase() + t.slice(1) + '.');
    constat = `j'ai regardé le site ${de(nom)} et j'ai remarqué ${d.length > 1 ? 'deux choses : ' + d.join(' ; et ') : 'que ' + d[0]}.`.replace(/que il /, "qu'il ").replace(/que le bas/, 'que le bas');
  }
  const subject = relance ? `Re: ${nom} — votre site internet` : `${nom} — votre site internet`;
  const corps = relance
    ? [`Bonjour,`, ``, `Je me permets de revenir vers vous au sujet de mon message de la semaine dernière sur le site de ${nom}.`, ``, `Si le sujet vous intéresse, une réponse d'une ligne suffit : je vous envoie une proposition adaptée, sans engagement.`, ``, `Bonne journée,`]
    : [`Bonjour,`, ``, `Je suis ${CFG.signature.prenom}, créateur de sites web à ${CFG.ville}. En regardant les commerces et entreprises de ${p.ville} sur Google, ${constat}`, ``,
       `Je crée des sites rapides, adaptés au mobile et pensés pour Google, à prix fixe et sans abonnement : à partir de 150 € pour une page, 600 € pour un site vitrine complet, livrés en quelques jours.`, ``,
       `Si vous voulez, je vous montre gratuitement à quoi pourrait ressembler votre site. Il suffit de répondre à cet email.`, ``, `Bonne journée,`];
  const sig = [CFG.signature.prenom, `Créateur de sites web à ${CFG.ville}`, CFG.signature.site, CFG.signature.email];
  const optout = `Vous recevez ce message car votre adresse est publiée pour votre activité professionnelle. Pour ne plus être contacté, répondez simplement « STOP ».`;
  const text = [...corps, '', ...sig, '', optout].join('\n');
  const html = emailHtml({ relance, p, constat, points, sig, optout, sansSite: s === 'sans_site' });
  return { to: p.email, subject, text, html };
}


// ---------------------------------------------------------------- modèle HTML aux couleurs du site
// Tableaux et styles en ligne : c'est la seule mise en page que Gmail, Outlook et Apple Mail
// affichent tous correctement. Le logo est chargé depuis maltyprod.com.
const BRAND = { ink: '#062e8f', accent: '#0036b4', bg: '#f4f1ea', text: '#1d1c18', muted: '#6b6558', soft: '#eef2fc', border: '#e4dfd3' };
function emailHtml({ relance, p, constat, points, sig, optout, sansSite }) {
  const site = CFG.signature.site;
  const logo = '{{LOGO}}'; // remplacé par l'image intégrée à l'envoi (cid) ou par l'URL pour les aperçus
  const font = "font-family:'Inter',Helvetica,Arial,sans-serif;";
  const titre = "font-family:'Sora','Inter',Helvetica,Arial,sans-serif;";
  const para = (t) => `<p style="margin:0 0 16px;${font}font-size:15px;line-height:1.65;color:${BRAND.text}">${t}</p>`;
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  let corps;
  if (relance) {
    corps = para('Bonjour,') +
      para(`Je me permets de revenir vers vous au sujet de mon message de la semaine dernière sur le site ${esc(de(p.nom))}.`) +
      para('Si le sujet vous intéresse, une réponse d\'une ligne suffit : je vous envoie une proposition adaptée, sans engagement.');
  } else {
    const prix = (v, l) => `<td align="center" style="padding:14px 6px;border:1px solid ${BRAND.border};border-radius:6px;background:#ffffff"><div style="${titre}font-size:22px;font-weight:700;color:${BRAND.accent};line-height:1">${v}</div><div style="${font}font-size:11px;color:${BRAND.muted};text-transform:uppercase;letter-spacing:.08em;margin-top:6px">${l}</div></td>`;
    corps = para('Bonjour,') +
      para(`Je suis ${esc(CFG.signature.prenom)}, créateur de sites web à ${esc(CFG.ville)}. En parcourant les commerces et entreprises de ${esc(p.ville)} sur Google, j'ai étudié ${sansSite ? 'la présence en ligne' : 'le site'} ${esc(de(p.nom))} :`) +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px"><tr><td style="background:${BRAND.soft};border-left:4px solid ${BRAND.accent};border-radius:4px;padding:16px 18px">
        <div style="${font}font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:${BRAND.accent};margin-bottom:6px">Ce que j'ai constaté</div>
        ${points.map((t) => `<div style="${font}font-size:15px;line-height:1.6;color:${BRAND.text};margin:2px 0">${points.length > 1 && !sansSite ? '&bull;&nbsp; ' : ''}${esc(t)}</div>`).join('')}</td></tr></table>` +
      para('Je crée des sites rapides, adaptés au mobile et pensés pour Google, à prix fixe et sans abonnement, livrés en quelques jours.') +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="6" style="margin:0 0 22px"><tr>${prix('150 €', 'Page unique')}${prix('600 €', 'Site vitrine')}${prix('0 €', 'Abonnement')}</tr></table>` +
      para('Si vous voulez, je vous montre <strong>gratuitement</strong> à quoi pourrait ressembler votre site. Il suffit de répondre à cet email.') +
      `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 22px"><tr><td style="background:${BRAND.accent};border-radius:6px"><a href="${site}/#portfolio" style="display:inline-block;padding:13px 24px;${font}font-size:14px;font-weight:600;color:#ffffff;text-decoration:none">Voir des exemples de sites &rarr;</a></td></tr></table>`;
  }
  corps += para('Bonne journée,');
  const signature = `<table role="presentation" cellpadding="0" cellspacing="0" style="border-top:1px solid ${BRAND.border};padding-top:18px;margin-top:6px;width:100%"><tr>
    <td width="52" valign="top" style="padding-top:18px"><img src="${logo}" width="40" height="46" alt="M" style="display:block;border:0;${titre}font-size:30px;font-weight:800;color:${BRAND.accent}"></td>
    <td valign="top" style="padding-top:18px;${font}font-size:13px;line-height:1.55;color:${BRAND.muted}"><div style="${titre}font-size:16px;font-weight:700;color:${BRAND.text}">${esc(sig[0])}</div>${esc(sig[1])}<br><a href="${site}" style="color:${BRAND.accent};text-decoration:none">maltyprod.com</a> · <a href="mailto:${CFG.signature.email}" style="color:${BRAND.accent};text-decoration:none">${esc(CFG.signature.email)}</a></td></tr></table>`;
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>MALTY</title></head>
<body style="margin:0;padding:0;background:${BRAND.bg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(relance ? 'Petit rappel au sujet de votre site internet' : points.join(' ').slice(0, 110))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.bg}"><tr><td align="center" style="padding:28px 12px">
 <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid ${BRAND.border}">
  <tr><td style="background:#ffffff;padding:26px 32px 22px">
   <table role="presentation" cellpadding="0" cellspacing="0"><tr>
    <td valign="middle" width="56" height="56" align="center" style="width:56px;height:56px;background:${BRAND.soft};border:1px solid #d6e0f7;border-radius:12px"><img src="${logo}" width="40" height="46" alt="M" style="display:block;margin:0 auto;border:0;width:40px;height:46px;${titre}font-size:34px;font-weight:800;line-height:46px;color:${BRAND.accent};text-align:center"></td>
    <td valign="middle" style="padding-left:14px"><div style="${titre}font-size:22px;font-weight:700;letter-spacing:.16em;color:${BRAND.ink};line-height:1.1">MALTY</div><div style="${font}font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:${BRAND.muted};margin-top:4px">Création de sites web · ${esc(CFG.ville)}</div></td>
   </tr></table></td></tr>
  <tr><td style="height:4px;line-height:4px;font-size:0;background:${BRAND.accent};background-image:linear-gradient(90deg,#0036b4,#2f8bff,#18d4f5)">&nbsp;</td></tr>
  <tr><td style="padding:32px 32px 26px">${corps}${signature}</td></tr>
 </table>
 <p style="max-width:560px;margin:18px auto 0;${font}font-size:11px;line-height:1.5;color:${BRAND.muted};text-align:center">${esc(optout)}</p>
</td></tr></table></body></html>`;
}

function emails(o) {
  const db = loadDb();
  const liste = cibles(db).slice(0, +(o.max || 20));
  const out = path.join(DATA_DIR, `brouillons-${today()}.html`);
  const blocs = liste.map((p) => { const m = rediger(p); return `<section><h2>${esc(p.nom)} <small>${esc(p.categorie)} · ${esc(segment(p))}</small></h2><p><b>À :</b> ${esc(m.to)}<br><b>Objet :</b> ${esc(m.subject)}${p.site ? `<br><b>Site :</b> <a href="${esc(p.site)}">${esc(p.site)}</a>` : ''}</p><pre>${esc(m.text)}</pre></section>`; });
  fs.writeFileSync(out, `<!DOCTYPE html><meta charset="utf-8"><title>Brouillons prospection ${today()}</title><style>body{font-family:Arial;max-width:820px;margin:30px auto;padding:0 16px}section{border-bottom:1px solid #ddd;padding:12px 0}pre{white-space:pre-wrap;background:#f6f6f6;padding:12px}small{color:#777;font-weight:normal}</style><h1>${liste.length} emails prêts (${today()})</h1>${blocs.join('')}`);
  console.log(`${liste.length} brouillons écrits dans : ${out}`);
}

// ---------------------------------------------------------------- 4. envoyer
function transport() {
  loadEnv();
  const nodemailer = require(path.join(__dirname, '..', 'api', 'node_modules', 'nodemailer'));
  if (!process.env.BREVO_SMTP_LOGIN || !process.env.BREVO_SMTP_KEY) throw new Error(`Identifiants SMTP manquants : ajoute BREVO_SMTP_LOGIN et BREVO_SMTP_KEY dans ${ENV_FILE}`);
  return nodemailer.createTransport({ host: 'smtp-relay.brevo.com', port: 587, secure: false, auth: { user: process.env.BREVO_SMTP_LOGIN, pass: process.env.BREVO_SMTP_KEY } });
}
function envoyesAujourdhui(db) { return db.envois.filter((e) => e.date.startsWith(today())).length; }

// Email aux couleurs de MALTY (HTML) avec sa version texte pour les messageries qui
// n'affichent pas le HTML. En-tête de désinscription reconnu par Gmail et Outlook.
function options(m, to) {
  return {
    from: `"${CFG.signature.prenom}" <${CFG.signature.email}>`,
    replyTo: CFG.signature.email,
    to, subject: m.subject, text: m.text,
    html: m.html.split('{{LOGO}}').join('cid:logo@maltyprod.com'),
    attachments: [{ filename: 'malty.png', path: path.join(__dirname, 'logo-email.png'), cid: 'logo@maltyprod.com' }],
    headers: { 'List-Unsubscribe': `<mailto:${CFG.signature.email}?subject=STOP>` }
  };
}

async function envoyerLot(db, liste, relance, o) {
  const plafond = Math.min(+(o.max || CFG.maxParJour), CFG.maxParJour) - envoyesAujourdhui(db);
  liste = liste.slice(0, Math.max(0, plafond));
  if (!o.confirmer) {
    console.log(`[SIMULATION] ${liste.length} email(s) partiraient (ajoute --confirmer pour envoyer) :`);
    liste.forEach((p) => console.log(`  - ${p.nom} <${p.email}> (${segment(p)})`));
    return;
  }
  const t = transport();
  for (const p of liste) {
    const m = rediger(p, relance);
    try {
      await t.sendMail(options(m, m.to));
      p.statut = relance ? 'relance' : 'contacte';
      p[relance ? 'relanceLe' : 'contacteLe'] = new Date().toISOString();
      db.envois.push({ date: new Date().toISOString(), id: p.id, email: p.email, relance: !!relance });
      console.log(`  envoyé : ${p.nom} <${p.email}>`);
    } catch (e) { p.erreur = e.message; console.log(`  ÉCHEC : ${p.nom} <${p.email}> — ${e.message}`); }
    saveDb(db);
    await sleep(CFG.pauseEntreEnvoisSec * 1000);
  }
}
async function envoyer(o) { const db = loadDb(); await envoyerLot(db, cibles(db), false, o); }
async function relancer(o) {
  const db = loadDb(); const stop = new Set(db.stop);
  const liste = Object.values(db.prospects).filter((p) => p.statut === 'contacte' && !stop.has(p.email) && daysSince(p.contacteLe) >= CFG.relanceApresJours);
  await envoyerLot(db, liste, true, o);
}

function appels() {
  const db = loadDb();
  const l = Object.values(db.prospects).filter((p) => !p.email && p.tel && segment(p));
  const out = path.join(DATA_DIR, `appels-${today()}.csv`);
  fs.writeFileSync(out, '\ufeffNom;Catégorie;Téléphone;Adresse;Site;Raison\n' + l.map((p) => [p.nom, p.categorie, p.tel, p.adresse, p.site || '', segment(p)].map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(';')).join('\n'));
  console.log(`${l.length} entreprises à appeler : ${out}`);
}

function stop(o) {
  const db = loadDb();
  for (const e of o._ || []) { const m = e.toLowerCase(); if (!db.stop.includes(m)) db.stop.push(m); for (const p of Object.values(db.prospects)) if (p.email === m) p.statut = 'stop'; }
  saveDb(db); console.log('Désinscrits :', (o._ || []).join(', '));
}
function repondu(o) {
  const db = loadDb();
  for (const e of o._ || []) for (const p of Object.values(db.prospects)) if (p.email === e.toLowerCase()) p.statut = 'repondu';
  saveDb(db); console.log('Marqués comme ayant répondu (plus de relance) :', (o._ || []).join(', '));
}

// Envoie à toi-même un exemple réel, pour vérifier la configuration et le rendu.
async function test(o) {
  const db = loadDb(); const p = cibles(db)[0];
  if (!p) throw new Error('Aucun prospect à contacter pour l\'exemple');
  const m = rediger(p);
  const info = await transport().sendMail(options(m, o.a || CFG.signature.email));
  console.log('Email de test envoyé à', o.a || CFG.signature.email, '—', info.response);
}

async function auto(o) {
  await chercher(o);
  await relancer({ ...o, confirmer: true });
  await envoyer({ ...o, confirmer: true });
  appels();
}

function apercu() {
  const db = loadDb(); const c = cibles(db);
  const ex = [c.find((p) => segment(p) === 'sans_site'), c.find((p) => segment(p) === 'site_a_refaire' && p.audit.defauts.length > 1) || c.find((p) => segment(p) === 'site_a_refaire')].filter(Boolean);
  ex.forEach((p, i) => { fs.writeFileSync(path.join(DATA_DIR, `apercu-${i + 1}.html`), rediger(p).html.split('{{LOGO}}').join(CFG.signature.site + '/img/logo-malty-mark.png')); });
  if (ex[0]) fs.writeFileSync(path.join(DATA_DIR, 'apercu-relance.html'), rediger(ex[0], true).html.split('{{LOGO}}').join(CFG.signature.site + '/img/logo-malty-mark.png'));
  console.log('Aperçus écrits dans', DATA_DIR);
}

const CMDS = { apercu, test, chercher, emails, envoyer, relancer, appels, stop, repondu, auto, resume: () => resume(loadDb()) };
const cmd = process.argv[2];
if (!CMDS[cmd]) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 17).join('\n').replace(/^\/\/ ?/gm, '')); process.exit(cmd ? 1 : 0); }
Promise.resolve(CMDS[cmd](args())).catch((e) => { console.error('Erreur :', e.message); process.exit(1); });
