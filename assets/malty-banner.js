/* ==========================================================================
   MALTY — Bandeau d'annonces
   Affiche en haut des pages publiques les annonces publiées depuis
   MALTY Pilotage (lecture : /api/admin?action=notices, public).

   Règles de prudence :
   - Aucune annonce active → RIEN n'est injecté (ni CSS ni DOM) : les pages
     sont exactement comme avant.
   - Fermeture mémorisée par annonce, dans localStorage : une nouvelle
     annonce (autre identifiant) s'affiche à nouveau.
   - La hauteur du bandeau est publiée dans --malty-banner-h, utilisée pour
     décaler l'en-tête fixe et le contenu (CSS injecté uniquement si besoin).

   Chargé en defer dans le <head> des pages publiques (pas admin.html).
   ========================================================================== */
(function () {
  'use strict';

  var API = '/api/admin?action=notices';
  var STORE_PREFIX = 'malty-notice:';
  var VAR = '--malty-banner-h';

  /* Fonds pleins : valeurs de la charte qui garantissent du texte blanc
     lisible (>= 4,5:1) EN CLAIR ET EN SOMBRE — les variables --warning et
     --danger changent de teinte selon le thème et ne conviennent pas ici. */
  var LEVELS = {
    info:    { bg: '#0036b4', tag: 'Info' },
    warning: { bg: '#0076a8', tag: 'Attention' },
    danger:  { bg: '#a92c22', tag: 'Urgent' }
  };

  var CSS = [
    '.malty-banner{position:fixed;top:0;left:0;right:0;z-index:1100;',
    'font:500 .87rem/1.5 var(--font,Inter,-apple-system,BlinkMacSystemFont,sans-serif);',
    'box-shadow:0 10px 26px rgba(4,10,30,.20)}',
    '.malty-banner-item{display:flex;align-items:flex-start;gap:14px;',
    'padding:11px 18px;color:#fff;background:#0036b4}',
    '.malty-banner-item+.malty-banner-item{border-top:1px solid rgba(255,255,255,.24)}',
    '.malty-banner-tag{flex-shrink:0;margin-top:1px;padding:3px 9px;border-radius:99px;',
    'font-size:.64rem;font-weight:700;letter-spacing:.11em;text-transform:uppercase;',
    'background:rgba(255,255,255,.20);white-space:nowrap}',
    '.malty-banner-body{flex:1;min-width:0}',
    '.malty-banner-body strong{font-weight:700;margin-right:7px}',
    '.malty-banner-close{flex-shrink:0;width:28px;height:28px;padding:0;border:0;',
    'border-radius:50%;background:rgba(255,255,255,.16);color:#fff;',
    'font-size:.95rem;line-height:1;cursor:pointer;',
    'display:flex;align-items:center;justify-content:center;transition:background .2s}',
    '.malty-banner-close:hover{background:rgba(255,255,255,.32)}',
    '.malty-banner-close:focus-visible{outline:2px solid #fff;outline-offset:2px}',
    /* décalage du reste de la page (appliqué seulement si un bandeau existe) */
    'body{padding-top:var(' + VAR + ')}',
    'header{top:var(' + VAR + ')}',
    '.site-head{top:var(' + VAR + ')}',
    '.progress{top:var(' + VAR + ')}',
    '.tabs{top:calc(var(' + VAR + ') + var(--head-h,0px) + 20px)}',
    '.app{height:calc(100vh - var(' + VAR + '));height:calc(100dvh - var(' + VAR + '))}',
    '@media(max-width:640px){',
    '.malty-banner-item{flex-wrap:wrap;gap:8px 12px;padding:10px 14px}',
    '.malty-banner-tag{order:-1}}'
  ].join('');

  function dismissed(id) {
    try { return localStorage.getItem(STORE_PREFIX + id) === '1'; } catch (e) { return false; }
  }

  function dismiss(id) {
    try { localStorage.setItem(STORE_PREFIX + id, '1'); } catch (e) { /* stockage indisponible */ }
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function syncHeight() {
    var el = document.querySelector('.malty-banner');
    var h = el ? el.offsetHeight : 0;
    document.documentElement.style.setProperty(VAR, h + 'px');
  }

  function buildStyle() {
    if (document.getElementById('malty-banner-style')) return;
    var style = document.createElement('style');
    style.id = 'malty-banner-style';
    style.textContent = CSS;
    document.body.insertBefore(style, document.body.firstChild);
  }

  function renderItem(n) {
    var level = LEVELS[n.level] || LEVELS.info;
    var item = document.createElement('div');
    item.className = 'malty-banner-item';
    item.style.background = level.bg;
    item.innerHTML =
      '<span class="malty-banner-tag">' + escapeHtml(level.tag) + '</span>' +
      '<span class="malty-banner-body"><strong>' + escapeHtml(n.title) + '</strong>' +
      escapeHtml(n.message) + '</span>' +
      '<button type="button" class="malty-banner-close" aria-label="Fermer cette annonce">' +
      '&#10005;</button>';
    item.querySelector('.malty-banner-close').addEventListener('click', function () {
      dismiss(n.id);
      item.remove();
      if (!document.querySelector('.malty-banner-item')) {
        var box = document.querySelector('.malty-banner');
        if (box) box.remove();
      }
      syncHeight();
    });
    return item;
  }

  function show(notices) {
    // le plus récent d'abord, inactifs et expirés déjà filtrés par le serveur
    var list = notices.filter(function (n) {
      return n && n.id && !dismissed(n.id) && (n.title || n.message);
    });
    if (!list.length) return;
    list.sort(function (a, b) {
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

    buildStyle();

    var box = document.createElement('div');
    box.className = 'malty-banner';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Annonces MALTY');
    list.forEach(function (n) { box.appendChild(renderItem(n)); });
    document.body.insertBefore(box, document.body.firstChild);

    syncHeight();
    window.addEventListener('resize', syncHeight);
    // le rendu final (polices, retours à la ligne) peut changer la hauteur
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(syncHeight).catch(function () { /* ignore */ });
    }
  }

  function start() {
    if (!document.body) return;
    fetch(API, { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : { notices: [] }; })
      .then(function (data) { show((data && data.notices) || []); })
      .catch(function () { /* site consultable même si l'API est indisponible */ });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
