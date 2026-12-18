// Socle partagé de l'API — voir api/lib/ (Redis, HTTP, session, notifications)
const { getRedis, rGet: redisGet, rSet: redisSet, rDel: redisDel, setCors, readCookies, setSessionCookie, createAdminToken, verifyAdminToken, verifyAction, hasServiceToken, sendEmail } = require('./lib');
const { sendTelegram } = require('./telegram');

const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || '').trim();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

async function isRateLimited(ip) {
  const key = 'admin:fail:' + ip;
  const data = await redisGet(key);
  if (!data) return false;
  if (Date.now() > (data.resetAt || 0)) {
    await redisDel(key);
    return false;
  }
  return (data.fails || 0) >= 5;
}

async function recordFailure(ip) {
  const key = 'admin:fail:' + ip;
  const data = await redisGet(key);
  const now = Date.now();
  let fails = (data && now < (data.resetAt || 0)) ? (data.fails || 0) : 0;
  fails += 1;
  await redisSet(key, { fails, resetAt: now + 15 * 60 * 1000 });
}

async function clearFailures(ip) {
  await redisDel('admin:fail:' + ip);
}

module.exports = async (req, res) => {
  setCors(req, res, { credentials: true });

  if (req.method === 'OPTIONS') return res.status(200).end();

  const url = new URL(req.url, `https://${req.headers.host}`);
  const action = url.searchParams.get('action');

  // AUTH: Login
  if (req.method === 'POST' && action === 'login') {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'Identifiant et mot de passe requis' });

    const ip = req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || 'Inconnue';

    if (await isRateLimited(ip)) {
      await sendTelegram(`✕ CONNEXION BLOQUÉE (trop de tentatives)\n\nIP: ${ip}\nDate: ${new Date().toLocaleString('fr-FR', {timeZone: 'Europe/Paris'})}`);
      return res.status(429).json({ error: 'Trop de tentatives. Réessayez dans 15 minutes.' });
    }

    if (!ADMIN_USERNAME || !ADMIN_PASSWORD) {
      await sendTelegram(`CONFIG ADMIN MANQUANTE\n\nLes variables ADMIN_USERNAME / ADMIN_PASSWORD ne sont pas définies sur le serveur.\nDate: ${new Date().toLocaleString('fr-FR', {timeZone: 'Europe/Paris'})}`);
      return res.status(401).json({ error: 'Connexion refusée' });
    }

    const token = createAdminToken(username, password, ADMIN_USERNAME, ADMIN_PASSWORD);
    if (!token) {
      await recordFailure(ip);
      await sendTelegram(`TENTATIVE CONNEXION ECHEC\n\nIdentifiant: "${username}"\nIP: ${ip}\nDate: ${new Date().toLocaleString('fr-FR', {timeZone: 'Europe/Paris'})}`);
      return res.status(401).json({ error: 'Identifiant ou mot de passe incorrect' });
    }

    await clearFailures(ip);
    setSessionCookie(res, 'admin_token', token, 86400);
    await sendTelegram(`CONNEXION ADMIN\n\nIP: ${ip}\nDate: ${new Date().toLocaleString('fr-FR', {timeZone: 'Europe/Paris'})}`);
    return res.status(200).json({ ok: true });
  }

  // AUTH: Check session
  if (req.method === 'GET' && action === 'check') {
    const token = readCookies(req).admin_token || null;
    if (verifyAdminToken(token)) return res.status(200).json({ authenticated: true });
    return res.status(401).json({ authenticated: false });
  }

  // AUTH: Logout
  if (req.method === 'POST' && action === 'logout') {
    setSessionCookie(res, 'admin_token', '', 0);
    return res.status(200).json({ ok: true });
  }

  // ACTION SCELLÉE — ouverte depuis le bouton Telegram (pas de cookie admin),
  // mais uniquement si la signature `k` générée par le serveur correspond.
  if (req.method === 'GET' && action === 'accept') {
    const requestId = url.searchParams.get('id');
    const sig = url.searchParams.get('k');
    if (!requestId) return res.status(400).json({ error: 'Missing id' });
    if (!verifyAction('accept', requestId, sig)) {
      return res.status(401).json({ error: 'Lien non valide ou expiré' });
    }

    const r = await redisGet('request:' + requestId);
    if (!r) return res.status(404).json({ error: 'Demande introuvable' });
    if (r.status === 'accepted') return res.status(200).json({ ok: true, message: 'Déjà acceptée' });

    r.status = 'accepted';
    r.respondedAt = new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
    await redisSet('request:' + requestId, r);

    let emailOk = false;
    try {
      const emailRes = await sendEmail(r.email, '[MALTY] Votre demande a été acceptée ✓', acceptEmailHtml(r.nom, r.type, r.message));
      emailOk = emailRes && emailRes.id;
    } catch(e) { console.error('Email error:', e.message); }

    await sendTelegram(`✓ DEMANDE ACCEPTÉE\n\nClient: ${r.nom}\nEmail: ${r.email}\nType: ${r.type}\nDate: ${r.respondedAt}\nEmail: ${emailOk ? 'Envoyé' : 'Échoué'}`);

    return res.status(200).json({ ok: true, emailSent: emailOk });
  }

  // TRACK VISITOR (public, no auth)
  if (req.method === 'POST' && action === 'track-visit') {
    try {
      const ip = req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || 'Inconnu';
      const { page, referrer, screen, lang, ua, lat, lon } = req.body || {};

      let geo = {};
      try {
        const geoRes = await fetch('http://ip-api.com/json/' + ip + '?fields=status,country,countryCode,regionName,city,lat,lon,isp,org,as,mobile,proxy,hosting');
        geo = await geoRes.json();
      } catch(e) {}

      const now = new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
      const country = geo.status === 'success' ? geo.country : 'Inconnu';
      const city = geo.status === 'success' ? geo.city : 'Inconnu';
      const region = geo.status === 'success' ? geo.regionName : '';
      const isp = geo.status === 'success' ? geo.isp : '';
      const isProxy = geo.proxy ? 'VPN/Proxy' : '';
      const isHosting = geo.hosting ? 'Serveur' : '';
      const isMobile = geo.mobile ? 'Mobile' : 'Desktop';
      const finalLat = lat || geo.lat;
      const finalLon = lon || geo.lon;
      const coords = finalLat && finalLon ? `https://maps.google.com/?q=${finalLat},${finalLon}` : '';

      let browserInfo = '';
      if (ua) {
        if (ua.includes('iPhone')) browserInfo = 'iPhone';
        else if (ua.includes('Android')) browserInfo = 'Android';
        else if (ua.includes('iPad')) browserInfo = 'iPad';
        else if (ua.includes('Mac')) browserInfo = 'Mac';
        else if (ua.includes('Windows')) browserInfo = 'Windows';
        else if (ua.includes('Linux')) browserInfo = 'Linux';
        else browserInfo = '' + ua.substring(0, 50);
      }

      let msg = `NOUVEAU VISITEUR\n\n`;
      msg += `${city}, ${region}, ${country}\n`;
      msg += `IP: ${ip}\n`;
      msg += `FAI: ${isp}\n`;
      msg += `${isMobile}\n`;
      if (browserInfo) msg += `${browserInfo}\n`;
      if (isProxy) msg += `${isProxy}\n`;
      if (isHosting) msg += `${isHosting}\n`;
      msg += `Page: ${page || '—'}\n`;
      msg += `Source: ${referrer || 'Direct'}\n`;
      msg += `Écran: ${screen || '—'}\n`;
      msg += `Langue: ${lang || '—'}\n`;
      if (coords) msg += `GPS: ${coords}\n`;
      msg += `${now}`;

      await sendTelegram(msg);

      const visitId = 'visit:' + Date.now();
      await redisSet(visitId, {
        ip, page, referrer, screen, lang, ua,
        country, city, region, isp, lat: finalLat, lon: finalLon,
        mobile: geo.mobile, proxy: geo.proxy, date: now
      });

      // Index des visites récentes (la plus récente en premier)
      const idsRaw = await redisGet('visit:ids');
      const ids = Array.isArray(idsRaw) ? idsRaw : [];
      ids.unshift(visitId);
      await redisSet('visit:ids', ids.slice(0, 200));

      return res.status(200).json({ ok: true });
    } catch(e) {
      return res.status(200).json({ ok: true });
    }
  }

  // ANNONCES DU SITE — lecture publique (le bandeau de maltyprod.com).
  // Renvoie uniquement les annonces actives et non expirées.
  if (req.method === 'GET' && action === 'notices') {
    const all = (await redisGet('notice:items')) || [];
    const items = Array.isArray(all) ? all : [];
    const now = Date.now();
    const active = items.filter(function (n) {
      if (!n || n.active === false) return false;
      if (n.expiresAt && Date.parse(n.expiresAt) <= now) return false;
      return true;
    });
    // Une page en cache 30 s : le bandeau ne dépend pas d'un temps réel absolu,
    // mais une annonce publiée doit apparaître rapidement sur le site.
    res.setHeader('Cache-Control', 'public, max-age=30');
    return res.status(200).json({ notices: active });
  }

  // ZONE PROTÉGÉE — toutes les actions ci-dessous exigent une session admin valide
  const token = readCookies(req).admin_token || null;

  // Écriture des annonces : session admin (le site) OU jeton de service
  // (MALTY Pilotage, qui l'injecte depuis son serveur local). Les deux sont
  // vérifiés ici, avant toute autre action d'administration.
  const noticeAdmin = ['noticeAdd', 'noticeDel', 'noticeList'].indexOf(action) !== -1;
  if (!verifyAdminToken(token) && !(noticeAdmin && hasServiceToken(req))) {
    return res.status(401).json({ error: 'Non autorisé' });
  }

  // ---- Annonces du site (écriture) ----

  if (req.method === 'POST' && action === 'noticeAdd') {
    const b = req.body || {};
    const title = String(b.title || '').trim().slice(0, 120);
    const message = String(b.message || '').trim().slice(0, 400);
    const level = ['info', 'warning', 'danger'].indexOf(b.level) >= 0 ? b.level : 'info';
    if (!title || !message) return res.status(400).json({ error: 'Titre et message requis' });

    let expiresAt = null;
    if (b.expiresAt) {
      const t = Date.parse(b.expiresAt);
      if (isNaN(t)) return res.status(400).json({ error: 'Date de fin invalide' });
      expiresAt = new Date(t).toISOString();
    }

    const items = (await redisGet('notice:items')) || [];
    const list = Array.isArray(items) ? items : [];
    const notice = {
      id: 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      title: title,
      message: message,
      level: level,
      expiresAt: expiresAt,
      active: true,
      createdAt: new Date().toISOString()
    };
    list.push(notice);
    if (list.length > 20) list.shift();
    await redisSet('notice:items', list);

    await sendTelegram(
      'ANNONCE PUBLIÉE SUR LE SITE\n\n' + title + '\n' + message +
      (expiresAt ? '\nJusqu\'au ' + new Date(expiresAt).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }) : '\nSans date de fin') +
      '\n' + new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })
    );
    return res.status(200).json({ ok: true, notice: notice });
  }

  if (req.method === 'POST' && action === 'noticeDel') {
    const id = String((req.body || {}).id || '');
    if (!id) return res.status(400).json({ error: 'id requis' });
    const items = (await redisGet('notice:items')) || [];
    const list = Array.isArray(items) ? items : [];
    const idx = list.findIndex(function (n) { return n && n.id === id; });
    if (idx < 0) return res.status(404).json({ error: 'Annonce introuvable' });
    const removed = list.splice(idx, 1)[0];
    await redisSet('notice:items', list);
    await sendTelegram('ANNONCE RETIRÉE DU SITE\n\n' + (removed.title || '') + '\n' + new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }));
    return res.status(200).json({ ok: true, removed: removed });
  }

  // Liste complète (y compris expirées / inactives) — pour la gestion.
  if (req.method === 'GET' && action === 'noticeList') {
    const items = (await redisGet('notice:items')) || [];
    return res.status(200).json({ notices: Array.isArray(items) ? items : [] });
  }

  // ---- Actions d'administration (protégées) ----

  // TEST REDIS
  if (req.method === 'GET' && action === 'testRedis') {
    try {
      const r = getRedis();
      const baseUrl = r.url || 'MISSING';
      const hasToken = !!r.token;
      
      const setRes = await fetch(baseUrl + '/set/_test123', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + r.token, 'Content-Type': 'text/plain' },
        body: 'bonjour'
      });
      const setData = await setRes.json();
      
      const getRes = await fetch(baseUrl + '/get/_test123', {
        headers: { Authorization: 'Bearer ' + r.token }
      });
      const getData = await getRes.json();
      
      const delRes = await fetch(baseUrl + '/del/_test123', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + r.token, 'Content-Type': 'application/json' },
        body: '{}'
      });
      const delData = await delRes.json();

      return res.status(200).json({
        baseUrl: baseUrl.substring(0, 50),
        hasToken: hasToken,
        setResponse: setData,
        getResponse: getData,
        delResponse: delData,
        match: getData.result === 'bonjour'
      });
    } catch (e) {
      return res.status(200).json({ error: e.message, stack: e.stack });
    }
  }

  if (req.method === 'POST' && action === 'ai-reply') {
    const { clientName, requestType, clientMessage } = req.body || {};
    if (!clientMessage) return res.status(400).json({ error: 'Message requis' });
    const name = clientName || 'Client';
    const type = requestType || 'Support technique';
    const msg = clientMessage.toLowerCase();
    let response = '';
    if (type.includes('Maintenance')) {
      if (msg.includes('bug') || msg.includes('erreur') || msg.includes('ne fonctionne')) {
        response = `Bonjour ${name},\n\nMerci pour votre signalement. Notre équipe technique va analyser le problème. En général, ce type de problème est résolu sous 24 à 48h.\n\nNous reviendrons vers vous dès que le correctif sera en place.\n\nCordialement,\nL'équipe MALTY`;
      } else if (msg.includes('lent') || msg.includes('performance')) {
        response = `Bonjour ${name},\n\nMerci de nous avoir signalé ce souci de performance. Nous allons examiner les temps de chargement et optimiser le site.\n\nCordialement,\nL'équipe MALTY`;
      } else {
        response = `Bonjour ${name},\n\nBien reçu votre demande de maintenance. Notre équipe l'examine et reviendrons vers vous rapidement.\n\nCordialement,\nL'équipe MALTY`;
      }
    } else if (type.includes('Abonnement')) {
      response = `Bonjour ${name},\n\nMerci pour votre message concernant votre abonnement.\n\nNous sommes là pour vous accompagner. N'hésitez pas à nous décrire votre besoin en détail.\n\nCordialement,\nL'équipe MALTY`;
    } else if (type.includes('devis')) {
      response = `Bonjour ${name},\n\nMerci pour votre demande de devis ! Pourriez-vous nous décrire votre projet ?\n\n• Type de site souhaité\n• Nombre de pages\n• Fonctionnalités spécifiques\n\nNous préparons votre devis personnalisé.\n\nCordialement,\nL'équipe MALTY`;
    } else {
      response = `Bonjour ${name},\n\nMerci pour votre message. Nous l'avons bien reçu et nous reviendrons vers vous très rapidement.\n\nCordialement,\nL'équipe MALTY`;
    }
    return res.status(200).json({ response });
  }

  if (req.method === 'GET' && action === 'setupWebhook') {
    const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
    if (!BOT_TOKEN) return res.status(500).json({ error: 'BOT_TOKEN missing' });
    const webhookUrl = 'https://www.maltyprod.com/api/admin?action=setupWebhook';
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/deleteWebhook`);
    const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: webhookUrl })
    });
    const data = await r.json();
    return res.status(200).json({ ok: true, webhook: data, url: webhookUrl });
  }

  try {
    if (req.method === 'GET' && action === 'stats') {
      const subscriptions = await stripe.subscriptions.list({ limit: 100 });
      const invoices = await stripe.invoices.list({ limit: 100 });
      const customers = await stripe.customers.list({ limit: 100 });

      const activeSubs = subscriptions.data.filter(s => s.status === 'active').length;
      const totalRevenue = invoices.data
        .filter(i => i.status === 'paid')
        .reduce((sum, i) => sum + i.amount_paid / 100, 0);
      const pendingInvoices = invoices.data.filter(i => i.status === 'open').length;

      return res.status(200).json({
        activeSubscriptions: activeSubs,
        totalRevenue: totalRevenue,
        pendingInvoices: pendingInvoices,
        totalCustomers: customers.total_count || customers.data.length
      });
    }

    if (req.method === 'GET' && action === 'subscriptions') {
      const subscriptions = await stripe.subscriptions.list({ limit: 100 });
      const customers = await stripe.customers.list({ limit: 100 });

      const subs = subscriptions.data.map(sub => {
        const customer = customers.data.find(c => c.id === sub.items.data[0].customer);
        return {
          id: sub.id,
          status: sub.status,
          plan: sub.metadata?.plan === 'premium' ? 'Premium 39€' : 'Essentiel 19€',
          email: customer?.email || 'N/A',
          name: customer?.name || sub.metadata?.firstName || 'Client',
          startDate: new Date(sub.created * 1000).toLocaleDateString('fr-FR'),
          currentPeriodEnd: new Date(sub.current_period_end * 1000).toLocaleDateString('fr-FR'),
          amount: sub.items.data[0].plan.amount / 100
        };
      });

      return res.status(200).json({ subscriptions: subs });
    }

    if (req.method === 'GET' && action === 'customers') {
      const customers = await stripe.customers.list({ limit: 100 });
      return res.status(200).json({ customers: customers.data.map(c => ({
        id: c.id,
        name: c.name || 'N/A',
        email: c.email || 'N/A',
        created: new Date(c.created * 1000).toLocaleDateString('fr-FR')
      }))});
    }

    if (req.method === 'GET' && action === 'invoices') {
      const invoices = await stripe.invoices.list({ limit: 50 });
      return res.status(200).json({ invoices: invoices.data.map(inv => ({
        id: inv.id,
        number: inv.number,
        amount: inv.amount_paid / 100,
        status: inv.status,
        email: inv.customer_email,
        name: inv.customer_name || 'N/A',
        date: new Date(inv.created * 1000).toLocaleDateString('fr-FR'),
        url: inv.hosted_invoice_url
      }))});
    }

    // LIST ALL REGISTERED USERS
    if (req.method === 'GET' && action === 'users') {
      const emailListRaw = await redisGet('user:emails');
      const emailList = Array.isArray(emailListRaw) ? emailListRaw : [];
      const users = [];
      for (const email of emailList) {
        const u = await redisGet(`user:${email}`);
        if (u) {
          users.push({
            nom: u.nom || 'N/A',
            email: u.email,
            phone: u.phone || '',
            plan: u.plan || null,
            createdAt: u.createdAt || 'N/A',
            sites: u.sites || []
          });
        }
      }
      return res.status(200).json({ users: users, total: users.length });
    }

    // DELETE USER
    if (req.method === 'POST' && action === 'deleteUser') {
      const { email: targetEmail } = req.body || {};
      if (!targetEmail) return res.status(400).json({ error: 'Email requis' });
      const em = targetEmail.toLowerCase();
      await redisDel(`user:${em}`);
      const emailListRaw = await redisGet('user:emails');
      const emailList = Array.isArray(emailListRaw) ? emailListRaw : [];
      const filtered = emailList.filter(e => e !== em);
      await redisSet('user:emails', filtered);
      return res.status(200).json({ ok: true });
    }

    // DELETE ALL USERS
    if (req.method === 'POST' && action === 'deleteAllUsers') {
      const emailListRaw = await redisGet('user:emails');
      const emailList = Array.isArray(emailListRaw) ? emailListRaw : [];
      for (const email of emailList) {
        await redisDel(`user:${email}`);
      }
      await redisSet('user:emails', []);
      return res.status(200).json({ ok: true, deleted: emailList.length });
    }

    // LIST ALL SUPPORT REQUESTS
    if (req.method === 'GET' && action === 'requests') {
      const idsRaw = await redisGet('request:ids');
      const ids = Array.isArray(idsRaw) ? idsRaw : [];
      const requests = [];
      for (const id of ids) {
        const r = await redisGet('request:' + id);
        if (r) requests.push(r);
      }
      return res.status(200).json({ requests: requests, total: requests.length });
    }

    // RESPOND TO CLIENT + UPDATE REQUEST STATUS
    if (req.method === 'POST' && action === 'respond') {
      const { clientEmail, clientName, responseType, message, requestId, requestType } = req.body || {};
      if (!clientEmail || !message) return res.status(400).json({ error: 'Email et message requis' });

      const typeLabelsFR = { accepted: 'Acceptée', rejected: 'Refusée', in_progress: 'En cours', completed: 'Terminée' };
      await sendEmail(clientEmail, `[MALTY] Votre demande — ${typeLabelsFR[responseType] || responseType}`, responseEmailHtml(clientName, responseType, requestType || 'Support', message));
      await sendTelegram(`REPONSE ENVOYEE\n\nClient: ${clientName}\nEmail: ${clientEmail}\nStatut: ${typeLabelsFR[responseType] || responseType}`);

      if (requestId) {
        const r = await redisGet('request:' + requestId);
        if (r) {
          r.status = responseType;
          r.response = message;
          r.respondedAt = new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
          await redisSet('request:' + requestId, r);
        }
      }

      return res.status(200).json({ success: true });
    }

    // ACCEPT REQUEST — sends auto email to client
    if (req.method === 'POST' && action === 'acceptRequest') {
      const { requestId } = req.body || {};
      if (!requestId) return res.status(400).json({ error: 'requestId requis' });

      const r = await redisGet('request:' + requestId);
      if (!r) return res.status(404).json({ error: 'Demande introuvable' });

      r.status = 'accepted';
      r.respondedAt = new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
      await redisSet('request:' + requestId, r);

      const autoMessage = `Bonjour ${r.nom},\n\nVotre demande (${r.type}) a bien été prise en compte par notre équipe !\n\nNous allons travailler dessus et elle sera prête dans les 24 heures qui suivent.\n\nSi votre demande est urgente, n'hésitez pas à nous en informer.\n\nMerci pour votre confiance.\n\nL'équipe MALTY`;

      await sendEmail(r.email, '[MALTY] Votre demande a été acceptée ✓', acceptEmailHtml(r.nom, r.type, r.message));
      await sendTelegram(`✓ DEMANDE ACCEPTÉE\n\nClient: ${r.nom}\nEmail: ${r.email}\nType: ${r.type}\nDate: ${r.respondedAt}`);

      return res.status(200).json({ success: true, message: 'Demande acceptée, email envoyé au client' });
    }

    // LIST RECENT VISITS (for dashboard "Visites" tab)
    if (req.method === 'GET' && action === 'visits') {
      const idsRaw = await redisGet('visit:ids');
      const ids = Array.isArray(idsRaw) ? idsRaw : [];
      const visits = [];
      for (const id of ids.slice(0, 100)) {
        const v = await redisGet(id);
        if (v) visits.push(v);
      }
      return res.status(200).json({ visits: visits, total: visits.length });
    }

    // ==================== MAINTENANCE — gestion complète ====================

    // LISTE UNIFIÉE : abonnés Stripe + clients manuels (Redis) + KPI (MRR, échéances, impayés)
    if (req.method === 'GET' && action === 'maintenance') {
      let stripeSubs = [];
      try {
        const subs = await stripe.subscriptions.list({ limit: 100 });
        const customers = await stripe.customers.list({ limit: 100 });
        stripeSubs = subs.data.map(sub => {
          const item = sub.items.data[0];
          const cust = customers.data.find(c => c.id === item.customer);
          const amount = item.plan.amount / 100;
          return {
            id: sub.id,
            source: 'stripe',
            status: sub.status,
            plan: amount >= 3000 ? 'Premium' : 'Essentiel',
            amount: amount,
            name: (cust && cust.name) || sub.metadata?.firstName || 'Client',
            email: (cust && cust.email) || 'N/A',
            nextDue: new Date(sub.current_period_end * 1000).toISOString().slice(0, 10),
            cancelAtPeriodEnd: !!sub.cancel_at_period_end
          };
        });
      } catch (e) {
        console.error('Stripe maintenance list error:', e.message);
      }

      const idsRaw = await redisGet('maint:ids');
      const ids = Array.isArray(idsRaw) ? idsRaw : [];
      const manual = [];
      for (const id of ids) {
        const m = await redisGet('maint:' + id);
        if (m) manual.push(m);
      }

      const today = new Date().toISOString().slice(0, 10);
      const in7 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
      const kpi = { mrr: 0, active: 0, dueSoon: 0, overdue: 0 };
      stripeSubs.forEach(s => {
        if (s.status === 'active' || s.status === 'trialing') { kpi.mrr += s.amount; kpi.active++; }
        if (s.status === 'active' && s.nextDue && s.nextDue <= in7) kpi.dueSoon++;
      });
      manual.forEach(m => {
        if (m.status === 'cancelled') return;
        kpi.active++;
        kpi.mrr += Number(m.amount) || 0;
        if (m.nextDue && m.nextDue < today) kpi.overdue++;
        else if (m.nextDue && m.nextDue <= in7) kpi.dueSoon++;
      });

      return res.status(200).json({ stripe: stripeSubs, manual: manual, kpi: kpi });
    }

    // AJOUTER un client maintenance manuel (hors Stripe : virement, espèces…)
    if (req.method === 'POST' && action === 'maintAdd') {
      const { name, email, plan, amount, nextDue, notes } = req.body || {};
      if (!name || !String(name).trim()) return res.status(400).json({ error: 'Nom requis' });
      const id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const rec = {
        id: id,
        name: String(name).trim(),
        email: (email || '').trim(),
        plan: (plan || 'Essentiel').trim(),
        amount: Number(amount) || 0,
        nextDue: nextDue || '',
        notes: (notes || '').trim(),
        status: 'active',
        payments: [],
        createdAt: new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })
      };
      const idsRaw = await redisGet('maint:ids');
      const ids = Array.isArray(idsRaw) ? idsRaw : [];
      ids.push(id);
      await redisSet('maint:' + id, rec);
      await redisSet('maint:ids', ids);
      await sendTelegram('NOUVEAU CLIENT MAINTENANCE\n\nNom: ' + rec.name + '\nEmail: ' + (rec.email || '—') + '\nFormule: ' + rec.plan + ' — ' + rec.amount + '€/mois\nÉchéance: ' + (rec.nextDue || '—'));
      return res.status(200).json({ ok: true, id: id });
    }

    // MODIFIER un client maintenance manuel
    if (req.method === 'POST' && action === 'maintUpdate') {
      const { id, name, email, plan, amount, nextDue, notes } = req.body || {};
      if (!id) return res.status(400).json({ error: 'id requis' });
      const rec = await redisGet('maint:' + id);
      if (!rec) return res.status(404).json({ error: 'Client introuvable' });
      if (name !== undefined && name !== null && String(name).trim()) rec.name = String(name).trim();
      if (email !== undefined && email !== null) rec.email = String(email).trim();
      if (plan !== undefined && plan !== null && String(plan).trim()) rec.plan = String(plan).trim();
      if (amount !== undefined && amount !== null && amount !== '') rec.amount = Number(amount) || 0;
      if (nextDue !== undefined && nextDue !== null) rec.nextDue = String(nextDue);
      if (notes !== undefined && notes !== null) rec.notes = String(notes);
      await redisSet('maint:' + id, rec);
      return res.status(200).json({ ok: true, record: rec });
    }

    // SUPPRIMER un client maintenance manuel
    if (req.method === 'POST' && action === 'maintDelete') {
      const { id } = req.body || {};
      if (!id) return res.status(400).json({ error: 'id requis' });
      await redisDel('maint:' + id);
      const idsRaw = await redisGet('maint:ids');
      const ids = (Array.isArray(idsRaw) ? idsRaw : []).filter(x => x !== id);
      await redisSet('maint:ids', ids);
      return res.status(200).json({ ok: true });
    }

    // MARQUER PAYÉ : enregistre le paiement, avance l'échéance d'un mois, notifie Telegram
    if (req.method === 'POST' && action === 'maintMarkPaid') {
      const { id } = req.body || {};
      if (!id) return res.status(400).json({ error: 'id requis' });
      const rec = await redisGet('maint:' + id);
      if (!rec) return res.status(404).json({ error: 'Client introuvable' });
      const today = new Date().toISOString().slice(0, 10);
      rec.payments = Array.isArray(rec.payments) ? rec.payments : [];
      rec.payments.unshift({ date: today, amount: Number(rec.amount) || 0 });
      rec.lastPaid = today;
      let d = rec.nextDue ? new Date(rec.nextDue + 'T12:00:00') : new Date();
      if (isNaN(d.getTime())) d = new Date();
      d.setMonth(d.getMonth() + 1);
      while (d.toISOString().slice(0, 10) <= today) d.setMonth(d.getMonth() + 1);
      rec.nextDue = d.toISOString().slice(0, 10);
      await redisSet('maint:' + id, rec);
      await sendTelegram('✓ PAIEMENT MAINTENANCE REÇU\n\nClient: ' + rec.name + '\nMontant: ' + rec.amount + '€\nProchaine échéance: ' + rec.nextDue);
      return res.status(200).json({ ok: true, record: rec });
    }

    // RELANCER un client (email type rappel et/ou notification Telegram admin)
    if (req.method === 'POST' && action === 'maintRemind') {
      const { id, channel } = req.body || {};
      if (!id) return res.status(400).json({ error: 'id requis' });
      const chan = channel === 'email' || channel === 'telegram' ? channel : 'both';
      let rec = null;
      if (id.indexOf('sub_') === 0) {
        try {
          const sub = await stripe.subscriptions.retrieve(id);
          const cust = sub.customer ? await stripe.customers.retrieve(sub.customer) : null;
          rec = {
            name: (cust && cust.name) || 'Client',
            email: (cust && cust.email) || '',
            plan: (sub.items.data[0].plan.amount / 100) >= 3000 ? 'Premium' : 'Essentiel',
            amount: sub.items.data[0].plan.amount / 100,
            nextDue: new Date(sub.current_period_end * 1000).toLocaleDateString('fr-FR')
          };
        } catch (e) {
          return res.status(404).json({ error: 'Abonnement introuvable' });
        }
      } else {
        rec = await redisGet('maint:' + id);
        if (!rec) return res.status(404).json({ error: 'Client introuvable' });
      }

      let emailSent = false;
      if ((chan === 'email' || chan === 'both') && rec.email) {
        await sendEmail(rec.email, '[MALTY] Rappel — votre forfait maintenance', maintReminderHtml(rec));
        emailSent = true;
      }
      const canal = chan === 'email' ? 'Email' : chan === 'telegram' ? 'Telegram' : 'Email + Telegram';
      await sendTelegram('RELANCE MAINTENANCE\n\nClient: ' + rec.name + '\nFormule: ' + rec.plan + ' — ' + rec.amount + '€/mois\nÉchéance: ' + (rec.nextDue || '—') + '\nCanal: ' + canal + (chan !== 'telegram' && !rec.email ? '\nPas d\'email pour ce client' : '') + (emailSent ? '\nEmail envoyé au client' : ''));
      return res.status(200).json({ ok: true, emailSent: emailSent });
    }

    // CHANGER DE FORMULE (Stripe : met à jour le prix ; manuel : formule + montant)
    if (req.method === 'POST' && action === 'maintChangePlan') {
      const { id, plan } = req.body || {};
      if (!id || (plan !== 'essentiel' && plan !== 'premium')) {
        return res.status(400).json({ error: 'id et plan (essentiel|premium) requis' });
      }
      const label = plan === 'premium' ? 'Premium 39€' : 'Essentiel 19€';
      if (id.indexOf('sub_') === 0) {
        try {
          const sub = await stripe.subscriptions.retrieve(id);
          const cust = sub.customer ? await stripe.customers.retrieve(sub.customer) : null;
          const priceId = plan === 'premium'
            ? (process.env.STRIPE_PRICE_PREMIUM || 'price_premium_monthly')
            : (process.env.STRIPE_PRICE_ESSENTIEL || 'price_essentiel_monthly');
          await stripe.subscriptions.update(id, {
            items: [{ id: sub.items.data[0].id, price: priceId }],
            metadata: { plan: plan }
          });
          await sendTelegram('FORMULE MAINTENANCE CHANGÉE (Stripe)\n\nClient: ' + ((cust && cust.name) || 'Client') + '\nNouvelle formule: ' + label);
          return res.status(200).json({ ok: true });
        } catch (e) {
          return res.status(500).json({ error: 'Stripe : ' + e.message });
        }
      }
      const rec = await redisGet('maint:' + id);
      if (!rec) return res.status(404).json({ error: 'Client introuvable' });
      rec.plan = plan === 'premium' ? 'Premium' : 'Essentiel';
      rec.amount = plan === 'premium' ? 39 : 19;
      await redisSet('maint:' + id, rec);
      await sendTelegram('FORMULE MAINTENANCE CHANGÉE\n\nClient: ' + rec.name + '\nNouvelle formule: ' + label);
      return res.status(200).json({ ok: true, record: rec });
    }

    // RÉSILIER (Stripe : fin de période en cours ; manuel : statut cancelled)
    if (req.method === 'POST' && action === 'maintCancel') {
      const { id } = req.body || {};
      if (!id) return res.status(400).json({ error: 'id requis' });
      if (id.indexOf('sub_') === 0) {
        try {
          const sub = await stripe.subscriptions.retrieve(id);
          if (!sub.cancel_at_period_end) {
            await stripe.subscriptions.update(id, { cancel_at_period_end: true });
          }
          await sendTelegram('✕ RÉSILIATION MAINTENANCE PLANIFIÉE (Stripe)\n\nAbonnement: ' + id + '\nEffet: fin de la période en cours');
          return res.status(200).json({ ok: true });
        } catch (e) {
          return res.status(500).json({ error: 'Stripe : ' + e.message });
        }
      }
      const rec = await redisGet('maint:' + id);
      if (!rec) return res.status(404).json({ error: 'Client introuvable' });
      rec.status = 'cancelled';
      rec.cancelledAt = new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
      await redisSet('maint:' + id, rec);
      await sendTelegram('✕ ABONNEMENT MAINTENANCE RÉSILIÉ\n\nClient: ' + rec.name + '\nFormule: ' + rec.plan);
      return res.status(200).json({ ok: true, record: rec });
    }

    // ACCEPT REQUEST from Telegram URL button (no auth needed)
    return res.status(400).json({ error: 'Action invalide' });

  } catch (error) {
    console.error('Admin API error:', error.message);
    return res.status(500).json({ error: error.message });
  }
};

const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

function responseEmailHtml(clientName, responseType, requestType, message) {
  const typeLabels = { accepted: 'Acceptée', rejected: 'Refusée', in_progress: 'En cours', completed: 'Terminée' };
  const typeEmoji = { accepted: '✓', rejected: '✕', in_progress: '★', completed: '✓' };
  const statusColor = { accepted: '#22c55e', rejected: '#ef4444', in_progress: '#5b9dff', completed: '#0066ff' };
  const label = typeLabels[responseType] || responseType;
  const emoji = typeEmoji[responseType] || '★';
  const color = statusColor[responseType] || '#0066ff';
  // Rappel paiement uniquement quand il a du sens
  const payBox = (responseType === 'accepted' || responseType === 'completed')
    ? `<div style="background:#111f35;border:1px solid #0066ff;border-radius:12px;padding:16px 20px;margin-bottom:24px;"><p style="margin:0;font-size:14px;color:#b0c4de;line-height:1.7;"><svg width="14" height="14" viewBox="0 0 14 14" style="vertical-align:-2px" fill="#0036b4"><path d="M7 1l1.8 3.6 4 .6-2.9 2.8.7 4L7 10.1 3.4 12l.7-4L1.2 5.2l4-.6z"/></svg> <strong style="color:#5b9dff;">Paiement :</strong> règlement par Stripe ou PayPal sécurisé, facture fournie.</p></div>`
    : '';

  return `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1a;color:#e0e8f0;padding:0;border-radius:16px;overflow:hidden;border:1px solid #1a2a4a;">
    <div style="background:linear-gradient(135deg,#0066ff,#0044cc);padding:32px 40px;text-align:center;">
      <div style="font-size:36px;margin-bottom:8px;">${emoji}</div>
      <h1 style="color:#ffffff;font-size:24px;margin:0;font-weight:700;">Réponse MALTY</h1>
      <p style="color:rgba(255,255,255,0.8);font-size:14px;margin:8px 0 0;">Concernant votre demande ${requestType}</p>
    </div>
    <div style="padding:32px 40px;">
      <p style="font-size:16px;margin:0 0 24px;">Bonjour <strong style="color:#ffffff;">${clientName || 'Client'}</strong>,</p>
      <p style="font-size:15px;color:#b0c4de;margin:0 0 24px;line-height:1.6;">Nous avons traité votre demande et voici notre réponse :</p>
      <div style="background:#111f35;border:1px solid #1a2a4a;border-radius:12px;padding:20px;margin-bottom:24px;">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:16px;">
          <span style="background:${color};color:#fff;padding:4px 12px;border-radius:20px;font-size:13px;font-weight:600;">${label}</span>
          <span style="color:#6a8cba;font-size:13px;">${requestType}</span>
        </div>
        <div style="background:#0d1a2e;border-left:4px solid ${color};padding:16px;border-radius:0 8px 8px 0;">
          <p style="margin:0;line-height:1.7;white-space:pre-wrap;font-size:15px;">${message}</p>
        </div>
      </div>
      ${payBox}
      <div style="text-align:center;margin:32px 0;">
        <a href="https://maltyprod.com/espace-client.html" style="display:inline-block;background:#0066ff;color:#fff;text-decoration:none;padding:14px 32px;border-radius:8px;font-weight:600;font-size:15px;">Mon espace client →</a>
      </div>
      <p style="font-size:14px;color:#6a8cba;text-align:center;line-height:1.5;">Si vous avez d'autres questions, n'hésitez pas à nous contacter via votre espace client.</p>
    </div>
    <div style="background:#0d1525;padding:20px 40px;text-align:center;border-top:1px solid #1a2a4a;">
      <p style="margin:0;font-size:13px;color:#4a6a8a;">— L'équipe MALTY</p>
      <p style="margin:4px 0 0;font-size:11px;color:#3a5a7a;">maltyprod.com</p>
    </div>
  </div>`;
}

function acceptEmailHtml(clientName, requestType, originalMessage) {
  return `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1a;color:#e0e8f0;padding:0;border-radius:16px;overflow:hidden;border:1px solid #1a2a4a;">
    <div style="background:linear-gradient(135deg,#22c55e,#16a34a);padding:32px 40px;text-align:center;">
      <div style="font-size:48px;margin-bottom:8px;">✓</div>
      <h1 style="color:#ffffff;font-size:24px;margin:0;font-weight:700;">Demande acceptée !</h1>
    </div>
    <div style="padding:32px 40px;">
      <p style="font-size:16px;margin:0 0 24px;">Bonjour <strong style="color:#ffffff;">${clientName || 'Client'}</strong>,</p>
      <p style="font-size:15px;color:#b0c4de;margin:0 0 24px;line-height:1.7;">Bonne nouvelle ! Votre demande a été <strong style="color:#22c55e;">acceptée</strong> par notre équipe.</p>
      <div style="background:#111f35;border:1px solid #1a2a4a;border-radius:12px;padding:20px;margin-bottom:24px;">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px;">
          <span style="background:#22c55e;color:#fff;padding:4px 12px;border-radius:20px;font-size:13px;font-weight:600;">Acceptée</span>
          <span style="color:#6a8cba;font-size:13px;">${requestType}</span>
        </div>
        ${originalMessage ? '<p style="color:#8ab4f8;font-size:13px;margin:0 0 8px;">Votre message :</p><p style="color:#b0c4de;font-size:14px;margin:0;line-height:1.5;">' + originalMessage.substring(0, 300) + '</p>' : ''}
      </div>
      <div style="background:#0d2818;border:1px solid #166534;border-radius:12px;padding:20px;margin-bottom:24px;text-align:center;">
        <p style="margin:0;font-size:15px;color:#86efac;"><svg width="14" height="14" viewBox="0 0 14 14" style="vertical-align:-2px" fill="#0036b4"><path d="M7 1l1.8 3.6 4 .6-2.9 2.8.7 4L7 10.1 3.4 12l.7-4L1.2 5.2l4-.6z"/></svg> Votre demande sera prête dans les <strong>24 heures</strong></p>
        <p style="margin:8px 0 0;font-size:13px;color:#4ade80;">Sauf urgence — contactez-nous si besoin</p>
      </div>
      <div style="background:#111f35;border:1px solid #0066ff;border-radius:12px;padding:20px;margin-bottom:24px;">
        <p style="margin:0 0 8px;font-size:14px;color:#5b9dff;"><svg width="14" height="14" viewBox="0 0 14 14" style="vertical-align:-2px" fill="#0036b4"><path d="M7 1l1.8 3.6 4 .6-2.9 2.8.7 4L7 10.1 3.4 12l.7-4L1.2 5.2l4-.6z"/></svg> <strong>Conditions de paiement</strong></p>
        <p style="margin:0;font-size:14px;color:#b0c4de;line-height:1.7;">
          Paiement sécurisé <strong style="color:#ffffff;">Stripe</strong> ou <strong style="color:#ffffff;">PayPal</strong>. Facture fournie.
        </p>
      </div>
      <div style="text-align:center;margin:32px 0;">
        <a href="https://maltyprod.com/espace-client.html" style="display:inline-block;background:#0066ff;color:#fff;text-decoration:none;padding:14px 32px;border-radius:8px;font-weight:600;font-size:15px;">Mon espace client →</a>
      </div>
      <p style="font-size:14px;color:#6a8cba;text-align:center;line-height:1.5;">Merci pour votre confiance. Nous reviendrons vers vous très vite !</p>
    </div>
    <div style="background:#0d1525;padding:20px 40px;text-align:center;border-top:1px solid #1a2a4a;">
      <p style="margin:0;font-size:13px;color:#4a6a8a;">— L'équipe MALTY</p>
      <p style="margin:4px 0 0;font-size:11px;color:#3a5a7a;">maltyprod.com</p>
    </div>
  </div>`;
}

function maintReminderHtml(rec) {
  const due = rec.nextDue ? String(rec.nextDue).split('-').reverse().join('/') : 'à définir';
  return `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1a;color:#e0e8f0;padding:0;border-radius:16px;overflow:hidden;border:1px solid #1a2a4a;">
    <div style="background:linear-gradient(135deg,#0066ff,#0047b3);padding:32px 40px;text-align:center;">
      <div style="font-size:48px;margin-bottom:8px;">★</div>
      <h1 style="color:#ffffff;font-size:24px;margin:0;font-weight:700;">Rappel maintenance</h1>
    </div>
    <div style="padding:32px 40px;">
      <p style="font-size:16px;margin:0 0 24px;">Bonjour <strong style="color:#ffffff;">${rec.name || 'Client'}</strong>,</p>
      <p style="font-size:15px;color:#b0c4de;margin:0 0 24px;line-height:1.7;">Votre forfait maintenance <strong style="color:#0066ff;">${rec.plan || 'Essentiel'}</strong> arrive à échéance — un petit rappel pour que tout reste fluide de votre côté.</p>
      <div style="background:#111f35;border:1px solid #1a2a4a;border-radius:12px;padding:20px;margin-bottom:24px;">
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          <tr><td style="padding:6px 0;color:#6a8cba;">Formule</td><td style="padding:6px 0;text-align:right;font-weight:600;">${rec.plan || 'Essentiel'} — ${rec.amount || 0}€/mois</td></tr>
          <tr><td style="padding:6px 0;color:#6a8cba;">Prochaine échéance</td><td style="padding:6px 0;text-align:right;font-weight:600;">${due}</td></tr>
        </table>
      </div>
      <p style="font-size:15px;color:#b0c4de;margin:0 0 24px;line-height:1.7;">Votre site reste surveillé, sécurisé et à jour — aucune action n'est nécessaire de votre si le prélèvement est déjà en place. Sinon, vous pouvez régler simplement depuis votre espace client.</p>
      <div style="text-align:center;margin:32px 0;">
        <a href="https://maltyprod.com/espace-client.html" style="display:inline-block;background:#0066ff;color:#fff;text-decoration:none;padding:14px 32px;border-radius:8px;font-weight:600;font-size:15px;">Mon espace client →</a>
      </div>
      <p style="font-size:14px;color:#6a8cba;text-align:center;line-height:1.5;">Une question ? Répondez simplement à cet email.</p>
    </div>
    <div style="background:#0d1525;padding:20px 40px;text-align:center;border-top:1px solid #1a2a4a;">
      <p style="margin:0;font-size:13px;color:#4a6a8a;">— L'équipe MALTY</p>
      <p style="margin:4px 0 0;font-size:11px;color:#3a5a7a;">maltyprod.com</p>
    </div>
  </div>`;
}
