// Tests de l'API d'authentification (api/auth.js).
// Le module ./lib est remplacé par une mémoire vive : aucun réseau, aucune base.
// `node tests/auth.test.js`
//
// Raison d'être de cette suite : l'action 'check' (vérification silencieuse de
// session, appelée par js/auth-guard.js sur chaque page) plantait en 500 car la
// variable `token` n'était jamais déclarée dans le handler.

process.env.JWT_SECRET = 'secret-de-test-suffisamment-long';
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
delete process.env.ADMIN_USERNAME;
delete process.env.ADMIN_PASSWORD;
delete process.env.KV_REST_API_URL;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.BREVO_SMTP_LOGIN;

const path = require('path');
const Module = require('module');
const API = path.join(__dirname, '..', 'api') + path.sep;

// ---- Doublon de lib : mémoire vive + vraies fonctions de mot de passe ----
const realLib = require(API + 'lib.js');
const store = new Map();
const clone = function (v) { return v === null || v === undefined ? v : JSON.parse(JSON.stringify(v)); };
let emailOk = true; // bascule pour simuler une panne SMTP

const libPath = require.resolve(API + 'lib.js');
const libMock = Object.assign({}, realLib, {
  assertConfigured: function () {},
  setCors: function () {},
  sendEmail: async function () { return emailOk ? { ok: true, id: 'mock' } : { ok: false, error: 'SMTP KO' }; },
  rGet: async function (k) { return store.has(k) ? clone(store.get(k)) : null; },
  rSet: async function (k, v) { store.set(k, clone(v)); },
  rDel: async function (k) { store.delete(k); },
  rSetEx: async function (k, v, seconds) { store.set(k, clone(v)); }
});
const fakeLib = new Module(libPath);
fakeLib.filename = libPath;
fakeLib.loaded = true;
fakeLib.exports = libMock;
require.cache[libPath] = fakeLib;

const auth = require(API + 'auth.js');

