// Tests des annonces du site (bandeau) — cloisonnement lecture/écriture.
// Aucun réseau, aucune base : `node tests/notices.test.js`
// PORTFOLIO_TOKEN défini par le test lui-même (jeton de service).

process.env.JWT_SECRET = 'secret-de-test-suffisamment-long';
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
process.env.PORTFOLIO_TOKEN = 'jeton-de-service-de-test';
delete process.env.ADMIN_USERNAME;
delete process.env.ADMIN_PASSWORD;
delete process.env.KV_REST_API_URL;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.BREVO_SMTP_LOGIN;

const path = require('path');
const API = path.join(__dirname, '..', 'api') + path.sep;
const admin = require(API + 'admin.js');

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

async function call(method, action, body, bearer) {
  const res = makeRes();
  const req = {
    method: method,
    url: '/api/admin?action=' + action,
    headers: { host: 'www.maltyprod.com' },
    body: body || {}
  };
  if (bearer) req.headers.authorization = 'Bearer ' + bearer;
  await admin(req, res);
  return res;
}

// --- Simulations pour api/maintenance.js (Redis + emails + Telegram) ---
const memStore = new Map();
const mailsClient = [];
const tgRecues = [];

async function simuleMaintenance() {
  process.env.KV_REST_API_URL = 'https://redis-de-test.example';
  process.env.KV_REST_API_TOKEN = 'token-redis-de-test';

  // fetch → Redis en memoire (meme protocole que Upstash : /get/<cle>, /set/<cle>)
  const vraiFetch = global.fetch;
  global.fetch = async function (url, opts) {
    const u = String(url);
    if (u.indexOf('/set/') !== -1) {
      memStore.set(decodeURIComponent(u.slice(u.indexOf('/set/') + 5)), opts && opts.body);
      return { json: async function () { return { result: 'OK' }; } };
    }
    if (u.indexOf('/get/') !== -1) {
      const key = decodeURIComponent(u.slice(u.indexOf('/get/') + 5));
      const brut = memStore.has(key) ? memStore.get(key) : null;
      let val = brut;
      if (typeof brut === 'string') { try { val = JSON.parse(brut); } catch (e) { val = brut; } }
      return { json: async function () { return { result: val }; } };
    }
    return { json: async function () { return { result: null }; } };
  };

  // nodemailer + telegram simules AVANT le chargement de l'API
  const nodemailerPath = require.resolve('nodemailer', { paths: [API] });
  const telegramPath = require.resolve(API + 'telegram.js');
  const cacheAvant1 = require.cache[nodemailerPath];
  const cacheAvant2 = require.cache[telegramPath];
  require.cache[nodemailerPath] = {
    id: nodemailerPath, filename: nodemailerPath, loaded: true, exports: {
      createTransport: function () {
        return {
          sendMail: async function (m) {
            if (String(m.to).indexOf('client-test@') === 0) mailsClient.push(m);
            return { messageId: 'msg-' + (mailsClient.length + tgRecues.length) };
          }
        };
      }
    }
  };
  require.cache[telegramPath] = {
    id: telegramPath, filename: telegramPath, loaded: true, exports: {
      notifyMaintenanceRequest: async function (payload, id) { tgRecues.push({ payload: payload, id: id }); }
    }
  };
  delete require.cache[require.resolve(API + 'maintenance.js')];
  const maintenance = require(API + 'maintenance.js');

  const res = makeRes();
  await maintenance({
    method: 'POST',
    headers: { origin: 'https://www.maltyprod.com' },
    body: {
      clientName: 'Client Test',
      clientEmail: 'client-test@example.com',
      type: 'modification',
      description: 'Je souhaite modifier la page tarifs',
      priority: 'high'
    }
  }, res);

  // Restauration a faire APRES l'lecture admin (le meme fetch simule sert aux deux)
  const restaurer = function () {
    global.fetch = vraiFetch;
    if (cacheAvant1) require.cache[nodemailerPath] = cacheAvant1; else delete require.cache[nodemailerPath];
    if (cacheAvant2) require.cache[telegramPath] = cacheAvant2; else delete require.cache[telegramPath];
    delete require.cache[require.resolve(API + 'maintenance.js')];
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
  };
  return { res: res, restaurer: restaurer };
}

