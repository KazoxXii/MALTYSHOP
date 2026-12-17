/* ==========================================================================
   MALTY — Thème clair / sombre
   Appliqué AVANT le rendu (script chargé sans defer dans <head>) : aucun
   clignotement. Le bouton est injecté au chargement du DOM, dans la barre
   d'outils de la page si elle existe, sinon en flottant en bas à gauche.
   Le choix est mémorisé dans localStorage ('malty-theme') ; à la première
   visite, le thème suit le réglage système.
   ========================================================================== */
(function () {
  'use strict';

  var KEY = 'malty-theme';
  var root = document.documentElement;

  /* --- 1. Thème appliqué immédiatement --- */
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) { /* stockage indisponible */ }
  var theme = (saved === 'dark' || saved === 'light')
    ? saved
    : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  root.setAttribute('data-theme', theme);

  /* --- 2. Icônes (SVG, sans emoji) --- */
  var SUN = '<svg class="tt-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="4"/>' +
    '<path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var MOON = '<svg class="tt-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

  /* --- 3. Bouton injecté une fois le DOM prêt --- */
  function build() {
    if (document.querySelector('.theme-toggle')) return;
    if (!document.body) return;

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-toggle';
    btn.setAttribute('aria-label', 'Passer en mode sombre ou clair');
    btn.setAttribute('title', 'Mode clair / mode sombre');
    btn.innerHTML = SUN + MOON;

    btn.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem(KEY, next); } catch (e) { /* stockage indisponible */ }
    });

    function toFloating() {
      btn.classList.add('is-floating');
      document.body.appendChild(btn);
    }

    /* Emplacement privilégié : barre d'outils de la page, sinon la barre de
       navigation (après le logo, avant le menu — visible à toutes les
       largeurs), sinon flottant en bas à gauche */
    var slot = document.querySelector('[data-theme-slot]')
      || document.querySelector('.head-actions')
      || document.querySelector('.topbar-actions');
    var navBar = null;

    if (slot) {
      slot.insertBefore(btn, slot.firstChild);
    } else if ((navBar = document.querySelector('nav'))) {
      navBar.insertBefore(btn, navBar.querySelector('.hamburger') || navBar.querySelector('.nav-links') || null);
    } else {
      toFloating();
    }

    /* Barre masquée à l'ouverture (tableau de bord affiché seulement une fois
       connecté) : repli flottant, puis retour dans la barre dès qu'elle
       apparaît — et inversement à la déconnexion. */
    if (slot && !btn.getBoundingClientRect().width) {
      toFloating();
      var host = document.getElementById('dashboard');
      if (host && window.MutationObserver) {
        new MutationObserver(function () {
          var visible = slot.getBoundingClientRect().width > 0;
          if (visible && btn.parentElement !== slot) {
            btn.classList.remove('is-floating');
            slot.insertBefore(btn, slot.firstChild);
          } else if (!visible && btn.parentElement === slot) {
            toFloating();
          }
        }).observe(host, { attributes: true, attributeFilter: ['class', 'style'] });
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }
})();
