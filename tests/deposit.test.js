// Tests de l'acompte de 50 % (action 'deposit' de api/checkout.js).
// Aucun réseau : le module stripe est remplacé par un doublon qui enregistre
// les paramètres de la session. `node tests/deposit.test.js`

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

// ---- Doublon de stripe : on intercepte require('stripe') ----
const stripePath = require.resolve('stripe', { paths: [API] });
const created = []; // sessions créées par le test
const stripeMock = function () {
  return {
    checkout: {
      sessions: {
        create: async function (args) {
          created.push(args);
          return { id: 'cs_test_mock', url: 'https://checkout.stripe.com/c/pay/cs_test_mock' };
        }
      }
    }
  };
};
const fakeModule = new Module(stripePath);
fakeModule.filename = stripePath;
fakeModule.loaded = true;
fakeModule.exports = stripeMock;
require.cache[stripePath] = fakeModule;

const checkout = require(API + 'checkout.js');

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

async function call(method, body, origin) {
  const res = makeRes();
  const req = {
    method: method,
    url: '/api/checkout',
    headers: { host: 'www.maltyprod.com' },
    body: body || {}
  };
  if (origin) req.headers.origin = origin;
  await checkout(req, res);
  return res;
}

(async () => {
  console.log('\n1. Méthodes');
  let r = await call('GET');
  check('GET → 405', r.statusCode === 405, r.body);
  r = await call('OPTIONS');
  check('OPTIONS → 200', r.statusCode === 200, r.body);

  console.log('\n2. Validations de l\'acompte');
  r = await call('POST', { action: 'deposit', pack: 'inconnu', email: 'a@b.fr' });
  check('pack inconnu → 400', r.statusCode === 400, r.body);
  r = await call('POST', { action: 'deposit', pack: 'landing', email: 'pas-un-email' });
  check('email invalide → 400', r.statusCode === 400, r.body);
  r = await call('POST', { action: 'deposit', pack: 'landing' });
  check('email absent → 400', r.statusCode === 400, r.body);

  console.log('\n3. Montants : 50 % du prix, calculés côté serveur');
  const expect = { landing: 7500, portfolio: 17500, vitrine: 30000, premium: 47500, 'mobile-app': 60000 };
  for (const [pack, amount] of Object.entries(expect)) {
    created.length = 0;
    r = await call('POST', { action: 'deposit', pack, email: 'client@test.fr', name: 'Test' }, 'https://www.maltyprod.com');
    check(pack + ' → 200 avec ' + amount / 100 + ' €', r.statusCode === 200 && r.body && r.body.amount === amount, r.body);
    check(pack + ' → URL Stripe renvoyée', !!(r.body && r.body.url && r.body.url.indexOf('stripe.com') !== -1), r.body);
    check(pack + ' → session créée avec le bon montant',
      created.length === 1 && created[0].line_items[0].price_data.unit_amount === amount, created[0] && created[0].line_items[0].price_data);
  }

  console.log('\n4. Paramètres de la session Stripe (landing)');
  created.length = 0;
  r = await call('POST', { action: 'deposit', pack: 'landing', email: 'client@test.fr', name: 'Jean' }, 'https://www.maltyprod.com');
  const s = created[0];
  check('mode payment (pas abonnement)', s.mode === 'payment', s.mode);
  check('currency eur', s.line_items[0].price_data.currency === 'eur');
  check('nom du produit = acompte 50 %', /Acompte 50/.test(s.line_items[0].price_data.product_data.name), s.line_items[0].price_data.product_data);
  check('description mentionne le solde', /Solde de 75 €/.test(s.line_items[0].price_data.product_data.description), s.line_items[0].price_data.product_data.description);
  check('email du client', s.customer_email === 'client@test.fr', s.customer_email);
  check('success_url = merci avec acompte=1 et amount=75',
    /merci\.html\?acompte=1&pack=landing&amount=75/.test(s.success_url), s.success_url);
  check('success_url contient session_id', /session_id=\{CHECKOUT_SESSION_ID\}/.test(s.success_url), s.success_url);
  check('cancel_url = brief avec le pack', s.cancel_url === 'https://www.maltyprod.com/brief.html?pack=landing', s.cancel_url);
  check('metadata type=acompte', s.metadata && s.metadata.type === 'acompte', s.metadata);
  check('metadata pack + email', s.metadata.pack === 'landing' && s.metadata.email === 'client@test.fr', s.metadata);

  console.log('\n5. Le flux abonnement existant est intact');
  r = await call('POST', { plan: '', email: '' });
  check('sans action ni plan → 400 (comportement d\'origine)',
    r.statusCode === 400 && r.body && /Plan and email required/.test(r.body.error), r.body);
  r = await call('POST', { email: 'x@y.fr' });
  check('plan manquant → 400', r.statusCode === 400, r.body);

  console.log('\n' + ok + ' OK / ' + ko + ' KO');
  process.exit(ko ? 1 : 0);
})();
