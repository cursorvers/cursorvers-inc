/**
 * 検索の窓 (assets/search/site-search.js) の試験。試験用の小さな頁 (tests/fixtures/site-search/index.html) で動かす。
 * 索引は本物 (assets/search/search-index.json)。本物の index.html は触らない。
 *
 * locator 回避の方針は hero-mono.spec.js に合わせ、page.evaluate / page.waitForFunction を主に使う。
 * BASE_URL があるとき (deploy の smoke-test) は丸ごと skip する (試験用の頁が本番に無いため)。
 */
const { test, expect } = require("@playwright/test");

const FIXTURE = "/tests/fixtures/site-search/index.html";

async function openFixture(page) {
  await page.goto(FIXTURE, { waitUntil: "commit" });
  await page.waitForFunction(() => window.__cvReady === true);
  const error = await page.evaluate(() => window.__cvError || null);
  expect(error).toBeNull();
}

/** 入力して (debounce を越えて) 候補が出るのを待ち、候補の URL・題を返す。 */
async function typeAndWait(page, query) {
  await page.evaluate((q) => {
    const input = document.querySelector("[data-cv-search-input]");
    input.focus();
    input.value = q;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, query);
  await page.waitForFunction(
    (q) => {
      const input = document.querySelector("[data-cv-search-input]");
      const panel = document.querySelector("[data-cv-search-panel]");
      return input.value.trim() === q && !panel.hidden;
    },
    query,
    { timeout: 5000 }
  );
  return readResults(page);
}

async function readResults(page) {
  return page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('[data-cv-search-list] [role="option"]'));
    return items.map((li) => {
      const a = li.querySelector("a");
      return { href: a.getAttribute("href"), title: a.querySelector(".cv-search__title").textContent, summary: a.querySelector(".cv-search__summary").textContent, source: a.querySelector(".cv-search__source") && a.querySelector(".cv-search__source").textContent, selected: li.getAttribute("aria-selected"), target: a.getAttribute("target") };
    });
  });
}

async function submitQuery(page, query) {
  await page.evaluate((q) => {
    const form = document.querySelector("[data-cv-search] form");
    document.querySelector("[data-cv-search-input]").value = q;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  }, query);
  await page.waitForFunction(() => !document.querySelector("[data-cv-search-panel]").hidden);
}

async function readGuide(page) {
  return page.evaluate(() => {
    const box = document.querySelector("[data-cv-search-no]");
    return {
      hidden: box.hidden,
      text: box.textContent,
      links: Array.from(box.querySelectorAll("a")).map((a) => ({ href: a.getAttribute("href"), text: a.textContent })),
      count: document.querySelector("[data-cv-search-count]").textContent,
    };
  });
}

