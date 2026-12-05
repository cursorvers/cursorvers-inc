(function () {
  'use strict';

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // 検索の索引を読む
  function initSearchIndex() {
    var field = document.querySelector('[data-cv-search]');
    if (!field) return;
    var init = function () {
      if (window.CursorversSiteSearch) {
        window.CursorversSiteSearch.init(document.querySelector('[data-cv-search]'));
        return true;
      }
      return false;
    };
    fetch('/assets/search/search-index.json?v=20261205a', { credentials: 'same-origin' })
      .then(function (res) { return res.json(); })
      .then(function (json) {
        window.CURSORVERS_SEARCH_INDEX = json;
        if (!init()) {
          window.addEventListener('load', function () { init(); }, false);
        }
      })
      .catch(function (err) { console.warn(err); });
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
    initSearchIndex();
    initHeroExamples();
  });
})();
