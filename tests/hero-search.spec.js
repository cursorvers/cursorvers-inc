/**
 * 本物のトップ (/) のヒーローにある検索の窓の試験。
 * locator を使わない方針 (page.evaluate / page.waitForFunction / page.route) は site-search.spec.js に合わせる。
 * 外へ出る通信 (127.0.0.1 と localhost 以外) は abort する。
 */
const { test, expect } = require("@playwright/test");

test.describe("トップのヒーローの検索の窓 (hero-search)", () => {
  test.use({ serviceWorkers: "block" });

  async function openTop(page) {
    await page.route("**/*", (route) => {
      const u = route.request().url();
      if (u.startsWith("http://127.0.0.1:") || u.startsWith("http://localhost") || u.startsWith("data:") || u.startsWith("blob:")) {
        route.continue();
      } else {
        route.abort();
      }
    });
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      return input && input.getAttribute("data-cv-search-ready") === "true";
    });
  }

  async function readResults(page) {
    return page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('[data-cv-search-list] [role="option"]'));
      return items.map((li) => {
        const a = li.querySelector("a");
        return { href: a.getAttribute("href"), title: a.querySelector(".cv-search__title").textContent };
      });
    });
  }

  test("ヒーローに窓があり、見える字に「AI」が無い。例の button が 5 つ", async ({ page }) => {
    await openTop(page);
    const state = await page.evaluate(() => {
      const scope = document.querySelector("#main [data-cv-search]");
      const input = scope.querySelector("[data-cv-search-input]");
      const label = scope.querySelector("label");
      const submit = scope.querySelector('[type="submit"]');
      const chips = scope.querySelectorAll("[data-cv-search-query]");
      return {
        exists: !!scope,
        placeholder: input.getAttribute("placeholder") || "",
        labelText: label ? label.textContent : "",
        submitText: submit ? submit.textContent : "",
        chipCount: chips.length,
        scopeText: scope.innerText,
      };
    });
    expect(state.exists).toBe(true);
    expect(state.placeholder).not.toMatch(/AI/);
    expect(state.labelText).not.toMatch(/AI/);
    expect(state.submitText).not.toMatch(/AI/);
    expect(state.chipCount).toBe(5);
    // 例の button と索引の題は別なので、窓の静かな部分 (label・placeholder・button) だけ確かめる
  });

  test("1440×900 で送信 button と主ボタンの下端が 900px より上", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openTop(page);
    const bottoms = await page.evaluate(() => {
      const submit = document.querySelector("#main [data-cv-search] [type='submit']");
      const primary = document.querySelector(".hero-mono__primary");
      return { submit: submit.getBoundingClientRect().bottom, primary: primary.getBoundingClientRect().bottom };
    });
    expect(bottoms.submit).toBeLessThan(900);
    expect(bottoms.primary).toBeLessThan(900);
  });

  test("例の button「補助金」を押すと /subsidy.html を含む結果が出る", async ({ page }) => {
    await openTop(page);
    await page.evaluate(() => {
      const btn = document.querySelector('#main [data-cv-search-query][data-cv-search-query="補助金"]');
      btn.click();
    });
    await page.waitForFunction(() => {
      const panel = document.querySelector("#main [data-cv-search-panel]");
      return panel && !panel.hidden && document.querySelectorAll('#main [data-cv-search-list] [role="option"]').length > 0;
    }, { timeout: 5000 });
    const results = await readResults(page);
    const top = results.slice(0, 3).map((r) => r.href);
    expect(top.some((href) => /\/subsidy\.html/.test(href)), `上位 3 件: ${JSON.stringify(top)}`).toBe(true);
  });

  test("関係しない問いを送信すると一覧は 0 件で案内とお問い合わせの link が出る", async ({ page }) => {
    const posts = [];
    await page.route("**/api/ask", (route) => {
      if (route.request().method() === "POST") posts.push(route.request().postData());
      route.fulfill({ status: 404 });
    });
    await openTop(page);
    await page.evaluate(() => {
      const form = document.querySelector("#main [data-cv-search] form");
      document.querySelector("#main [data-cv-search-input]").value = "頭痛が続くときに飲む薬は";
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => !document.querySelector("#main [data-cv-search-panel]").hidden);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));
    expect(await page.evaluate(() => document.querySelectorAll('#main [data-cv-search-list] [role="option"]').length)).toBe(0);
    const guide = await page.evaluate(() => {
      const box = document.querySelector("#main [data-cv-search-no]");
      return { text: box.textContent, hrefs: Array.from(box.querySelectorAll("a")).map((a) => a.getAttribute("href")) };
    });
    expect(guide.text).toContain("この窓では Cursorvers 株式会社のことをお調べいただけます");
    expect(guide.hrefs).toContain("/contact.html");
    expect(posts).toEqual([]);
  });

  test("/api/ask への POST は 1 回も起きない", async ({ page }) => {
    const posts = [];
    await page.route("**/api/ask", (route) => {
      if (route.request().method() === "POST") posts.push(route.request().postData());
      route.fulfill({ status: 404 });
    });
    await openTop(page);
    await page.evaluate(() => {
      const form = document.querySelector("#main [data-cv-search] form");
      document.querySelector("#main [data-cv-search-input]").value = "補助金";
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => !document.querySelector("#main [data-cv-search-panel]").hidden);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    expect(posts).toEqual([]);
    expect(await page.evaluate(() => document.querySelector("#main [data-cv-ai-answer]").hidden)).toBe(true);
  });

  test("#paths の節が今のまま", async ({ page }) => {
    await openTop(page);
    const heading = await page.evaluate(() => {
      const h = document.querySelector("#paths-heading");
      return h ? h.textContent : null;
    });
    expect(heading).toContain("何を頼めますか");
  });
});