(async () => {
  console.log('\n1. Lecture publique');
  let r = await call('GET', 'notices');
  check('notices sans auth → 200', r.statusCode === 200, r.body);
  check('notices renvoie un tableau', Array.isArray(r.body && r.body.notices), r.body);
  check('notices publie un cache court',
    /max-age=30/.test(r.headers['Cache-Control'] || ''), r.headers['Cache-Control']);

  console.log('\n2. Écriture refusée sans jeton');
  r = await call('POST', 'noticeAdd', { title: 'x', message: 'y' });
  check('noticeAdd sans jeton → 401', r.statusCode === 401, r.body);
  r = await call('POST', 'noticeDel', { id: 'n1' });
  check('noticeDel sans jeton → 401', r.statusCode === 401, r.body);
  r = await call('GET', 'noticeList');
  check('noticeList sans jeton → 401', r.statusCode === 401, r.body);

  console.log('\n3. Écriture refusée avec un mauvais jeton');
  r = await call('POST', 'noticeAdd', { title: 'x', message: 'y' }, 'mauvais-jeton');
  check('noticeAdd mauvais jeton → 401', r.statusCode === 401, r.body);

  console.log('\n4. Écriture acceptée avec le jeton de service');
  r = await call('POST', 'noticeAdd', { title: 'Annonce test', message: 'Message de test', level: 'danger' },
    process.env.PORTFOLIO_TOKEN);
  check('noticeAdd bon jeton → 200', r.statusCode === 200, r.body);
  check('noticeAdd renvoie ok', !!(r.body && r.body.ok), r.body);
  check('niveau reconnu', r.body && r.body.notice && r.body.notice.level === 'danger', r.body);
  check('id généré', !!(r.body && r.body.notice && r.body.notice.id), r.body);

  r = await call('POST', 'noticeAdd', { title: '', message: '' }, process.env.PORTFOLIO_TOKEN);
  check('titre/message vides → 400', r.statusCode === 400, r.body);

  r = await call('POST', 'noticeAdd', { title: 't', message: 'm', expiresAt: 'pas-une-date' },
    process.env.PORTFOLIO_TOKEN);
  check('date de fin invalide → 400', r.statusCode === 400, r.body);

  r = await call('POST', 'noticeDel', { id: '' }, process.env.PORTFOLIO_TOKEN);
  check('noticeDel sans id → 400', r.statusCode === 400, r.body);

  r = await call('GET', 'noticeList', null, process.env.PORTFOLIO_TOKEN);
  check('noticeList bon jeton → 200', r.statusCode === 200, r.body);

  console.log('\n5. Le jeton de service n\'ouvre PAS le reste de l\'admin');
  for (const action of ['users', 'stats', 'testRedis', 'requests', 'maintenance']) {
    r = await call('GET', action, null, process.env.PORTFOLIO_TOKEN);
    check(action + ' avec jeton → 401', r.statusCode === 401, r.body);
  }
  r = await call('POST', 'deleteAllUsers', {}, process.env.PORTFOLIO_TOKEN);
  check('deleteAllUsers avec jeton → 401', r.statusCode === 401, r.body);

  console.log('\n6. Une demande envoyee depuis l\'espace client atterrit dans la liste du Pilotage');
  // Meme chemin que espace-client.html : POST /api/maintenance avec
  // { clientName, clientEmail, type, description, priority }.
  const sim = await simuleMaintenance();
  check('POST /api/maintenance → 200', sim.res.statusCode === 200, sim.res.body);

  // Lecture de la meme liste que le dashboard (session admin)
  const { createAdminToken } = require(API + 'lib.js');
  const cookieAdmin = 'admin_token=' + createAdminToken('admin', 'pass', 'admin', 'pass');
  const resReq = makeRes();
  await admin({
    method: 'GET', url: '/api/admin?action=requests',
    headers: { host: 'www.maltyprod.com', cookie: cookieAdmin }
  }, resReq);
  sim.restaurer();
  check('requests admin → 200', resReq.statusCode === 200, resReq.body);
  const liste = (resReq.body && resReq.body.requests) || [];
  const trouvee = liste.find(function (x) { return x && x.email === 'client-test@example.com'; });
  check('la demande est lisible dans le Pilotage', Boolean(trouvee), liste.map(function (x) { return x && x.email; }));
  check('nom du client conserve', trouvee && trouvee.nom === 'Client Test', trouvee);
  check('message conserve', trouvee && trouvee.message === 'Je souhaite modifier la page tarifs', trouvee);
  check('type en francais', trouvee && trouvee.type === 'Maintenance — Modification', trouvee && trouvee.type);
  check('priorite conservee', trouvee && trouvee.priority === 'high', trouvee && trouvee.priority);
  check('statut en attente', trouvee && trouvee.status === 'pending', trouvee && trouvee.status);
  check('date renseignee', Boolean(trouvee && trouvee.date), trouvee && trouvee.date);
  check('id present (pour repondre depuis le Pilotage)', Boolean(trouvee && trouvee.id), trouvee && trouvee.id);
  check('confirmation envoyee au client', mailsClient.length === 1 && mailsClient[0].to === 'client-test@example.com', mailsClient.length);
  check('notification Telegram envoyee', tgRecues.length === 1, tgRecues.length);

  console.log('\n' + ok + ' OK / ' + ko + ' KO');
  process.exit(ko ? 1 : 0);
})();
