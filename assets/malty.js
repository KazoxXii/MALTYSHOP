/* ==========================================================================
   MALTY — Révélations au défilement
   Ajoute automatiquement les classes .reveal / .reveal-scale aux en-têtes
   de section et aux grilles, puis les fait apparaître en cascade.
   ========================================================================== */
(function () {
  var grids = [
    '.offer-grid', '.features-grid', '.compare-grid', '.steps', '.steps-grid',
    '.plan-selector', '.results-grid', '.article-grid', '.pricing-grid',
    '.examples-grid', '.local-grid', '.portfolio-grid', '.trust-grid'
  ].join(', ');

  var headers = '.section-header, .page-title';

  try {
    document.querySelectorAll(headers).forEach(function (el) {
      if (!el.classList.contains('reveal')) el.classList.add('reveal');
    });

    document.querySelectorAll(grids).forEach(function (g) {
      var kids = Array.prototype.filter.call(g.children, function (c) {
        return !c.classList.contains('reveal') && !c.classList.contains('reveal-scale');
      });
      if (!kids.length) return;
      g.classList.add('stagger-grid');
      kids.forEach(function (c) { c.classList.add('reveal-scale'); });
    });
  } catch (e) { /* environnement sans querySelectorAll : rien à faire */ }

  var targets = document.querySelectorAll('.reveal, .reveal-scale');

  if (!('IntersectionObserver' in window)) {
    Array.prototype.forEach.call(targets, function (t) { t.classList.add('visible'); });
    return;
  }

  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      if (en.isIntersecting) {
        en.target.classList.add('visible');
        io.unobserve(en.target);
      }
    });
  }, { threshold: 0.1, rootMargin: '0px 0px -6% 0px' });

  Array.prototype.forEach.call(targets, function (t) {
    if (!t.classList.contains('visible')) io.observe(t);
  });
})();
