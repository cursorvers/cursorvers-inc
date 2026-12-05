/**
 * トップ (/) の smoke の確かめ。本番 (BASE_URL あり) でも手元 (127.0.0.1) でも走る。
 * 読むだけ。/api/** は 404 で止めて本番の API に何も送らず、GET 以外の要求が起きたら数える。外のサイトへの要求も出さない。
 * 版に依る細部 (data-dwell や loop など) は確かめない。
 * 検索の確かめは 4 本: 窓・例・動画の要素がある / 索引が読まれて例で一覧が出る / 既知の語「医療AI」で結果が出て link 先へ移れる / 当たらない語で案内とお問い合わせの link が出る。
 * locator を使わない (page.evaluate / page.waitForFunction / page.route だけ)。hero-search.spec.js に合わせる。
 */
const { test, expect } = require("@playwright/test");

/** playwright.config.js と同じ既定値 (PLAYWRIGHT_PORT の既定は 4173)。 */
function siteOrigin() {
  return new URL(process.env.BASE_URL || "http://127.0.0.1:" + (process.env.PLAYWRIGHT_PORT || 4173)).origin;
}

/**
 * pathname を頁の単位に揃える。本番は .html の頁を拡張子なしへ 308 で付け替える (/contact.html → /contact) ので、
 * 索引の link (.html 付き) と移った先 (/x) を比べる前に両方へかける。末尾の .html と、/index ・ /index.html (どちらも / と同じ頁) を除く。
 */
function pagePath(pathname) {
  let p = pathname;
  if (p !== "/") {
    p = p.replace(/\/index\.html$/, "/").replace(/\.html$/, "").replace(/\/index$/, "/");
  }
  return p;
}

/** 外へ出さず、/api/** は 404 で止める。GET 以外の要求を posts に積んで返す。 */
async function guard(page) {
  const origin = siteOrigin();
  const posts = [];
  await page.route("**/*", (route) => {
    const u = route.request().url();
    if (u.startsWith("data:") || u.startsWith("blob:")) {
      route.continue();
      return;
    }
    try {
      if (new URL(u).origin === origin) {
        route.continue();
      } else {
        route.abort();
      }
    } catch (e) {
      route.abort();
    }
  });
  await page.route("**/api/**", (route) => {
    if (route.request().method() !== "GET") posts.push(route.request().url());
    route.fulfill({ status: 404 });
  });
  return posts;
}

