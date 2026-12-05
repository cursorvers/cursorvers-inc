/*
 * site-search.js — サイト内検索の窓 (依存なし)。
 *
 * 索引は assets/search/search-index.json を scripts/build-search-index.mjs が作る。
 * 頁には次のどちらかで索引を読ませ、この js が初期化する。
 *   - <script type="application/json" id="cv-search-index">…</script> (JSON をそのまま埋める)
 *   - window.CURSORVERS_SEARCH_INDEX = { version, entries: [...] } (索引を js にした物)
 *
 * 入力中 (input の debounce) は外へ何も送らない (fetch を呼ばない)。
 * 送信 (submit) のとき、問いが in_scope なら追加の回答の層を試みる。
 * 層の切り替えは中継 (/api/ask) の側の 1 か所だけ。頁を開いてから 1 回だけ
 * GET /api/ask を呼び、応答の enabled が true のときだけ POST で問いを送る。
 * それ以外は「無効」と覚え、その頁を開いている間は二度と呼ばない。
 * 模型 (Workers AI / Claude 等) の名前はここに書かない。
 * 見える文に「AI」は書かない。
 */
(function (window, document) {
  "use strict";

  var CV_SEARCH_CONFIG = {
    maxResults: 6,
    minScore: 2.2,
    debounceMs: 120,
    contactUrl: "/contact.html",
    aiLayer: {
      endpoint: "/api/ask",
      timeoutMs: 8000,
      maxQuestionLength: 200,
      sourceCount: 4,
    },
    examples: [
      { q: "大田原正幸", kind: "人" },
      { q: "GOV-Lead", kind: "研修" },
      { q: "導入前のレビュー", kind: "サービス" },
      { q: "GuideScope", kind: "道具" },
      { q: "AWS Activate", kind: "お知らせ" },
      { q: "学会での登壇", kind: "お知らせ" },
      { q: "社会福祉法人", kind: "対象" },
      { q: "ベンダーの提案", kind: "対象" },
      { q: "記録の下書き", kind: "困りごと" },
      { q: "電子カルテ", kind: "困りごと" },
      { q: "補助金", kind: "資金" },
      { q: "所在地", kind: "会社のこと" },
    ],
  };

  /* ---------- 文字の正規化 ---------- */
  function normalizeText(value) {
    var text = String(value == null ? "" : value);
    if (typeof text.normalize === "function") text = text.normalize("NFKC");
    text = text.toLowerCase();
    text = text.replace(/[ァ-ヶ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); });
    return text.replace(/\s+/g, " ").trim();
  }
  function compactText(value) {
    return normalizeText(value).replace(/株式会社|カーソルバース/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
  }
  function bigrams(text) {
    var out = [], i;
    if (!text) return out;
    if (text.length < 3) return [text];
    for (i = 0; i < text.length - 1; i += 1) out.push(text.slice(i, i + 2));
    return out;
  }
  function unique(values) {
    var seen = Object.create(null);
    return values.filter(function (v) { if (!v || seen[v]) return false; seen[v] = true; return true; });
  }
  function hasTerm(q, t) {
    if (t === compactText("本社")) return /(^|[^日])本社/.test(q);
    return q.indexOf(t) !== -1;
  }

  /* ---------- 同義語の束 ---------- */
  var synonymGroups = [
    ["ai", "人工知能"],
    ["医療", "医療機関", "病院", "クリニック", "診療所", "hospital", "clinic"],
    ["社会福祉法人", "福祉", "介護", "保育", "welfare", "care"],
    ["ベンダー", "事業者", "開発会社", "メーカー", "vendor"],
    ["レビュー", "評価", "点検", "セカンドオピニオン", "審査", "review"],
    ["料金", "費用", "価格", "金額", "コスト", "cost", "price"],
    ["補助金", "助成金", "資金", "資金調達", "融資", "subsidy", "funding"],
    ["問い合わせ", "相談", "連絡", "予約", "contact", "inquiry"],
    ["ガバナンス", "統制", "管理体制", "責任分界", "governance"],
    ["育成", "研修", "教育", "人材", "講習", "training", "education"],
    ["会社", "会社情報", "会社概要", "company"],
    ["所在地", "住所", "本社", "本店", "address"],
    ["規約", "利用条件", "terms"],
    ["プライバシー", "個人情報", "privacy"],
    ["特商法", "特定商取引法", "表記"],
    ["導入", "実装", "伴走", "implementation"],
    ["アセスメント", "監査", "assessment", "audit"],
    ["提案", "提案書", "proposal"],
    ["記録", "書類", "documents", "record"],
    ["診断", "チェック", "診断キット", "diagnosis"],
    ["お知らせ", "ニュース", "新着", "news"],
    ["代表", "創業者", "founder"],
    ["メッセージ", "message"],
    ["ソフトウェア", "製品", "プロダクト", "software", "product"],
  ];
  var compactGroups = synonymGroups.map(function (g) { return unique(g.map(compactText).filter(Boolean)); });
  var synonymTermSet = (function () {
    var set = Object.create(null);
    compactGroups.forEach(function (g) { g.forEach(function (t) { set[t] = true; }); });
    return set;
  })();
  var preferGroups = [
    { terms: ["どんなこと", "してくれる", "何をする会社", "どんな会社", "何の会社", "事業内容", "頼め", "できること"], url: "/#paths-heading" },
    { terms: ["連絡", "相談したい", "問い合わせ先", "問い合わせたい", "どこに相談"], url: "/contact.html" },
    { terms: ["最近", "最新", "新着", "直近", "新しい"], url: "/news.html" },
    { terms: ["代表", "代表者", "創業者", "社長", "founder", "どんな人"], url: "/message.html" },
    { terms: ["所在地", "住所", "本社", "本店", "どこにある"], url: "/tokushoho.html" },
  ].map(function (g) { return { terms: unique(g.terms.map(compactText).filter(Boolean)), url: g.url }; });

  /* ---------- 問いの分類に使う語 ---------- */
  var broadGroups = ["ai", "医療", "社会福祉法人", "会社"].map(function (t) { return compactText(t); });
  var generalTopicTerms = ["天気", "株価", "為替", "レシピ", "料理", "旅行", "スポーツ", "ゲーム", "映画", "画像を作", "画像生成", "翻訳して", "宿題", "chatgpt", "gemini", "copilot"].map(compactText).filter(Boolean);
  var companyTerms = ["cursorvers", "カーソルバース", "当社", "御社", "貴社", "この会社", "代表", "大田原", "壁打ち", "導入伴走", "レビュー", "研修", "補助金", "お知らせ", "問い合わせ", "相談"].map(compactText).filter(Boolean);
  var broadTerms = ["予定", "方法", "情報", "内容", "場合", "必要", "可能", "利用", "対応", "確認", "詳細", "一覧", "現在", "今後", "以下", "以上", "全体", "一般", "目的", "理由", "結果", "状況", "予約"].map(compactText).filter(function (t) { return t && !synonymTermSet[t]; });

  /* ---------- 索引の準備 ---------- */
  function prepareEntries(raw) {
    return raw.map(function (e, i) {
      var headings = Array.isArray(e.headings) ? e.headings.map(String) : [];
      return {
        id: String(e.id || "e" + i), title: String(e.title || ""), summary: String(e.summary || ""), url: String(e.url || "/"),
        page: String(e.page || ""), body: String(e.body || ""), headings: headings, date: String(e.date || ""),
        external: !!(e.external && /^https?:/.test(String(e.url || ""))), sourceType: e.sourceType ? String(e.sourceType) : "",
        isPage: !/#/.test(String(e.url || "")),
        entity: !!e.entity, kind: e.kind ? String(e.kind) : "",
        links: (Array.isArray(e.links) ? e.links : []).map(function (l) { return { title: String((l && l.title) || ""), url: String((l && l.url) || ""), external: !!(l && l.external) }; }).filter(function (l) { return /^\/[^\/]/.test(l.url) || /^https:/.test(l.url); }),
        namesC: (Array.isArray(e.names) ? e.names : []).map(compactText).filter(function (t) { return t.length >= 2; }),
        wordsC: (Array.isArray(e.words) ? e.words : []).map(compactText).filter(function (t) { return t.length >= 2; }),
        titleC: compactText(e.title), summaryC: compactText(e.summary), bodyC: compactText(e.body),
        headingsC: headings.map(compactText).join("|"), order: i,
      };
    });
  }

  function coverage(field, grams) {
    if (!field || !grams.length) return 0;
    var hit = grams.reduce(function (n, g) { return n + (field.indexOf(g) !== -1 ? 1 : 0); }, 0);
    return hit / grams.length;
  }

  /* ---------- 問いの末尾を外す・決まった語の札 ---------- */
  var questionTails = ["ないといけませんか", "なければいけませんか", "できますか", "ありますか", "いますか", "ですか", "ますか", "について知りたい", "について教えて", "について", "を知りたい", "知りたい", "を教えてください", "を教えて", "教えて", "とは", "は"];
  function stripQuestionTail(q) {
    var original = String(q == null ? "" : q);
    var text = original, prev, i, t;
    do {
      prev = text;
      for (i = 0; i < questionTails.length; i += 1) {
        t = questionTails[i];
        if (text.length > t.length && text.slice(text.length - t.length) === t) { text = text.slice(0, text.length - t.length); break; }
      }
    } while (text !== prev);
    return text.length >= 2 ? text : original;
  }

  function matchEntity(query, entries) {
    var q = compactText(query);
    var t = stripQuestionTail(q);
    if (!q) return null;
    var best = null, bestLen = 0;
    (entries || []).forEach(function (e) {
      if (!e.entity) return;
      var len = 0;
      (e.namesC || []).forEach(function (n) {
        if (!n) return;
        if (q.indexOf(n) !== -1) len = Math.max(len, n.length);
        else if (q.length >= 3 && n.indexOf(q) === 0) len = Math.max(len, q.length);
      });
      (e.wordsC || []).forEach(function (w) {
        if (w && (w === q || w === t)) len = Math.max(len, w.length);
      });
      if (len > bestLen) { bestLen = len; best = e; }
    });
    return best;
  }

  /* ---------- 採点 (題・見出しを重く) ---------- */
  var W = { title: 6.0, heading: 4.5, pageHeading: 3.6, summary: 3.0, body: 1.2, prefer: 12 };
  function termScore(entry, term) {
    var s = 0;
    if (entry.titleC.indexOf(term) !== -1) s = Math.max(s, W.title);
    if (entry.headingsC.indexOf(term) !== -1) s = Math.max(s, entry.isPage ? W.pageHeading : W.heading);
    if (entry.summaryC.indexOf(term) !== -1) s = Math.max(s, W.summary);
    if (entry.bodyC.indexOf(term) !== -1) s = Math.max(s, W.body);
    if (!s && term.length >= 2) {
      var g = bigrams(term);
      var hw = entry.isPage ? W.pageHeading : W.heading;
      var cov = Math.max(coverage(entry.titleC, g) * W.title, coverage(entry.headingsC, g) * hw, coverage(entry.summaryC, g) * W.summary);
      if (cov >= hw) s = cov;
    }
    return s;
  }
  function scoreEntry(entry, query, concepts) {
    var q = compactText(query);
    var score = 0, matched = 0;
    concepts.forEach(function (group) {
      var best = group.reduce(function (b, t) { return Math.max(b, termScore(entry, t)); }, 0);
      if (best > 0) matched += 1;
      score += best;
    });
    if (!matched) return 0;
    var ratio = matched / concepts.length;
    score *= 0.5 + 0.5 * ratio;
    if (concepts.length > 1 && ratio === 1) score += 1.5;
    if (concepts.every(function (g) { return g.some(function (t) { return entry.titleC.indexOf(t) !== -1; }); })) score += 3;
    var rg = unique(bigrams(q));
    var residual = Math.max(coverage(entry.titleC, rg), coverage(entry.summaryC, rg) * 0.6, coverage(entry.bodyC, rg) * 0.3);
    score += residual * 2;
    if (q.length >= 2) {
      if (entry.titleC.indexOf(q) !== -1) score += 4;
      else if (entry.headingsC.indexOf(q) !== -1) score += 2.5;
      else if (entry.summaryC.indexOf(q) !== -1) score += 1;
    }
    return score;
  }

  function extractConcepts(query, entries) {
    var q = compactText(query);
    var concepts = [], used = [];
    if (!q) return concepts;
    compactGroups.forEach(function (group) {
      var hits = group.filter(function (t) { return hasTerm(q, t); });
      if (hits.length) { concepts.push(group); used = used.concat(hits); }
    });
    var candidates = [];
    entries.forEach(function (e) {
      [e.title].concat(e.headings).forEach(function (text) {
        var parts = String(text).match(/[一-鿿]+|[ぁ-ゟー]+|[a-zA-Z0-9][a-zA-Z0-9-]+/g) || [];
        parts.forEach(function (p) {
          if (/^[ぁ-ゟー]+$/.test(p)) return;
          var c = compactText(p);
          if (c.length < 2 || c.length > 8 || q.indexOf(c) === -1) return;
          if (broadTerms.indexOf(c) !== -1) return;
          if (!/^[一-鿿]+$/.test(p) && c.length < 3) return;
          candidates.push(c);
        });
      });
    });
    candidates = unique(candidates).sort(function (a, b) { return b.length - a.length; });
    candidates.forEach(function (c) {
      var covered = used.some(function (u) { return u.indexOf(c) !== -1 || c.indexOf(u) !== -1; });
      if (covered) return;
      used.push(c); concepts.push([c]);
    });
    var qParts = String(query).normalize("NFKC").match(/[一-鿿々ァ-ヶー]{2,}|[A-Za-z][A-Za-z0-9-]{2,}/g) || [];
    qParts.map(compactText).forEach(function (c) {
      if (c.length < 2 || broadTerms.indexOf(c) !== -1) return;
      if (used.some(function (u) { return u.indexOf(c) !== -1 || c.indexOf(u) !== -1; })) return;
      var inHeading = entries.some(function (e) {
        if (e.entity) return false;
        return e.titleC.indexOf(c) !== -1 || e.headingsC.indexOf(c) !== -1;
      });
      var inText = entries.some(function (e) {
        if (e.entity) return false;
        return e.summaryC.indexOf(c) !== -1 || e.bodyC.indexOf(c) !== -1;
      });
      if (!inHeading && !(inText && c.length >= 3)) return;
      used.push(c); concepts.push([c]);
    });
    return concepts;
  }

  function scoreOf(e, query, concepts, q) {
    var score;
    if (concepts.length) score = scoreEntry(e, query, concepts);
    else {
      var g = unique(bigrams(stripQuestionTail(q)));
      var cov = Math.max(coverage(e.titleC, g) * W.title, coverage(e.headingsC, g) * W.heading, coverage(e.summaryC, g) * W.summary);
      score = cov >= W.summary && (Math.max(coverage(e.titleC, g), coverage(e.headingsC, g), coverage(e.summaryC, g)) >= 0.8) ? cov : 0;
    }
    preferGroups.forEach(function (g) {
      if (e.url === g.url && g.terms.some(function (t) { return hasTerm(q, t); })) score += W.prefer;
    });
    return adjustScore(score, e, q);
  }

  function adjustScore(score, entry, q) {
    // 頁そのものの項目は点を半分にする (ただし題が問いにほぼ含まれるときは下げない)
    if (entry.url !== "/") return score;
    var covered = 0;
    var total = 0;
    for (var i = 0; i < entry.titleC.length; i++) {
      total++;
      if (q.indexOf(entry.titleC.charAt(i)) !== -1) covered++;
    }
    if (total > 0 && covered / total >= 0.8) return score;
    return score * 0.5;
  }

  function search(query, limit, ctx) {
    var entries = (ctx && ctx.entries) || [];
    var concepts = extractConcepts(query, entries);
    var max = typeof limit === "number" ? limit : CV_SEARCH_CONFIG.maxResults;
    var q = compactText(query);
    var results = entries.filter(function (e) { return !e.entity; }).map(function (e) {
      return { id: e.id, title: e.title, summary: e.summary, url: e.url, score: scoreOf(e, query, concepts, q), order: e.order, date: e.date, external: e.external, sourceType: e.sourceType };
    }).filter(function (r) { return r.score >= CV_SEARCH_CONFIG.minScore; })
      .sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        var aHash = a.url.indexOf("#") !== -1, bHash = b.url.indexOf("#") !== -1;
        if (aHash !== bHash) return aHash ? -1 : 1;
        if (a.date !== b.date) { if (!a.date) return 1; if (!b.date) return -1; return a.date < b.date ? 1 : -1; }
        return a.order - b.order;
      })
      .slice(0, max);
    var seenUrl = Object.create(null);
    return results.filter(function (r) { if (seenUrl[r.url]) return false; seenUrl[r.url] = true; return true; });
  }

  /* ---------- 問いの分類 ---------- */
  var medicalPatterns = ["症状", "病状", "診断して", "診察", "副作用", "治療", "疾患", "病気", "痛み", "頭痛", "腹痛", "発熱", "咳", "めまい", "吐き気", "だるさ", "飲んで", "治ります", "symptom", "diagnosis", "treatment", "prescription"];
  function isMedicalAdviceQuery(query) {
    var q = compactText(query);
    if (q === "導入診断" || q === "簡易診断" || q === "セルフチェック") return false;
    return medicalPatterns.some(function (t) { var c = compactText(t); return c && q.indexOf(c) !== -1; });
  }
  function looksLikePersonalInfo(query) {
    return /[^\s@]+@[^\s@]+\.[^\s@]+/.test(query) || /(\+81|0)\d[\d\-\s]{8,14}\d/.test(query) || /[一-鿿]{2,4}(様|さん|氏|先生)/.test(query);
  }

  function isBroadOnly(concepts, q) {
    if (concepts.length !== 1) return false;
    var group = concepts[0];
    if (!group.some(function (t) { return broadGroups.indexOf(t) !== -1; })) return false;
    if (companyTerms.some(function (t) { return q.indexOf(t) !== -1; })) return false;
    if (preferGroups.some(function (g) { return g.terms.some(function (t) { return hasTerm(q, t); }); })) return false;
    var hit = q.split("");
    group.forEach(function (t) {
      var i = q.indexOf(t);
      if (i !== -1) { for (var k = 0; k < t.length; k += 1) hit[i + k] = ""; }
    });
    var covered = hit.join("");
    return covered.length >= 4;
  }
  function isGeneralTopic(q) {
    if (companyTerms.some(function (t) { return q.indexOf(t) !== -1; })) return false;
    return generalTopicTerms.some(function (t) { return q.indexOf(t) !== -1; });
  }
  function nearestEntries(ctx) {
    var entries = (ctx && ctx.entries) || [];
    return entries.filter(function (e) { return !e.external && !e.entity; })
      .map(function (e) {
        var concepts = extractConcepts((ctx && ctx._lastQuery) || "", entries);
        return { entry: e, score: scoreOf(e, ctx._lastQuery || "", concepts, compactText(ctx._lastQuery || "")) };
      })
      .filter(function (x) { return x.score > 0; })
      .sort(function (a, b) { return b.score - a.score; })
      .slice(0, 2)
      .map(function (x) { return { title: x.entry.title, url: x.entry.url }; });
  }

  function blocksPersonalInfo(query, ctx) {
    if (!looksLikePersonalInfo(query)) return false;
    if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(query)) return true;
    if (/(\+81|0)\d[\d\-\s]{8,14}\d/.test(query)) return true;
    var bare = String(query).replace(/([一-鿿]{2,4})(様|さん|氏|先生)/g, "$1");
    var entity = matchEntity(bare, (ctx && ctx.entries) || []);
    return !(entity && entity.kind === "人");
  }

  /** 問いを in_scope / unrelated / not_found に分ける。 */
  function classifyQuery(query, ctx) {
    var q = compactText(query);
    var results = search(query, CV_SEARCH_CONFIG.maxResults, ctx);
    var medical = isMedicalAdviceQuery(query);
    var concepts = extractConcepts(query, (ctx && ctx.entries) || []);
    var entity = medical ? null : matchEntity(query, (ctx && ctx.entries) || []);
    var unrelated = false;
    if (medical) unrelated = true;
    else if (isBroadOnly(concepts, q)) unrelated = true;
    else if (isGeneralTopic(q)) unrelated = true;
    var kind = unrelated ? "unrelated" : ((results.length || entity) ? "in_scope" : "not_found");
    var nearest = [];
    if (kind !== "in_scope") {
      if (medical) nearest = [{ title: "事業内容", url: "/#paths" }];
      else {
        if (ctx) ctx._lastQuery = query;
        nearest = nearestEntries(ctx);
        if (!nearest.length) nearest = [{ title: "事業内容", url: "/#paths" }];
        if (ctx) delete ctx._lastQuery;
      }
    }
    return {
      kind: kind, results: kind === "in_scope" ? results : [], nearest: nearest,
      entity: entity ? { id: entity.id, kind: entity.kind, title: entity.title, url: entity.url, summary: entity.summary, links: entity.links } : null,
    };
  }

  /* ---------- 追加の回答の層 (切り替えは中継の側だけ) ---------- */
  function isSafeUrl(url) { return typeof url === "string" && /^\/[^\/]/.test(url); }
  function normalizeAiResponse(data) {
    if (!data || typeof data !== "object") return { status: "fallback", reason: "error", answer: null, sources: [] };
    return {
      status: data.status, reason: data.reason || null,
      answer: typeof data.answer === "string" ? data.answer.slice(0, 200) : null,
      sources: Array.isArray(data.sources) ? data.sources.filter(function (s) { return s && isSafeUrl(s.url); }).slice(0, 4)
        .map(function (s) { return { id: String(s.id || ""), title: String(s.title || ""), url: String(s.url) }; }) : [],
    };
  }
  function probeAiLayer(ctx) {
    if (ctx.layerState !== "unknown") return Promise.resolve(ctx.layerState);
    return window.fetch(CV_SEARCH_CONFIG.aiLayer.endpoint, { method: "GET", credentials: "same-origin" })
      .then(function (res) {
        if (!res.ok) throw new Error("http " + res.status);
        return res.json();
      })
      .then(function (data) {
        ctx.layerState = (data && data.enabled === true) ? "enabled" : "disabled";
        return ctx.layerState;
      })
      .catch(function () { ctx.layerState = "disabled"; return "disabled"; });
  }
  function askAiLayer(question, ids, ctx) {
    var cfg = CV_SEARCH_CONFIG.aiLayer;
    if (ctx.layerState !== "enabled") return Promise.resolve(null);
    if (!question || question.length < 2 || question.length > cfg.maxQuestionLength) return Promise.resolve({ status: "refused", reason: "too_long", answer: null, sources: [] });
    if (blocksPersonalInfo(question, ctx)) return Promise.resolve({ status: "refused", reason: "personal_info", answer: null, sources: [] });
    if (isMedicalAdviceQuery(question)) return Promise.resolve({ status: "refused", reason: "medical", answer: null, sources: [] });
    var controller = typeof window.AbortController === "function" ? new window.AbortController() : null;
    var timer = window.setTimeout(function () { if (controller) controller.abort(); }, cfg.timeoutMs);
    return window.fetch(cfg.endpoint, {
      method: "POST", credentials: "same-origin", signal: controller ? controller.signal : undefined,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: question, ids: ids.slice(0, cfg.sourceCount), indexVersion: ctx.indexVersion }),
    }).then(function (res) { if (!res.ok) throw new Error("http " + res.status); return res.json(); })
      .then(function (data) {
        window.clearTimeout(timer);
        var out = normalizeAiResponse(data);
        if (out.status === "fallback" && out.reason === "disabled") ctx.layerState = "disabled";
        return out;
      })
      .catch(function (e) {
        window.clearTimeout(timer);
        var msg = String(e && e.message || "");
        if (msg === "http 404") ctx.layerState = "disabled";
        return { status: "fallback", reason: "error", answer: null, sources: [] };
      });
  }

  /* ---------- 描画 ---------- */
  function clearChildren(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (text != null) node.textContent = text;
    return node;
  }
  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
  function sourceLabel(r) {
    if (r.external) {
      var host = "";
      var m = r.url.match(/^https?:\/\/([^\/]+)/);
      if (m) host = m[1];
      return host + (r.sourceType ? " (" + r.sourceType + ")" : "");
    }
    return "cursorvers.com" + r.url.split("#")[0];
  }
  function countAnnouncement(n) {
    return "公開ページから " + n + " 件。下向きの矢印キーで選べます";
  }
  function renderAiRegion(region, data, ctx) {
    clearChildren(region);
    region.setAttribute("aria-busy", "false");
    if (!data) { region.hidden = true; return; }
    if (data.status !== "answered" || !data.answer || !data.sources.length) { region.hidden = true; return; }
    region.hidden = false;
    region.appendChild(el("h3", { class: "cv-ai-answer__heading" }, "公開ページからのまとめ"));
    region.appendChild(el("p", { class: "cv-ai-answer__text" }, data.answer));
    region.appendChild(el("h4", { class: "cv-ai-answer__sources-heading" }, "出どころ"));
    var ul = el("ul", { class: "cv-ai-answer__sources" });
    data.sources.forEach(function (s) { var li = el("li"); li.appendChild(el("a", { href: s.url }, s.title || s.url)); ul.appendChild(li); });
    region.appendChild(ul);
    announce(ctx, "公開ページからのまとめが出ました");
  }
  function renderEntity(ctx, entity) {
    var region = ctx.entityEl;
    if (!region) return;
    clearChildren(region);
    if (!entity) { region.hidden = true; return; }
    region.hidden = false;
    region.setAttribute("aria-label", entity.title + " のまとめ");
    region.appendChild(el("p", { class: "cv-search__entity-kind" }, entity.kind));
    var h = el("h3", { class: "cv-search__entity-title" });
    h.appendChild(el("a", { href: entity.url }, entity.title));
    region.appendChild(h);
    region.appendChild(el("p", { class: "cv-search__entity-summary" }, entity.summary));
    var ul = el("ul", { class: "cv-search__entity-links" });
    (entity.links || []).forEach(function (l) {
      var attrs = { href: l.url };
      if (l.external) { attrs.target = "_blank"; attrs.rel = "noopener noreferrer"; }
      var li = el("li");
      li.appendChild(el("a", attrs, l.title || l.url));
      ul.appendChild(li);
    });
    region.appendChild(ul);
    region.appendChild(el("p", { class: "cv-search__source" }, "出どころ: cursorvers.com" + String(entity.url || "").split("#")[0]));
  }
  function renderResults(ctx, results) {
    clearChildren(ctx.listEl);
    results.forEach(function (r, i) {
      var li = el("li", { id: ctx.baseId + "-option-" + i, class: "cv-search__option", role: "option", "aria-selected": "false" });
      var attrs = { href: r.url, class: "cv-search__link" };
      if (r.external) { attrs.target = "_blank"; attrs.rel = "noopener noreferrer"; }
      var a = el("a", attrs);
      a.appendChild(el("span", { class: "cv-search__title" }, r.title));
      a.appendChild(el("span", { class: "cv-search__summary" }, r.summary));
      a.appendChild(el("span", { class: "cv-search__source" }, "出どころ: " + sourceLabel(r)));
      li.appendChild(a); ctx.listEl.appendChild(li);
    });
    ctx.results = results;
    ctx.countEl.textContent = results.length ? "公開ページから " + results.length + " 件" : "";
  }
  function renderGuide(ctx, kind, nearest, titleOverride) {
    clearChildren(ctx.noEl);
    ctx.noEl.hidden = false;
    var title = titleOverride || (kind === "unrelated"
      ? "この窓では Cursorvers 株式会社のことをお調べいただけます"
      : "公開しているページには、お探しのことが見つかりませんでした");
    ctx.noEl.appendChild(el("p", { class: "cv-search__guide-title" }, title));
    if (!titleOverride && nearest && nearest.length) {
      ctx.noEl.appendChild(el("p", { class: "cv-search__no-text" }, "近いページ"));
      var nav = el("p", { class: "cv-search__guide-near" });
      nearest.forEach(function (n, i) {
        if (i) nav.appendChild(document.createTextNode(" "));
        nav.appendChild(el("a", { href: n.url, class: "cv-search__near-link" }, n.title));
      });
      ctx.noEl.appendChild(nav);
    }
    ctx.noEl.appendChild(el("a", { href: CV_SEARCH_CONFIG.contactUrl, class: "cv-search__no-contact" }, "お問い合わせページへ"));
    ctx.countEl.textContent = kind === "unrelated" ? "この窓で扱う範囲の外です" : "公開ページでは見つかりませんでした";
    announce(ctx, title);
  }
  function renderNoResults(ctx, query) {
    renderGuide(ctx, "not_found", [], null);
  }
  function announce(ctx, text) {
    ctx.liveEl.textContent = "";
    window.setTimeout(function () { ctx.liveEl.textContent = text; }, 30);
  }
  function setState(ctx, state, query) {
    ctx.state = state;
    ctx.panelEl.hidden = state === "closed";
    ctx.inputEl.setAttribute("aria-expanded", state === "closed" ? "false" : "true");
    ctx.inputEl.removeAttribute("aria-activedescendant");
    ctx.activeIndex = -1;
    if (state !== "closed" && query) {
      var c = classifyQuery(query, ctx);
      renderEntity(ctx, c.entity);
      renderResults(ctx, c.results);
      ctx.noEl.hidden = c.kind === "in_scope";
      if (c.kind !== "in_scope") renderGuide(ctx, c.kind, c.nearest, null);
      else if (c.entity && !c.results.length) { ctx.countEl.textContent = ""; announce(ctx, c.entity.title + " のまとめ"); }
      else if (c.entity) announce(ctx, c.entity.title + " のまとめと、公開ページから " + c.results.length + " 件");
      else if (c.results.length) announce(ctx, countAnnouncement(c.results.length));
      ctx.panelEl.classList.toggle("is-open", !prefersReducedMotion());
    }
    if (state === "closed") renderEntity(ctx, null);
  }
  function moveActive(ctx, delta) {
    var items = ctx.listEl.querySelectorAll('[role="option"]');
    if (!items.length) return;
    ctx.activeIndex = (ctx.activeIndex + delta + items.length) % items.length;
    Array.prototype.forEach.call(items, function (li, i) { li.setAttribute("aria-selected", i === ctx.activeIndex ? "true" : "false"); li.classList.toggle("is-active", i === ctx.activeIndex); });
    ctx.inputEl.setAttribute("aria-activedescendant", items[ctx.activeIndex].id);
    if (items[ctx.activeIndex].scrollIntoView) items[ctx.activeIndex].scrollIntoView({ block: "nearest" });
  }
  function go(ctx) {
    var a = ctx.activeIndex >= 0 ? ctx.listEl.querySelectorAll('[role="option"]')[ctx.activeIndex].querySelector("a") : ctx.listEl.querySelector("a");
    if (a) window.location.href = a.getAttribute("href");
  }
  function submitQuery(ctx) {
    var query = ctx.inputEl.value.replace(/\s+/g, " ").trim();
    if (!query) { setState(ctx, "closed", ""); return; }
    setState(ctx, "answer", query);
    if (blocksPersonalInfo(query, ctx)) {
      clearChildren(ctx.listEl); ctx.results = [];
      ctx.noEl.hidden = false;
      renderGuide(ctx, "unrelated", null, "お名前や連絡先は入れないでください");
      return;
    }
    var c = classifyQuery(query, ctx);
    if (c.kind !== "in_scope") {
      ctx.aiEl.hidden = true;
      return;
    }
    var ids = ctx.results.filter(function (r) { return !r.external; }).map(function (r) { return r.id; });
    if (!ids.length) {
      ctx.aiEl.hidden = true;
      return;
    }
    ctx.aiEl.hidden = false; ctx.aiEl.setAttribute("aria-busy", "true");
    clearChildren(ctx.aiEl);
    ctx.aiEl.appendChild(el("p", { class: "cv-ai-answer__loading" }, "回答を準備しています"));
    if (ctx.submitEl) ctx.submitEl.disabled = true;
    probeAiLayer(ctx).then(function () { return askAiLayer(query, ids, ctx); }).then(function (data) {
      if (ctx.submitEl) ctx.submitEl.disabled = false;
      if (data && (data.status === "refused" || data.reason === "out_of_scope")) {
        ctx.aiEl.hidden = true;
        var g = classifyQuery(query, ctx);
        renderGuide(ctx, "unrelated", g.nearest, null);
        return;
      }
      if (data && data.status === "answered" && (!data.answer || !data.sources.length)) {
        ctx.aiEl.hidden = true;
        renderGuide(ctx, "not_found", c.nearest, null);
        return;
      }
      renderAiRegion(ctx.aiEl, data, ctx);
    });
  }
  function loadIndex(doc, win) {
    var holder = doc.getElementById("cv-search-index");
    if (holder) { try { return JSON.parse(holder.textContent); } catch (e) { return null; } }
    var g = win.CURSORVERS_SEARCH_INDEX;
    if (Array.isArray(g)) return { entries: g };
    if (g && Array.isArray(g.entries)) return g;
    return null;
  }
  function init(root) {
    var scope = typeof root === "string" ? document.querySelector(root) : (root || document);
    if (!scope) return null;
    var inputEl = scope.querySelector("[data-cv-search-input]");
    if (!inputEl || inputEl.getAttribute("data-cv-search-ready") === "true") return null;
    var panelEl = scope.querySelector("[data-cv-search-panel]");
    var listEl = scope.querySelector("[data-cv-search-list]");
    if (!panelEl || !listEl) return null;
    var index = loadIndex(document, window);
    if (!index || !Array.isArray(index.entries) || !index.entries.length) return null;
    var formEl = inputEl.closest("form") || scope.querySelector("form");
    var ctx = {
      inputEl: inputEl, formEl: formEl, panelEl: panelEl, listEl: listEl, baseId: inputEl.id || "cv-search",
      countEl: scope.querySelector("[data-cv-search-count]"), liveEl: scope.querySelector("[data-cv-search-live]"),
      noEl: scope.querySelector("[data-cv-search-no]"), aiEl: scope.querySelector("[data-cv-ai-answer]"),
      submitEl: formEl ? formEl.querySelector('[type="submit"]') : null,
      entries: prepareEntries(index.entries), results: [], activeIndex: -1, state: "closed",
      layerState: "unknown", indexVersion: index.version || null,
    };
    ["countEl", "liveEl", "noEl", "aiEl"].forEach(function (k) { if (!ctx[k]) ctx[k] = document.createElement(k === "countEl" || k === "liveEl" ? "span" : "div"); });
    ctx.entityEl = scope.querySelector("[data-cv-search-entity]");
    if (!ctx.entityEl) ctx.entityEl = el("section", { class: "cv-search__entity", "data-cv-search-entity": "" });
    ctx.entityEl.hidden = true;
    panelEl.insertBefore(ctx.entityEl, panelEl.firstChild);
    if (!inputEl.id) inputEl.id = ctx.baseId;
    if (!listEl.id) listEl.id = ctx.baseId + "-listbox";
    inputEl.setAttribute("role", "combobox"); inputEl.setAttribute("aria-autocomplete", "list"); inputEl.setAttribute("aria-expanded", "false");
    inputEl.setAttribute("aria-controls", listEl.id); inputEl.setAttribute("aria-haspopup", "listbox"); inputEl.setAttribute("autocomplete", "off");
    if (!inputEl.getAttribute("aria-label") && !inputEl.getAttribute("aria-labelledby")) inputEl.setAttribute("aria-label", "サイト内を検索");
    listEl.setAttribute("role", "listbox"); if (!listEl.getAttribute("aria-label")) listEl.setAttribute("aria-label", "検索結果");
    ctx.liveEl.setAttribute("role", "status"); ctx.liveEl.setAttribute("aria-live", "polite"); ctx.liveEl.className = "cv-sr-only";
    if (!ctx.liveEl.parentNode) document.body.appendChild(ctx.liveEl);
    ctx.aiEl.setAttribute("role", "region"); ctx.aiEl.setAttribute("aria-live", "polite"); ctx.aiEl.setAttribute("aria-label", "追加の回答");
    inputEl.setAttribute("data-cv-search-ready", "true");
    panelEl.hidden = true; ctx.noEl.hidden = true; ctx.aiEl.hidden = true;

    var timer = 0;
    function onInput() {
      window.clearTimeout(timer);
      timer = window.setTimeout(function () { var q = ctx.inputEl.value.trim(); setState(ctx, q ? "open" : "closed", q); }, CV_SEARCH_CONFIG.debounceMs);
    }
    function onSubmit(e) { e.preventDefault(); window.clearTimeout(timer); submitQuery(ctx); }
    function onKey(e) {
      if (e.key === "ArrowDown") { e.preventDefault(); if (ctx.state === "closed") setState(ctx, "open", ctx.inputEl.value.trim()); else moveActive(ctx, 1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); moveActive(ctx, -1); }
      else if (e.key === "Enter") { if (ctx.activeIndex >= 0 && (ctx.state === "open" || ctx.state === "answer")) { e.preventDefault(); go(ctx); } }
      else if (e.key === "Escape") { e.preventDefault(); if (ctx.state !== "closed") { setState(ctx, "closed", ""); ctx.inputEl.value = ""; } ctx.inputEl.focus(); }
    }
    inputEl.addEventListener("input", onInput);
    inputEl.addEventListener("keydown", onKey);
    if (formEl) formEl.addEventListener("submit", onSubmit);
    document.addEventListener("click", function (e) { if (!scope.contains(e.target) && ctx.state === "open") setState(ctx, "closed", ""); });
    Array.prototype.forEach.call(scope.querySelectorAll("[data-cv-search-query]"), function (b) {
      b.addEventListener("click", function () { ctx.inputEl.value = b.getAttribute("data-cv-search-query") || ""; ctx.inputEl.focus(); setState(ctx, "open", ctx.inputEl.value.trim()); });
    });
    try { var q = new URLSearchParams(window.location.search).get("q"); if (q) { ctx.inputEl.value = q; submitQuery(ctx); } } catch (e) { /* noop */ }
    return ctx;
  }

  window.CursorversSiteSearch = {
    config: CV_SEARCH_CONFIG, init: init, search: search, classifyQuery: classifyQuery, extractConcepts: extractConcepts, prepareEntries: prepareEntries, matchEntity: matchEntity, stripQuestionTail: stripQuestionTail,
    normalizeText: normalizeText, compactText: compactText, isMedicalAdviceQuery: isMedicalAdviceQuery, looksLikePersonalInfo: looksLikePersonalInfo,
    normalizeAiResponse: normalizeAiResponse, blocksPersonalInfo: blocksPersonalInfo,
  };
  if (typeof document !== "undefined" && document) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { init(); });
    else init();
  }
})(typeof window !== "undefined" ? window : globalThis, typeof document !== "undefined" ? document : null);
