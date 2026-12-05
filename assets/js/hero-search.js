(function () {
  'use strict';

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var INDEX_URL = '/assets/search/search-index.json?v=20261205a';
  var CSS_URL = '/assets/search/site-search.css?v=20261205b';

  /* 索引と site-search.css を、次のうち早い方で 1 回だけ読む:
     (a) 窓の中で focusin・pointerenter・touchstart・input が起きたとき、
     (b) window の load の後の空き時間。 */
  var searchStarted = false;
  var searchRetryCount = 0;

  function loadSearchCss() {
    if (document.querySelector('link[href="' + CSS_URL + '"]')) return;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = CSS_URL;
    document.head.appendChild(link);
  }

  function ensureSearch() {
    if (searchStarted) return;
    searchStarted = true;
    loadSearchCss();
    var init = function () {
      if (window.CursorversSiteSearch) {
        window.CursorversSiteSearch.init(document.querySelector('[data-cv-search]'));
        return true;
      }
      return false;
    };
    fetch(INDEX_URL, { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) { throw new Error('index fetch failed: ' + res.status); }
        return res.json();
      })
      .then(function (json) {
        window.CURSORVERS_SEARCH_INDEX = json;
        if (!init()) {
          window.addEventListener('load', function () { init(); }, false);
        }
      })
      .catch(function (err) {
        console.warn(err);
        searchStarted = false;
        if (searchRetryCount < 2) {
          searchRetryCount += 1;
          window.setTimeout(function () { ensureSearch(); }, 1500);
        }
      });
  }

  function initLazySearch() {
    var field = document.querySelector('[data-cv-search]');
    if (field) {
      ['focusin', 'pointerenter', 'touchstart', 'input'].forEach(function (ev) {
        field.addEventListener(ev, ensureSearch, { once: true, passive: true });
      });
    }
    var schedule = function () {
      if ('requestIdleCallback' in window) {
        window.requestIdleCallback(ensureSearch, { timeout: 2000 });
      } else {
        window.setTimeout(ensureSearch, 1500);
      }
    };
    if (document.readyState === 'complete') {
      schedule();
    } else {
      window.addEventListener('load', schedule, false);
    }
  }

  // 窓の例文の入れ替え
  function initHeroExamples() {
    var field = document.querySelector('.lp-hero__field');
    var ex = field && field.querySelector('[data-hero-example]');
    var input = field && field.querySelector('[data-cv-search-input]');
    if (!field || !ex) return;

    var examples = [
      '例: 記録の下書きを楽にしたい',
      '例: ベンダーの提案を導入前に確かめたい',
      '例: AI導入に使える補助金を知りたい',
      '例: 職員向けの医療AIガバナンス研修',
      '例: 社会福祉法人のAI導入',
      '例: 導入実績を見たい'
    ];
    var idx = 0;
    ex.textContent = examples[0];
    field.classList.add('has-example');

    var updateActive = function () {
      if (document.activeElement === input || (input && input.value !== '')) {
        field.classList.add('is-active');
      } else {
        field.classList.remove('is-active');
      }
    };
    if (input) {
      input.addEventListener('focus', updateActive, false);
      input.addEventListener('blur', updateActive, false);
      input.addEventListener('input', updateActive, false);
    }

    var pauseBtn = document.getElementById('heroPause');
    setInterval(function () {
      if (reduce) return;
      if (field.classList.contains('is-active')) return;
      if (document.hidden) return;
      if (pauseBtn && pauseBtn.getAttribute('aria-pressed') === 'true') return;
      ex.classList.add('is-swapping');
      setTimeout(function () {
        idx = (idx + 1) % examples.length;
        ex.textContent = examples[idx];
        ex.classList.remove('is-swapping');
      }, 300);
    }, 6000);
  }

  document.addEventListener('DOMContentLoaded', function () {
    initLazySearch();
    initHeroExamples();
  });
})();
