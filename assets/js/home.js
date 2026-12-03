/* =========================================================
   ProjectMatch — интерактив главной страницы в стиле Apple
   Без зависимостей. Язык и тексты — i18n.js.
   ========================================================= */
(function () {
  'use strict';

  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- 1. Состояние навигации ---------- */
  var header = document.getElementById('header');
  function onScroll() {
    if (!header) return;
    header.classList.toggle('is-scrolled', window.scrollY > 8);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* ---------- 2. Мобильное меню ---------- */
  var burger = document.getElementById('burger');
  var nav = document.getElementById('nav');

  function closeMenu() {
    if (!nav || !burger) return;
    nav.classList.remove('is-open');
    burger.setAttribute('aria-expanded', 'false');
    burger.setAttribute('aria-label', window.PM_t ? window.PM_t('a11y.menuOpen') : 'Открыть меню');
  }

  if (burger && nav) {
    burger.addEventListener('click', function () {
      var isOpen = nav.classList.toggle('is-open');
      burger.setAttribute('aria-expanded', String(isOpen));
      burger.setAttribute('aria-label', window.PM_t
        ? window.PM_t(isOpen ? 'a11y.menuClose' : 'a11y.menuOpen')
        : (isOpen ? 'Закрыть меню' : 'Открыть меню'));
    });

    nav.addEventListener('click', function (event) {
      if (event.target.closest('a')) closeMenu();
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') closeMenu();
    });

    document.addEventListener('click', function (event) {
      if (!nav.classList.contains('is-open')) return;
      if (nav.contains(event.target) || burger.contains(event.target)) return;
      closeMenu();
    });
  }

  /* ---------- 3. Появление блоков при скролле ---------- */
  var reveals = document.querySelectorAll('.reveal');

  if (!('IntersectionObserver' in window) || reduceMotion) {
    reveals.forEach(function (el) { el.classList.add('is-visible'); });
  } else {
    var revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        revealObserver.unobserve(entry.target);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });

    reveals.forEach(function (el) { revealObserver.observe(el); });
  }

  /* ---------- 4. Кольца совпадения ---------- */
  var rings = document.querySelectorAll('.h-ring[data-p]');

  function animateRing(ring) {
    var value = Number(ring.getAttribute('data-p')) || 0;
    window.setTimeout(function () {
      ring.style.setProperty('--p', String(value));
    }, 220);
  }

  if (!('IntersectionObserver' in window) || reduceMotion) {
    rings.forEach(function (ring) {
      ring.style.setProperty('--p', ring.getAttribute('data-p'));
    });
  } else {
    var ringObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        animateRing(entry.target);
        ringObserver.unobserve(entry.target);
      });
    }, { threshold: 0.4 });

    rings.forEach(function (ring) { ringObserver.observe(ring); });
  }

  /* ---------- 5. Мелочи ---------- */
  var year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

  // Если меню открыто, а язык переключили, подпись бургера уже обновит i18n.js.
  document.addEventListener('pm:lang', function () {
    onScroll();
  });
})();