let ok = 0, ko = 0;
function check(label, cond, extra) {
  if (cond) { ok++; console.log('  OK   ' + label); }
  else { ko++; console.log('  KO   ' + label + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
}

function makeRes() {
  return {
    headers: {}, statusCode: 200, body: undefined,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    end() { return this; }
  };
}

async function call(body) {
  const res = makeRes();
  const req = { method: 'POST', body: body, headers: { 'x-forwarded-for': '127.0.0.1' } };
  await auth(req, res);
  return res;
}

(async function () {
  // ---------- 1. Vérification de session (check) --------------------------
  console.log('\n1. check — vérification de session');
  let r = await call({ action: 'check' });
  check('sans email ni token → 400 (et non 500)', r.statusCode === 400, r.body);
  r = await call({ action: 'check', email: 'a@b.fr' });
  check('sans token → 400', r.statusCode === 400, r.body);
  r = await call({ action: 'check', email: 'a@b.fr', token: 'bidon' });
  check('token inconnu → 401', r.statusCode === 401, r.body);

  store.set('user:a@b.fr', { nom: 'Jean', email: 'a@b.fr', phone: '0600000000', token: 'bon-jeton', password: libMock.hashPassword('MotDePasse1') });
  r = await call({ action: 'check', email: 'A@B.FR', token: 'bon-jeton' });
  check('email en majuscules accepté', r.statusCode === 200 && r.body.ok === true, r.body);
  check('réponse ok contient le profil', r.body.user && r.body.user.nom === 'Jean' && r.body.user.email === 'a@b.fr', r.body.user);
  check('le mot de passe ne fuit pas dans la réponse', !JSON.stringify(r.body).includes('password'), r.body);
  r = await call({ action: 'check', email: 'a@b.fr', token: 'bon-jeton-2' });
  check('jeton périmé → 401', r.statusCode === 401, r.body);

  // ---------- 2. Déconnexion ---------------------------------------------
  console.log('\n2. logout');
  r = await call({ action: 'logout', email: 'a@b.fr' });
  check('logout → 200', r.statusCode === 200 && r.body.ok === true, r.body);
  check('le jeton est effacé côté serveur', store.get('user:a@b.fr').token === null, store.get('user:a@b.fr'));
  store.get('user:a@b.fr').token = 'bon-jeton';

  // ---------- 3. Profil ---------------------------------------------------
  console.log('\n3. updateProfile');
  r = await call({ action: 'updateProfile', email: 'a@b.fr' });
  check('sans token → 400', r.statusCode === 400, r.body);
  r = await call({ action: 'updateProfile', email: 'a@b.fr', token: 'mauvais', newNom: 'X', newEmail: 'a@b.fr' });
  check('mauvais jeton → 401', r.statusCode === 401, r.body);
  r = await call({ action: 'updateProfile', email: 'a@b.fr', token: 'bon-jeton', newNom: 'Jean Dupont', newEmail: 'a@b.fr', newPhone: '0611111111' });
  check('profil mis à jour → 200', r.statusCode === 200 && r.body.ok === true, r.body);
  check('nom enregistré', store.get('user:a@b.fr').nom === 'Jean Dupont', store.get('user:a@b.fr'));
  store.set('user:existant@b.fr', { nom: 'Autre', email: 'existant@b.fr', token: 't' });
  r = await call({ action: 'updateProfile', email: 'a@b.fr', token: 'bon-jeton', newNom: 'Jean', newEmail: 'existant@b.fr' });
  check('email déjà pris → 409', r.statusCode === 409, r.body);
  check('le compte d’origine est intact', !!store.get('user:a@b.fr'), store.get('user:a@b.fr'));

  // ---------- 4. Mot de passe --------------------------------------------
  console.log('\n4. changePassword');
  r = await call({ action: 'changePassword', email: 'a@b.fr', token: 'bon-jeton' });
  check('champs manquants → 400', r.statusCode === 400, r.body);
  r = await call({ action: 'changePassword', email: 'a@b.fr', token: 'mauvais', oldPassword: 'MotDePasse1', newPassword: 'Nouveau123' });
  check('mauvais jeton → 401', r.statusCode === 401, r.body);
  r = await call({ action: 'changePassword', email: 'a@b.fr', token: 'bon-jeton', oldPassword: 'FauxMotDePasse', newPassword: 'Nouveau123' });
  check('ancien mot de passe faux → 401', r.statusCode === 401, r.body);
  r = await call({ action: 'changePassword', email: 'a@b.fr', token: 'bon-jeton', oldPassword: 'MotDePasse1', newPassword: 'Nouveau123' });
  check('changement accepté → 200', r.statusCode === 200 && r.body.ok === true, r.body);
  check('nouveau hash enregistré', libMock.verifyPassword('Nouveau123', store.get('user:a@b.fr').password) === true);

  // ---------- 5. Actions sans session -------------------------------------
  console.log('\n5. Divers');
  r = await call({ action: 'inconnue' });
  check('action inconnue → 400', r.statusCode === 400, r.body);
  const resGet = makeRes();
  await auth({ method: 'GET', headers: {} }, resGet);
  check('GET refusé → 405', resGet.statusCode === 405, resGet.body);

  // ---------- 6. Inscription et emails ------------------------------------
  console.log('\n6. Inscription, vérification, connexion');
  const em = 'nouveau@b.fr';
  r = await call({ action: 'register', email: em, password: 'MotDePasse1', nom: 'Paul', phone: '0622222222' });
  check('inscription acceptée → 200', r.statusCode === 200 && r.body.ok === true, r.body);
  check('le code est stocké côté serveur', !!(store.get('verify:' + em) || {}).code, store.get('verify:' + em));

  emailOk = false;
  r = await call({ action: 'resend-code', email: em });
  check('renvoi de code + email KO → 502', r.statusCode === 502, r.body);
  emailOk = true;
  r = await call({ action: 'resend-code', email: em });
  check('renvoi de code OK → 200', r.statusCode === 200 && r.body.ok === true, r.body);
  r = await call({ action: 'resend-code', email: 'jamais-inscrit@b.fr' });
  check('renvoi sans inscription → 400', r.statusCode === 400, r.body);

  const code = (store.get('verify:' + em) || {}).code; // dernier code envoyé
  r = await call({ action: 'verify-email', email: em, code: code || '' });
  check('code valide → compte créé avec jeton', r.statusCode === 200 && !!r.body.token, r.body);
  check('le mot de passe n’est pas stocké en clair', String((store.get('user:' + em) || {}).password).indexOf('MotDePasse1') === -1);
  r = await call({ action: 'login', email: em, password: 'MotDePasse1' });
  check('connexion avec le bon mot de passe → 200', r.statusCode === 200 && r.body.ok === true, r.body);
  r = await call({ action: 'login', email: em, password: 'Mauvais' });
  check('mauvais mot de passe → 401', r.statusCode === 401, r.body);
  r = await call({ action: 'register', email: em, password: 'MotDePasse1', nom: 'Paul' });
  check('email déjà inscrit → 409', r.statusCode === 409, r.body);

  // ---------- 7. Panne SMTP ----------------------------------------------
  console.log('\n7. Panne SMTP signalée (et non masquée)');
  emailOk = false;
  r = await call({ action: 'register', email: 'echec@b.fr', password: 'MotDePasse1', nom: 'Zoé' });
  check('inscription + email KO → 502', r.statusCode === 502, r.body);
  check('message d’erreur lisible côté client', /email/i.test(r.body.error || ''), r.body);
  check('aucun code fantôme conservé', !store.has('verify:echec@b.fr'), store.get('verify:echec@b.fr'));
  r = await call({ action: 'forgot-password', email: em });
  check('réinitialisation + email KO → 502', r.statusCode === 502, r.body);
  r = await call({ action: 'forgot-password', email: 'introuvable@b.fr' });
  check('compte inconnu → réponse neutre 200', r.statusCode === 200, r.body);
  emailOk = true;
  r = await call({ action: 'forgot-password', email: em });
  check('réinitialisation OK → 200', r.statusCode === 200 && r.body.ok === true, r.body);

  console.log('\n' + ok + ' OK / ' + ko + ' KO');
  process.exit(ko ? 1 : 0);
})().catch(function (e) {
  console.error('ERREUR', e);
  process.exit(1);
});