test.describe("検索の窓 (site-search)", () => {
  test.skip(!!process.env.BASE_URL, "手元専用: 試験用の頁 tests/fixtures/site-search/ は本番に配らないので、BASE_URL があるときは走らせない");
  test.use({ serviceWorkers: "block" });

  test("初期化: combobox・listbox・live region の属性が付き、外へ何も送らない", async ({ page }) => {
    const requests = [];
    page.on("request", (r) => requests.push(r.url()));
    await openFixture(page);
    const a11y = await page.evaluate(() => {
      const input = document.querySelector("[data-cv-search-input]");
      const list = document.querySelector("[data-cv-search-list]");
      const live = document.querySelector("[data-cv-search-live]");
      const ai = document.querySelector("[data-cv-ai-answer]");
      return {
        role: input.getAttribute("role"), expanded: input.getAttribute("aria-expanded"), controls: input.getAttribute("aria-controls"),
        label: input.getAttribute("aria-label") || (input.labels && input.labels[0] && input.labels[0].textContent), haspopup: input.getAttribute("aria-haspopup"),
        listRole: list.getAttribute("role"), listId: list.id, liveRole: live.getAttribute("role"), liveLive: live.getAttribute("aria-live"),
        aiHidden: ai.hidden, panelHidden: document.querySelector("[data-cv-search-panel]").hidden,
      };
    });
    expect(a11y.role).toBe("combobox");
    expect(a11y.expanded).toBe("false");
    expect(a11y.controls).toBe(a11y.listId);
    expect(a11y.haspopup).toBe("listbox");
    expect(a11y.label).toContain("サイト内を検索");
    expect(a11y.listRole).toBe("listbox");
    expect(a11y.liveRole).toBe("status");
    expect(a11y.liveLive).toBe("polite");
    expect(a11y.aiHidden).toBe(true);
    expect(a11y.panelHidden).toBe(true);
    // 読み込み時の通信は頁・js・css・索引 (同じ origin) だけ
    const external = requests.filter((u) => !u.startsWith("http://127.0.0.1:") && !u.startsWith("http://localhost:"));
    expect(external).toEqual([]);
    expect(requests.some((u) => u.includes("/api/ask"))).toBe(false);
    // 見える文に「AI」を書かない (例の button と索引の題は別)
    const visible = await page.evaluate(() => document.querySelector("[data-cv-search]").innerText);
    expect(visible).not.toMatch(/AI/);
  });

  const questions = [
    { q: "補助金", expect: [/\/subsidy\.html/] },
    { q: "福祉", expect: [/\/welfare-ai\.html/] },
    { q: "ガバナンス研修", expect: [/\/gov-lead\.html/, /^\/#paths/, /^\/$/] },
    { q: "NVIDIA Inception", expect: [/\/news\/2026-10-17-nvidia-inception\.html/] },
    { q: "代表メッセージ", expect: [/\/message\.html/] },
    { q: "プライバシーポリシー", expect: [/\/privacy\.html/] },
    { q: "お問い合わせ", expect: [/\/contact\.html/] },
    { q: "利用規約", expect: [/\/terms\.html/] },
  ];

  for (const { q, expect: patterns } of questions) {
    test(`問い「${q}」で期待の頁が上位に出る`, async ({ page }) => {
      await openFixture(page);
      const results = await typeAndWait(page, q);
      expect(results.length).toBeGreaterThan(0);
      const top = results.slice(0, 3).map((r) => r.href);
      const hit = top.some((href) => patterns.some((p) => p.test(href)));
      expect(hit, `上位 3 件: ${JSON.stringify(top)}`).toBe(true);
      for (const r of results) {
        expect(r.title.length).toBeGreaterThan(0);
        expect(r.summary.length).toBeGreaterThan(0);
        expect(r.selected).toBe("false");
        // 出どころの行
        expect(r.source).toMatch(/^出どころ: /);
        if (r.href.startsWith("/")) {
          expect(r.source).toContain("cursorvers.com");
        } else {
          expect(r.target).toBe("_blank");
          expect(r.source).toMatch(/\(.+\)$/);
        }
      }
    });
  }

  test("問い「代表者について知りたい」で創業者の頁が上位に出る", async ({ page }) => {
    await openFixture(page);
    const results = await typeAndWait(page, "代表者について知りたい");
    expect(results.length).toBeGreaterThan(0);
    const top = results.slice(0, 3).map((r) => r.href);
    expect(top, `上位 3 件: ${JSON.stringify(top)}`).toContain("/message.html");
  });

  test("当たらないときは not_found の案内 (近いページ・お問い合わせ) を出す", async ({ page }) => {
    await openFixture(page);
    const results = await typeAndWait(page, "qqzxvjkw");
    expect(results).toEqual([]);
    const guide = await readGuide(page);
    expect(guide.hidden).toBe(false);
    expect(guide.text).toContain("公開しているページには、お探しのことが見つかりませんでした");
    expect(guide.text).toContain("近いページ");
    expect(guide.links.some((l) => l.href === "/contact.html" && l.text === "お問い合わせページへ")).toBe(true);
    expect(guide.count).toContain("公開ページでは見つかりませんでした");
  });

  test("関係しない問いは unrelated の案内を出す", async ({ page }) => {
    await openFixture(page);
    for (const q of ["頭痛が続くときに飲む薬は", "ChatGPTで画像を作る方法"]) {
      await typeAndWait(page, q);
      const results = await readResults(page);
      expect(results).toEqual([]);
      const guide = await readGuide(page);
      expect(guide.hidden).toBe(false);
      expect(guide.text).toContain("この窓では Cursorvers 株式会社のことをお調べいただけます");
      expect(guide.links.some((l) => l.href === "/contact.html")).toBe(true);
      expect(guide.count).toContain("この窓で扱う範囲の外です");
    }
  });

  test("根拠の無い問いは案内とお問い合わせの link を出す", async ({ page }) => {
    await openFixture(page);
    await typeAndWait(page, "社員は何人いますか");
    const results = await readResults(page);
    expect(results).toEqual([]);
    const guide = await readGuide(page);
    expect(guide.hidden).toBe(false);
    expect(guide.text).toContain("見つかりませんでした");
    expect(guide.links.some((l) => l.href === "/contact.html")).toBe(true);
  });

  test("問い「上場の予定はありますか」は 0 件で not_found の案内を出す", async ({ page }) => {
    await openFixture(page);
    await typeAndWait(page, "上場の予定はありますか");
    const results = await readResults(page);
    expect(results).toEqual([]);
    const guide = await readGuide(page);
    expect(guide.hidden).toBe(false);
    expect(guide.text).toContain("見つかりませんでした");
    expect(guide.links.some((l) => l.href === "/contact.html")).toBe(true);
    expect(guide.count).toContain("公開ページでは見つかりませんでした");
  });

  test("入力した文字は HTML として実行されない", async ({ page }) => {
    await openFixture(page);
    await typeAndWait(page, "<script>alert(1)</script>");
    const state = await page.evaluate(() => ({
      scripts: document.querySelectorAll("[data-cv-search] script").length,
      input: document.querySelector("[data-cv-search-input]").value,
    }));
    expect(state.scripts).toBe(0);
    expect(state.input).toContain("<script>");
  });

  test("keyboard: 下・上で候補を選び、Enter でその頁へ行き、Esc で閉じる", async ({ page }) => {
    await openFixture(page);
    await typeAndWait(page, "補助金");
    const activeAfterDown = await page.evaluate(() => {
      const input = document.querySelector("[data-cv-search-input]");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      const first = document.querySelector('[data-cv-search-list] [role="option"]');
      return { active: input.getAttribute("aria-activedescendant"), firstId: first.id, firstSelected: first.getAttribute("aria-selected"), href: first.querySelector("a").getAttribute("href") };
    });
    expect(activeAfterDown.active).toBe(activeAfterDown.firstId);
    expect(activeAfterDown.firstSelected).toBe("true");

    const afterEsc = await page.evaluate(() => {
      const input = document.querySelector("[data-cv-search-input]");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      return { expanded: input.getAttribute("aria-expanded"), panelHidden: document.querySelector("[data-cv-search-panel]").hidden, value: input.value };
    });
    expect(afterEsc.expanded).toBe("false");
    expect(afterEsc.panelHidden).toBe(true);
    expect(afterEsc.value).toBe("");

    const results = await typeAndWait(page, "補助金");
    await page.evaluate(() => {
      const input = document.querySelector("[data-cv-search-input]");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });
    const activeHref = await page.evaluate(() => document.getElementById(document.querySelector("[data-cv-search-input]").getAttribute("aria-activedescendant")).querySelector("a").getAttribute("href"));
    expect(activeHref).toBe(results[0].href);
    await Promise.all([page.waitForNavigation({ waitUntil: "commit" }), page.evaluate(() => document.querySelector("[data-cv-search-input]").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })))]);
    expect(new URL(page.url()).pathname + new URL(page.url()).hash).toBe(results[0].href);
  });

  test("入力中 (送信しない) には /api/ask が 1 回も呼ばれない", async ({ page }) => {
    const asked = [];
    await page.route("**/api/ask", (route) => { asked.push(route.request().method()); route.fulfill({ status: 404 }); });
    await openFixture(page);
    await typeAndWait(page, "補助金");
    await typeAndWait(page, "レビュー");
    await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));
    expect(asked).toEqual([]);
  });

  test("中継が 404 のとき: 送信で GET が 1 回だけ呼ばれ、POST は 0 回", async ({ page }) => {
    const asked = [];
    await page.route("**/api/ask", (route) => { asked.push(route.request().method()); route.fulfill({ status: 404 }); });
    await openFixture(page);
    for (const q of ["レビュー", "レビュー 料金"]) {
      await submitQuery(page, q);
      await page.evaluate(() => new Promise((r) => setTimeout(r, 150)));
      const state = await page.evaluate(() => ({ aiHidden: document.querySelector("[data-cv-ai-answer]").hidden, count: document.querySelectorAll('[data-cv-search-list] [role="option"]').length }));
      expect(state.count).toBeGreaterThan(0);
      expect(state.aiHidden).toBe(true);
    }
    expect(asked).toEqual(["GET"]);
  });

  test("中継が有効のとき: 答えが textContent で出て、出どころの link があり、見える字に「AI」が無い", async ({ page }) => {
    const asked = [];
    await page.route("**/api/ask", (route) => {
      const req = route.request();
      asked.push(req.method());
      if (req.method() === "GET") {
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ enabled: true }) });
      } else {
        asked.push(JSON.parse(req.postData() || "null"));
        route.fulfill({
          status: 200, contentType: "application/json",
          body: JSON.stringify({ status: "answered", answer: "<b>答えの文</b>", sources: [{ id: "x", title: "出どころの頁", url: "/medical-ai.html" }, { id: "y", title: "外の URL は弾く", url: "https://example.com/x" }], reason: null }),
        });
      }
    });
    await openFixture(page);
    await submitQuery(page, "レビュー");
    await page.waitForFunction(() => !document.querySelector("[data-cv-ai-answer]").hidden && document.querySelector("[data-cv-ai-answer]").getAttribute("aria-busy") === "false");
    const region = await page.evaluate(() => {
      const r = document.querySelector("[data-cv-ai-answer]");
      return { text: r.textContent, bold: r.querySelectorAll("b").length, sources: Array.from(r.querySelectorAll("a")).map((a) => a.getAttribute("href")) };
    });
    const posts = asked.filter((a) => a && a.question);
    expect(asked.filter((a) => a === "GET").length).toBe(1);
    expect(posts.length).toBe(1);
    expect(posts[0].question).toBe("レビュー");
    expect(Array.isArray(posts[0].ids)).toBe(true);
    expect(posts[0].ids.length).toBeGreaterThan(0);
    expect(posts[0].ids.length).toBeLessThanOrEqual(4);
    expect(region.text).toContain("公開ページからのまとめ");
    expect(region.text).toContain("<b>答えの文</b>");
    expect(region.bold).toBe(0);
    expect(region.text).toContain("出どころ");
    expect(region.sources).toEqual(["/medical-ai.html"]);
    expect(region.text).not.toMatch(/AI/);
  });

  test("関係しない問いを送信しても /api/ask は呼ばれない", async ({ page }) => {
    const asked = [];
    await page.route("**/api/ask", (route) => { asked.push(route.request().method()); route.fulfill({ status: 404 }); });
    await openFixture(page);
    await submitQuery(page, "頭痛が続くときに飲む薬は");
    await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));
    expect(await page.evaluate(() => document.querySelectorAll('[data-cv-search-list] [role="option"]').length)).toBe(0);
    const guide = await readGuide(page);
    expect(guide.text).toContain("Cursorvers 株式会社のことをお調べいただけます");
    expect(guide.links.some((l) => l.href === "/contact.html")).toBe(true);
    expect(asked).toEqual([]);
  });

  test("個人情報らしき入力は送信のとき案内だけを出す", async ({ page }) => {
    const asked = [];
    await page.route("**/api/ask", (route) => { asked.push(route.request().method()); route.fulfill({ status: 404 }); });
    await openFixture(page);
    await submitQuery(page, "連絡先は foo@example.com です");
    const guide = await readGuide(page);
    expect(guide.hidden).toBe(false);
    expect(guide.text).toContain("お名前や連絡先は入れないでください");
    expect(guide.text).not.toContain("近いページ");
    expect(guide.links.some((l) => l.href === "/contact.html")).toBe(true);
    expect(asked).toEqual([]);
  });

  test("大田原正幸の語で札が出る (題・最初の link・link の数)", async ({ page }) => {
    await openFixture(page);
    for (const q of ["大田原正幸", "大田原", "おおたわら", "Otawara", "Masayuki Otawara", "Founder", "創業者"]) {
      await typeAndWait(page, q);
      const state = await page.evaluate(() => {
        const panel = document.querySelector("[data-cv-search-panel]");
        const region = document.querySelector("[data-cv-search-entity]");
        const links = Array.from(region.querySelectorAll(".cv-search__entity-links a"));
        return {
          hidden: region.hidden,
          first: panel.firstElementChild === region,
          title: region.querySelector(".cv-search__entity-title").textContent,
          firstLink: links.length ? links[0].getAttribute("href") : null,
          linkCount: links.length,
        };
      });
      expect(state.hidden, `問い: ${q}`).toBe(false);
      expect(state.first, `問い: ${q}`).toBe(true);
      expect(state.title, `問い: ${q}`).toBe("大田原正幸");
      expect(state.firstLink, `問い: ${q}`).toBe("/message.html");
      expect(state.linkCount, `問い: ${q}`).toBeGreaterThanOrEqual(3);
    }
  });

  test("search-entities.json の各項目の語で、札の題がその項目の title", async ({ page }) => {
    const entities = require("../scripts/search-entities.json").entities;
    await openFixture(page);
    for (const e of entities) {
      const q = (e.names && e.names[0]) || (e.words && e.words[0]);
      await typeAndWait(page, q);
      await page.waitForFunction(
        (title) => {
          const region = document.querySelector("[data-cv-search-entity]");
          return !region.hidden && region.querySelector(".cv-search__entity-title").textContent === title;
        },
        e.title,
        { timeout: 5000 }
      );
      const title = await page.evaluate(() => {
        const region = document.querySelector("[data-cv-search-entity]");
        return region.hidden ? null : region.querySelector(".cv-search__entity-title").textContent;
      });
      expect(title, `項目: ${e.id}`).toBe(e.title);
    }
  });

  test("「大田原さん」を送信すると札が出て、個人情報の案内は出ない", async ({ page }) => {
    await openFixture(page);
    await submitQuery(page, "大田原さん");
    const state = await page.evaluate(() => {
      const region = document.querySelector("[data-cv-search-entity]");
      const no = document.querySelector("[data-cv-search-no]");
      return {
        entityHidden: region.hidden,
        title: region.querySelector(".cv-search__entity-title").textContent,
        guideText: no.textContent,
      };
    });
    expect(state.entityHidden).toBe(false);
    expect(state.title).toBe("大田原正幸");
    expect(state.guideText).not.toContain("お名前や連絡先は入れないでください");
  });

  test("取りこぼしの 3 問を送信すると一覧が 1 件以上", async ({ page }) => {
    await openFixture(page);
    for (const q of ["今の電子カルテを替えないといけませんか", "学会で話す予定はありますか", "申し込んだ後のキャンセルはできますか"]) {
      await submitQuery(page, q);
      const n = await page.evaluate(() => document.querySelectorAll('[data-cv-search-list] [role="option"]').length);
      expect(n, `問い: ${q}`).toBeGreaterThanOrEqual(1);
    }
  });

  test("「取引銀行はどこですか」を送信すると一覧 0 件で案内が出て、札は hidden", async ({ page }) => {
    await openFixture(page);
    await submitQuery(page, "取引銀行はどこですか");
    const state = await page.evaluate(() => ({
      count: document.querySelectorAll('[data-cv-search-list] [role="option"]').length,
      guideHidden: document.querySelector("[data-cv-search-no]").hidden,
      entityHidden: document.querySelector("[data-cv-search-entity]").hidden,
    }));
    expect(state.count).toBe(0);
    expect(state.guideHidden).toBe(false);
    expect(state.entityHidden).toBe(true);
  });

  test("prefers-reduced-motion では開く動きの class を付けない", async ({ browser }) => {
    const reduce = await browser.newContext({ reducedMotion: "reduce" });
    const noPref = await browser.newContext({ reducedMotion: "no-preference" });
    const read = async (ctx) => {
      const page = await ctx.newPage();
      await openFixture(page);
      await typeAndWait(page, "補助金");
      const cls = await page.evaluate(() => document.querySelector("[data-cv-search-panel]").className);
      await page.close();
      return cls;
    };
    expect(await read(reduce)).not.toContain("is-open");
    expect(await read(noPref)).toContain("is-open");
    await reduce.close();
    await noPref.close();
  });
});