test.describe("トップの smoke (本番でも手元でも走る)", () => {
  test.use({ serviceWorkers: "block" });

  test("頁が開き、検索の窓と 3 つの例と 4 本の動画の要素がある", async ({ page }) => {
    await guard(page);
    const res = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(res.status()).toBe(200);
    const state = await page.evaluate(() => {
      const scope = document.querySelector("#main [data-cv-search]");
      const firstVideo = document.querySelector("#main .lp-hero__backdrop video.lp-hero__clip");
      return {
        scopeCount: document.querySelectorAll("#main [data-cv-search]").length,
        hasInput: !!(scope && scope.querySelector("[data-cv-search-input]")),
        hasSubmit: !!(scope && scope.querySelector('[type="submit"]')),
        chipCount: document.querySelectorAll("#main .lp-chip[data-cv-search-query]").length,
        videoCount: document.querySelectorAll("#main .lp-hero__backdrop video.lp-hero__clip").length,
        // 1 本目は <source> でなく src 属性で動画を持つ
        firstVideoSrc: firstVideo ? firstVideo.getAttribute("src") : null,
      };
    });
    expect(state.scopeCount).toBe(1);
    expect(state.hasInput).toBe(true);
    expect(state.hasSubmit).toBe(true);
    expect(state.chipCount).toBe(3);
    expect(state.videoCount).toBe(4);
    expect(state.firstVideoSrc).toMatch(/\.mp4$/);
  });

  test("窓に focus すると索引が読まれ、1 つ目の例を押すと一覧が 1 件以上。API への書き込みは 0", async ({ page }) => {
    const posts = await guard(page);
    await page.goto("/", { waitUntil: "load" });
    // hero-search.spec.js の openTop と同じ順: 検索の script が入ってから focus する
    await page.waitForFunction(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      return typeof window.CursorversSiteSearch !== "undefined" && input !== null;
    }, { timeout: 15000 });
    await page.evaluate(() => {
      document.querySelector("#main [data-cv-search-input]").focus();
    });
    await page.waitForFunction(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      return input && input.getAttribute("data-cv-search-ready") === "true";
    }, { timeout: 15000 });
    await page.evaluate(() => {
      document.querySelector("#main .lp-chip[data-cv-search-query]").click();
    });
    await page.waitForFunction(() => {
      const panel = document.querySelector("#main [data-cv-search-panel]");
      return panel && !panel.hidden && document.querySelectorAll('#main [data-cv-search-list] [role="option"]').length >= 1;
    }, { timeout: 15000 });
    expect(posts).toEqual([]);
  });

  test("既知の語「医療AI」で結果が出て、1 件目の link 先へ移れる", async ({ page }) => {
    const posts = await guard(page);
    await page.goto("/", { waitUntil: "load" });
    await page.waitForFunction(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      return typeof window.CursorversSiteSearch !== "undefined" && input !== null;
    }, { timeout: 15000 });
    await page.evaluate(() => {
      document.querySelector("#main [data-cv-search-input]").focus();
    });
    await page.waitForFunction(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      return input && input.getAttribute("data-cv-search-ready") === "true";
    }, { timeout: 15000 });
    await page.keyboard.type("医療AI");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => {
      const panel = document.querySelector("#main [data-cv-search-panel]");
      return panel && !panel.hidden && document.querySelectorAll('#main [data-cv-search-list] [role="option"]').length >= 1;
    }, { timeout: 15000 });
    const first = await page.evaluate(() => {
      const a = document.querySelector('#main [data-cv-search-list] [role="option"] a');
      return { href: a.getAttribute("href"), sameOrigin: a.protocol === location.protocol && a.host === location.host };
    });
    expect(first.sameOrigin, `href: ${first.href}`).toBe(true);
    expect(first.href).toMatch(/^\/[^/]/);
    const target = pagePath(new URL(first.href, siteOrigin()).pathname);
    const [landed] = await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded" }),
      page.evaluate(() => {
        document.querySelector('#main [data-cv-search-list] [role="option"] a').click();
      }),
    ]);
    // host は完全一致、pathname は .html を外してから完全一致 (前方一致にしない)
    expect(new URL(page.url()).host).toBe(new URL(siteOrigin()).host);
    expect(pagePath(new URL(page.url()).pathname)).toBe(target);
    expect(landed.status()).toBe(200);
    expect(posts).toEqual([]);
  });

  test("当たらない語では一覧が 0 件で、案内とお問い合わせの link が出る", async ({ page }) => {
    const posts = await guard(page);
    await page.goto("/", { waitUntil: "load" });
    await page.waitForFunction(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      return typeof window.CursorversSiteSearch !== "undefined" && input !== null;
    }, { timeout: 15000 });
    await page.evaluate(() => {
      document.querySelector("#main [data-cv-search-input]").focus();
    });
    await page.waitForFunction(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      return input && input.getAttribute("data-cv-search-ready") === "true";
    }, { timeout: 15000 });
    await page.keyboard.type("頭痛が続くときに飲む薬は");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector("#main [data-cv-search-panel]").hidden, { timeout: 15000 });
    await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    const state = await page.evaluate(() => {
      const box = document.querySelector("#main [data-cv-search-no]");
      return {
        count: document.querySelectorAll('#main [data-cv-search-list] [role="option"]').length,
        hidden: box.hidden,
        text: box.textContent,
        hrefs: Array.from(box.querySelectorAll("a")).map((a) => a.getAttribute("href")),
        aiHidden: document.querySelector("#main [data-cv-ai-answer]").hidden,
      };
    });
    expect(state.count).toBe(0);
    expect(state.hidden).toBe(false);
    expect(state.text).toContain("この窓では Cursorvers 株式会社のことをお調べいただけます");
    expect(state.hrefs).toContain("/contact.html");
    expect(state.aiHidden).toBe(true);
    expect(posts).toEqual([]);
  });
});
