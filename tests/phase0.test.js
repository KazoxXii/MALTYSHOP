// Tests de la Phase 0 — socle et sécurité de l'API.
// Aucun réseau, aucune base : `node tests/phase0.test.js`
// (JWT_SECRET et STRIPE_SECRET_KEY définis par le test lui-même)

process.env.JWT_SECRET = 'secret-de-test-suffisamment-long';
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
delete process.env.ADMIN_USERNAME;
delete process.env.ADMIN_PASSWORD;
delete process.env.KV_REST_API_URL;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.BREVO_SMTP_LOGIN;

const path = require('path');
const API = path.join(__dirname, '..', 'api') + path.sep;
const lib = require(API + 'lib');
const session = lib, password = lib, http = lib, redis = lib;

let ok = 0, ko = 0;
function check(label, cond, extra) {
  if (cond) { ok++; console.log('  OK   ' + label); }
  else { ko++; console.log('  KO   ' + label + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
}

// ---------- 1. Session admin --------------------------------------------
console.log('\n1. Session admin (HMAC)');
const tok = session.createAdminToken('admin', 'motdepasse', 'admin', 'motdepasse');
check('jeton créé', typeof tok === 'string' && tok.indexOf('.') > 0);
check('jeton valide vérifié', session.verifyAdminToken(tok) === true);
check('jeton falsifié refusé', session.verifyAdminToken(tok.slice(0, -2) + 'aa') === false);
check('jeton vide refusé', session.verifyAdminToken('') === false);
check('jeton nul refusé', session.verifyAdminToken(null) === false);
check('mauvais mot de passe → null', session.createAdminToken('admin', 'faux', 'admin', 'motdepasse') === null);
check('mauvais identifiant → null', session.createAdminToken('root', 'motdepasse', 'admin', 'motdepasse') === null);

// ---------- 2. Signature des liens d'action ------------------------------
console.log('\n2. Liens d\'action scellés (bouton Telegram)');
const sig = session.signAction('accept', 'req-42');
check('signature générée', typeof sig === 'string' && sig.length === 32);
check('bonne signature acceptée', session.verifyAction('accept', 'req-42', sig) === true);
check('mauvaise signature refusée', session.verifyAction('accept', 'req-42', 'x'.repeat(32)) === false);
check('autre action refusée', session.verifyAction('delete', 'req-42', sig) === false);
check('autre id refusé', session.verifyAction('accept', 'req-43', sig) === false);
check('signature absente refusée', session.verifyAction('accept', 'req-42', null) === false);

// ---------- 3. Mots de passe --------------------------------------------
console.log('\n3. Mots de passe (scrypt + migration)');
const h = password.hashPassword('MonMotDePasse123');
check('format scrypt$', h.indexOf('scrypt$') === 0);
check('sel unique à chaque hash', h !== password.hashPassword('MonMotDePasse123'));
check('bon mot de passe accepté', password.verifyPassword('MonMotDePasse123', h) === true);
check('mauvais mot de passe refusé', password.verifyPassword('AutreMotDePasse', h) === false);
const legacy = password.legacyHash('AncienMotDePasse');
check('ancien hash SHA-256 accepté', password.verifyPassword('AncienMotDePasse', legacy) === true);
check('ancien hash, mauvais mdp refusé', password.verifyPassword('faux', legacy) === false);
check('migration requise pour l\'ancien format', password.needsMigration(legacy) === true);
check('pas de migration pour scrypt', password.needsMigration(h) === false);
check('hash corrompu refusé', password.verifyPassword('x', 'scrypt$abc') === false);
check('hash absent refusé', password.verifyPassword('x', '') === false);

// ---------- 4. HTTP -------------------------------------------------------
console.log('\n4. Cookies / CORS');
check('cookies parsés', JSON.stringify(http.readCookies({ headers: { cookie: 'a=1; b=2' } })) === JSON.stringify({ a: '1', b: '2' }));
check('cookie absent → objet vide', Object.keys(http.readCookies({ headers: {} })).length === 0);
let hdr = {};
http.setSessionCookie({ setHeader: (k, v) => { hdr[k] = v; } }, 'admin_token', 'abc', 86400);
check('cookie HttpOnly', /HttpOnly/.test(hdr['Set-Cookie']));
check('cookie Secure', /Secure/.test(hdr['Set-Cookie']));
check('cookie SameSite=Strict', /SameSite=Strict/.test(hdr['Set-Cookie']));
check('Max-Age 86400', /Max-Age=86400/.test(hdr['Set-Cookie']));
check('origine live acceptée', (function () {
  let c = {};
  http.setCors({ headers: { origin: 'https://www.maltyprod.com' } }, { setHeader: (k, v) => { c[k] = v; } });
  return c['Access-Control-Allow-Origin'] === 'https://www.maltyprod.com';
})());
let cors = {};
http.setCors({ headers: { origin: 'https://evil.example' } }, { setHeader: (k, v) => { cors[k] = v; } });
check('origine étrangère non réfléchie', cors['Access-Control-Allow-Origin'] === 'https://www.maltyprod.com', cors['Access-Control-Allow-Origin']);
check('Vary: Origin présent', cors['Vary'] === 'Origin');

// ---------- 5. Redis (sans configuration) --------------------------------
console.log('\n5. Stockage');
check('non configuré', redis.isConfigured() === false);
check('assertConfigured lève', (function () { try { redis.assertConfigured(); return false; } catch (e) { return true; } })());

// ---------- 6. API admin : actions protégées -----------------------------
console.log('\n6. API admin — cloisonnement des actions');
const admin = require(API + 'admin.js');

function makeRes() {
  return {
    headers: {}, statusCode: 200, body: undefined, headersSent: false,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    end() { return this; }
  };
}
async function call(method, query, cookie) {
  const res = makeRes();
  const req = {
    method: method,
    url: '/api/admin' + (query || ''),
    headers: { host: 'www.maltyprod.com', cookie: cookie || '' },
    body: {}
  };
  await admin(req, res);
  return res;
}

(async () => {
  let r = await call('GET', '?action=testRedis');
  check('testRedis sans session → 401', r.statusCode === 401, r.body);

  r = await call('POST', '?action=ai-reply');
  check('ai-reply sans session → 401', r.statusCode === 401, r.body);

  r = await call('GET', '?action=setupWebhook');
  check('setupWebhook sans session → 401', r.statusCode === 401, r.body);

  r = await call('GET', '?action=users');
  check('users sans session → 401', r.statusCode === 401, r.body);

  r = await call('GET', '?action=accept&id=req-42');
  check('accept sans signature → 401', r.statusCode === 401, r.body);

  r = await call('GET', '?action=accept&id=req-42&k=mauvaise');
  check('accept mauvaise signature → 401', r.statusCode === 401, r.body);

  r = await call('GET', '?action=accept&id=req-42&k=' + session.signAction('accept', 'req-42'));
  check('accept bonne signature → plus loin que 401', r.statusCode !== 401, r.body);

  r = await call('GET', '?action=check');
  check('check sans cookie → 401', r.statusCode === 401 && r.body.authenticated === false, r.body);

  r = await call('POST', '?action=login');
  check('login sans identifiants → 400', r.statusCode === 400, r.body);

  r = await call('OPTIONS', '');
  check('preflight → 200', r.statusCode === 200);

  check('rGet sans stockage → null', (await redis.rGet('nimporte')) === null);

  console.log('\n' + ok + ' OK / ' + ko + ' KO');
  process.exit(ko ? 1 : 0);
})();
