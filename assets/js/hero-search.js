(function () {
  'use strict';

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var INDEX_URL = '/assets/search/search-index.json?v=20261205d';
  var CSS_URL = '/assets/search/site-search.css?v=20261205d';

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

  // 窓の例文の入れ替え (各文は「例: 」を含めて短く。スマホの窓の幅に収める)
  function initHeroExamples() {
    var field = document.querySelector('.lp-hero__field');
    var ex = field && field.querySelector('[data-hero-example]');
    var input = field && field.querySelector('[data-cv-search-input]');
    if (!field || !ex) return;

    var fallback = [
      '記録の下書き',
      'ベンダーの提案',
      'AIの補助金',
      'ガバナンス研修',
      '社会福祉法人',
      '導入実績'
    ];
    var config = window.CursorversSiteSearch && window.CursorversSiteSearch.config;
    var examples = [
      (config && Array.isArray(config.examples) && config.examples.length)
        ? config.examples.map(function (e) { return e.q; })
        : fallback
    ];
    var idx = Math.floor(Math.random() * examples.length);
    ex.textContent = '例: ' + examples[idx];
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
        ex.textContent = '例: ' + examples[idx];
        ex.classList.remove('is-swapping');
      }, 300);
    }, 6000);
  }

  // 例の札を、一覧 (config.examples) から無作為に 3 つ (kind がすべて違うもの) に替える
  function initChipSwap() {
    var config = window.CursorversSiteSearch && window.CursorversSiteSearch.config;
    var examples = config && Array.isArray(config.examples) ? config.examples : [];
    var box = document.querySelector('#main .lp-hero__examples');
    if (!box || examples.length < 3) return;
    var chips = box.querySelectorAll('.lp-chip');
    if (chips.length !== 3) return;
    var pool = examples.slice();
    var picked = [];
    while (picked.length < 3 && pool.length) {
      var i = Math.floor(Math.random() * pool.length);
      var e = pool.splice(i, 1)[0];
      if (picked.some(function (p) { return p.kind === e.kind; })) continue;
      picked.push(e);
    }
    picked.forEach(function (e, n) {
      chips[n].textContent = e.q;
      chips[n].setAttribute('data-cv-search-query', e.q);
    });
  }

  // スマホで、結果の panel の上端を画面の上から 76px の所へ
  function scrollToPanel() {
    var panel = document.querySelector('[data-cv-search-panel]');
    if (!panel || panel.hidden) return;
    if (!window.matchMedia('(max-width: 767px)').matches) return;
    var top = panel.getBoundingClientRect().top + window.pageYOffset - 76;
    window.scrollTo({ top: top, behavior: reduce ? 'instant' : 'smooth' });
  }

  // 例の札の欄の出し入れ (CSS の :focus-within は使わない。Safari は button を押しても focus が移らないため)
  function initExamplesPanel() {
    var box = document.querySelector('.lp-hero__search');
    var field = document.querySelector('.lp-hero__field');
    var input = field && field.querySelector('[data-cv-search-input]');
    var form = box && box.querySelector('form');
    var panel = box && box.querySelector('[data-cv-search-panel]');
    if (!box || !input || !form || !panel) return;

    var open = function () {
      // 入力欄が空で、結果の panel が hidden のときだけ
      if (input.value === '' && panel.hidden) {
        box.classList.add('is-examples-open');
      }
    };
    var close = function () {
      box.classList.remove('is-examples-open');
    };

    // 開く: 入力欄の focus、または窓の箱の中の pointerdown
    input.addEventListener('focus', open, false);
    box.addEventListener('pointerdown', open, false);

    // 閉じる: 1 字以上入ったとき
    input.addEventListener('input', function () {
      if (input.value !== '') close();
    }, false);
    // 閉じる: 窓の箱の中の Escape
    box.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close();
    }, false);
    // 閉じる: 窓の箱の外の pointerdown
    document.addEventListener('pointerdown', function (e) {
      if (!box.contains(e.target)) close();
    }, false);
    // 閉じる: 札が押されたとき (札の検索は site-search.js が受け持つ)
    box.addEventListener('click', function (e) {
      if (e.target.closest('.lp-chip')) {
        close();
        setTimeout(scrollToPanel, 60);
      }
    }, false);
    // 閉じる: フォームが送られたとき
    form.addEventListener('submit', function () {
      close();
      setTimeout(scrollToPanel, 60);
    }, false);
    // 閉じる: focusout のうち、relatedTarget が null でなく、かつ箱の外のとき。
    // relatedTarget が null のときは閉じない (Safari で札を押したとき。閉じると click が起きなくなる)
    box.addEventListener('focusout', function (e) {
      if (e.relatedTarget && !box.contains(e.relatedTarget)) close();
    }, false);
    // 結果の panel が開いている間は閉じておく
    if (window.MutationObserver) {
      new MutationObserver(function () {
        if (!panel.hidden) close();
      }).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    initLazySearch();
    initHeroExamples();
    initChipSwap();
    initExamplesPanel();
  });
})();
