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

  console.log('\n' + ok + ' OK / ' + ko + ' KO');
  process.exit(ko ? 1 : 0);
})();
