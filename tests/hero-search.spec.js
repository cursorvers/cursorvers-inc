/**
 * 本物のトップ (/) のヒーローにある検索の窓の試験。
 * locator を使わない方針 (page.evaluate / page.waitForFunction / page.route) は site-search.spec.js に合わせる。
 * 外へ出る通信 (127.0.0.1 と localhost 以外) は abort する。
 * BASE_URL があるとき (deploy の smoke-test) は丸ごと skip する。本番向けは tests/top-smoke.spec.js。
 */
const { test, expect } = require("@playwright/test");

test.describe("トップのヒーローの検索の窓 (hero-search)", () => {
  test.skip(!!process.env.BASE_URL, "手元専用: 127.0.0.1 と localhost 以外の要求を止める作りなので、本番 (BASE_URL あり) では走らせない。本番向けの確かめは tests/top-smoke.spec.js");
  test.use({ serviceWorkers: "block" });

  async function blockExternal(page) {
    await page.route("**/*", (route) => {
      const u = route.request().url();
      if (u.startsWith("http://127.0.0.1:") || u.startsWith("http://localhost") || u.startsWith("data:") || u.startsWith("blob:")) {
        route.continue();
      } else {
        route.abort();
      }
    });
  }

  async function blockApiAsk(page) {
    await page.route("**/api/ask", (route) => {
      route.fulfill({ status: 404 });
    });
  }

  async function openTop(page) {
    await blockExternal(page);
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      return (
        document.readyState !== "loading" &&
        typeof window.CursorversSiteSearch !== "undefined" &&
        input !== null
      );
    });
    await page.evaluate(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      input.focus();
    });
    await page.waitForFunction(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      return input && input.getAttribute("data-cv-search-ready") === "true";
    });
  }

  async function submitQuery(page, text) {
    await page.evaluate((q) => {
      const form = document.querySelector("#main [data-cv-search] form");
      document.querySelector("#main [data-cv-search-input]").value = q;
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    }, text);
    await page.waitForFunction(() => !document.querySelector("#main [data-cv-search-panel]").hidden);
  }

  async function readResults(page) {
    return page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#main [data-cv-search-list] [role="option"]'));
      return items.map((li) => {
        const a = li.querySelector("a");
        return { href: a.getAttribute("href"), title: a.querySelector(".cv-search__title").textContent };
      });
    });
  }

  async function chipTops(page) {
    return page.evaluate(() =>
      Array.from(document.querySelectorAll("#main [data-cv-search-query]")).map((b) => b.getBoundingClientRect().top)
    );
  }

  test("ヒーローに窓があり、見える字に「AI」が無い。例の button が 3 つ", async ({ page }) => {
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
    expect(state.chipCount).toBe(3);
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

  test("1 つ目の例の button を押すと一覧が 1 件以上出る", async ({ page }) => {
    await openTop(page);
    const q = await page.evaluate(() => {
      const btn = document.querySelector("#main .lp-chip[data-cv-search-query]");
      return btn.getAttribute("data-cv-search-query");
    });
    await page.evaluate(() => {
      const btn = document.querySelector("#main .lp-chip[data-cv-search-query]");
      btn.click();
    });
    await page.waitForFunction(() => {
      const panel = document.querySelector("#main [data-cv-search-panel]");
      return panel && !panel.hidden && document.querySelectorAll('#main [data-cv-search-list] [role="option"]').length >= 1;
    }, { timeout: 5000 });
    const results = await readResults(page);
    expect(results.length, `問い: ${q}`).toBeGreaterThanOrEqual(1);
  });

  test("頁を開くと #main .lp-chip は 3 つで、どの data-cv-search-query も examples の q に当たり kind がすべて違う", async ({ page }) => {
    await blockExternal(page);
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => typeof window.CursorversSiteSearch !== "undefined");
    const state = await page.evaluate(() => {
      const chips = Array.from(document.querySelectorAll("#main .lp-chip")).map((b) => b.getAttribute("data-cv-search-query"));
      const examples = window.CursorversSiteSearch.config.examples;
      const kinds = chips.map((q) => {
        const ex = examples.find((e) => e.q === q);
        return ex ? ex.kind : null;
      });
      return { chips, kinds };
    });
    expect(state.chips.length).toBe(3);
    expect(state.kinds.every((k) => k !== null), `examples に無い問い: ${JSON.stringify(state.chips)}`).toBe(true);
    expect(new Set(state.kinds).size, `kind: ${JSON.stringify(state.kinds)}`).toBe(3);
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

  test("最初の HTML に site-search.css の <link> が無く、後で 1 つだけ足される", async ({ page }) => {
    await blockExternal(page);
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => !!document.querySelector("#main [data-cv-search]"));
    const before = await page.evaluate(() => document.querySelectorAll('link[href*="site-search.css"]').length);
    expect(before).toBe(0);
    await page.waitForFunction(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      return input && input.getAttribute("data-cv-search-ready") === "true";
    });
    const after = await page.evaluate(() => document.querySelectorAll('link[href*="site-search.css"]').length);
    expect(after).toBe(1);
  });

  test("頁を開いてから load までに search-index.json への要求が無い", async ({ page }) => {
    const indexRequests = [];
    page.on("request", (req) => {
      if (req.url().includes("search-index.json")) indexRequests.push(req.url());
    });
    await blockExternal(page);
    await page.goto("/", { waitUntil: "load" });
    expect(indexRequests.length).toBe(0);
  });

  test("窓に focus すると索引が読まれて data-cv-search-ready が true になる", async ({ page }) => {
    const indexRequests = [];
    page.on("request", (req) => {
      if (req.url().includes("search-index.json")) indexRequests.push(req.url());
    });
    await blockExternal(page);
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => !!document.querySelector("#main [data-cv-search-input]"));
    await page.evaluate(() => document.querySelector("#main [data-cv-search-input]").focus());
    await page.waitForFunction(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      return input && input.getAttribute("data-cv-search-ready") === "true";
    }, { timeout: 5000 });
    expect(indexRequests.length).toBeGreaterThanOrEqual(1);
    // 1 回だけ読む
    const n = indexRequests.length;
    await page.evaluate(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    expect(indexRequests.length).toBe(n);
  });

  test("1440・1280・1024 では 3 つの例の button の上端がすべて同じ", async ({ page }) => {
    for (const width of [1440, 1280, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await openTop(page);
      // openTop の後 (入力欄に focus 済み) は、札の欄が見えている
      const display = await page.evaluate(() => getComputedStyle(document.querySelector("#main .lp-hero__examples")).display);
      expect(display, `幅 ${width}`).toBe("flex");
      const tops = await chipTops(page);
      expect(tops.length).toBe(3);
      const distinct = Array.from(new Set(tops.map((t) => Math.round(t * 100) / 100)));
      expect(distinct.length, `幅 ${width}: ${JSON.stringify(tops)}`).toBe(1);
    }
  });

  test("768 では例の button の上端の種類が 2 つ以下", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await openTop(page);
    const tops = await chipTops(page);
    expect(tops.length).toBe(3);
    const distinct = Array.from(new Set(tops.map((t) => Math.round(t * 100) / 100)));
    expect(distinct.length, `幅 768: ${JSON.stringify(tops)}`).toBeLessThanOrEqual(2);
  });

  test("頁を開いた直後 (focus の前) は、札の欄が display: none", async ({ page }) => {
    await blockExternal(page);
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => !!document.querySelector("#main .lp-hero__examples"));
    const display = await page.evaluate(() => getComputedStyle(document.querySelector("#main .lp-hero__examples")).display);
    expect(display).toBe("none");
  });

  test("札の欄は Escape で閉じる。窓の外を押しても閉じる", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openTop(page);
    await page.waitForFunction(() => getComputedStyle(document.querySelector("#main .lp-hero__examples")).display === "flex");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => getComputedStyle(document.querySelector("#main .lp-hero__examples")).display === "none");
    // 入力欄の中ほどを押して再度開く
    const inputPos = await page.evaluate(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      input.scrollIntoView({ block: "center" });
      const r = input.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.click(inputPos.x, inputPos.y);
    await page.waitForFunction(() => getComputedStyle(document.querySelector("#main .lp-hero__examples")).display === "flex");
    // 窓の外 (#paths-heading の位置) を押すと閉じる
    const pos = await page.evaluate(() => {
      const heading = document.querySelector("#paths-heading");
      heading.scrollIntoView({ block: "center" });
      const r = heading.getBoundingClientRect();
      return { x: r.left + 8, y: r.top + 8 };
    });
    await page.mouse.click(pos.x, pos.y);
    await page.waitForFunction(() => getComputedStyle(document.querySelector("#main .lp-hero__examples")).display === "none");
  });

  test("流れ B: 「補助金」を打って Enter で送り、↓ → Enter で 1 件目の href へ移る", async ({ page }) => {
    await page.route("**/*", (route) => {
      const u = route.request().url();
      if (u.startsWith("http://127.0.0.1:") || u.startsWith("http://localhost") || u.startsWith("data:") || u.startsWith("blob:")) {
        route.continue();
      } else {
        route.abort();
      }
    });
    await blockApiAsk(page);
    await openTop(page);
    await page.keyboard.type("補助金");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => {
      const panel = document.querySelector("#main [data-cv-search-panel]");
      return panel && !panel.hidden && document.querySelectorAll('#main [data-cv-search-list] [role="option"]').length > 0;
    }, { timeout: 5000 });
    const first = await page.evaluate(() => document.querySelector('#main [data-cv-search-list] [role="option"] a').getAttribute("href"));
    await page.keyboard.press("ArrowDown");
    await Promise.all([
      page.waitForNavigation(),
      page.keyboard.press("Enter"),
    ]);
    expect(page.url()).toContain(first);
  });

  test("流れ C: 送った後に Tab を押すと、2 回目までに結果の 1 件目の link に focus が入る", async ({ page }) => {
    await blockApiAsk(page);
    await openTop(page);
    await page.keyboard.type("補助金");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => {
      const panel = document.querySelector("#main [data-cv-search-panel]");
      return panel && !panel.hidden && document.querySelectorAll('#main [data-cv-search-list] [role="option"]').length > 0;
    }, { timeout: 5000 });
    const focused = [];
    for (let i = 0; i < 2; i += 1) {
      await page.keyboard.press("Tab");
      focused.push(await page.evaluate(() => {
        const el = document.activeElement;
        return { cls: el ? el.className : "", text: el ? el.textContent : "" };
      }));
    }
    expect(focused[0].cls).toContain("cv-search__submit");
    expect(focused[1].cls).toContain("cv-search__link");
  });

  test("結果が出ると [data-cv-search-live] の字に「件」が入る", async ({ page }) => {
    await blockApiAsk(page);
    await openTop(page);
    await submitQuery(page, "補助金");
    await page.waitForFunction(() => {
      const live = document.querySelector("#main [data-cv-search-live]");
      return live && live.textContent.indexOf("件") !== -1;
    }, { timeout: 5000 });
  });

  test("所在地・住所・本社の問いで、1 件目が /tokushoho.html で始まる", async ({ page }) => {
    await blockApiAsk(page);
    for (const q of ["会社の所在地を知りたい", "所在地", "住所", "本社"]) {
      await openTop(page);
      await submitQuery(page, q);
      const results = await readResults(page);
      expect(results.length, `問い: ${q}`).toBeGreaterThan(0);
      expect(results[0].href, `問い: ${q}`).toMatch(/^\/tokushoho\.html/);
    }
  });

  test("送った後の結果の panel は、下の節に隠れない (1440 と 390)", async ({ page }) => {
    await blockApiAsk(page);
    for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(vp);
      await openTop(page);
      await page.evaluate(() => {
        const bar = document.querySelector("#cookie-bar");
        if (bar) bar.remove();
      });
      await submitQuery(page, "補助金");
      await page.waitForFunction(() => {
        const panel = document.querySelector("#main [data-cv-search-panel]");
        return panel && !panel.hidden && document.querySelectorAll("#main .cv-search__link").length > 0;
      }, { timeout: 5000 });
      await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
      const result = await page.evaluate(() => {
        const panel = document.querySelector("#main [data-cv-search-panel]");
        const r = panel.getBoundingClientRect();
        const x = r.left + 40;
        let outside = 0;
        let points = 0;
        for (let y = r.top + 40; y <= r.bottom - 20; y += 40) {
          if (y >= window.innerHeight) continue;
          points += 1;
          const el = document.elementFromPoint(x, y);
          if (!el || !panel.contains(el)) outside += 1;
        }
        return { outside, points };
      });
      expect(result.points).toBeGreaterThanOrEqual(1);
      expect(result.outside).toBe(0);
    }
  });

  test("「AIで英会話を練習するには」は範囲の外で、一覧 0 件と案内が出る", async ({ page }) => {
    await blockApiAsk(page);
    await openTop(page);
    await submitQuery(page, "AIで英会話を練習するには");
    await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));
    expect(await page.evaluate(() => document.querySelectorAll('#main [data-cv-search-list] [role="option"]').length)).toBe(0);
    const guide = await page.evaluate(() => document.querySelector("#main [data-cv-search-no]").textContent);
    expect(guide).toContain("この窓では Cursorvers 株式会社のことをお調べいただけます");
  });

  test("自社の 6 問は、それぞれ一覧が 1 件以上", async ({ page }) => {
    await blockApiAsk(page);
    const qs = [
      "どんなことをしてくれる会社ですか",
      "相談したいのですが、どこに連絡すればいいですか",
      "補助金",
      "医療AIガバナンス研修",
      "社会福祉法人のAI導入",
      "代表者について知りたい",
    ];
    for (const q of qs) {
      await openTop(page);
      await submitQuery(page, q);
      const results = await readResults(page);
      expect(results.length, `問い: ${q}`).toBeGreaterThanOrEqual(1);
    }
  });

  test("入力欄に focus したとき、placeholder の色が透明でない", async ({ page }) => {
    await openTop(page);
    const color = await page.evaluate(() => getComputedStyle(document.querySelector("#main [data-cv-search-input]"), "::placeholder").color);
    expect(color).not.toBe("rgba(0, 0, 0, 0)");
  });

  test("aria-describedby の指す要素がちょうど 1 つで、札の字が入っていない", async ({ page }) => {
    await openTop(page);
    const state = await page.evaluate(() => {
      const input = document.querySelector("#main [data-cv-search-input]");
      const ids = (input.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean);
      const texts = ids.map((id) => {
        const el = document.getElementById(id);
        return el ? el.textContent : null;
      });
      return { ids, texts };
    });
    expect(state.ids.length).toBe(1);
    expect(state.texts[0]).not.toContain("記録の下書き");
  });

  test("幅 1440 と 1024 で、字と窓は真ん中。動画は後ろ一面", async ({ page }) => {
    for (const width of [1440, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await openTop(page);
      const layout = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const cx = (el) => {
          const r = el.getBoundingClientRect();
          return r.left + r.width / 2;
        };
        const search = document.querySelector("#main .lp-hero__search");
        const h1 = document.querySelector("#main h1");
        const backdrop = document.querySelector("#main .lp-hero__backdrop");
        const stage = document.querySelector("#main .lp-hero__stage");
        const bd = backdrop.getBoundingClientRect();
        return {
          vw,
          searchCx: cx(search),
          h1Cx: cx(h1),
          backdropLeft: bd.left,
          backdropWidth: bd.width,
          hasStage: !!stage,
        };
      });
      expect(Math.abs(layout.searchCx - layout.vw / 2)).toBeLessThanOrEqual(2);
      expect(Math.abs(layout.h1Cx - layout.vw / 2)).toBeLessThanOrEqual(2);
      expect(Math.abs(layout.backdropLeft)).toBeLessThanOrEqual(1);
      expect(Math.abs(layout.backdropWidth - layout.vw)).toBeLessThanOrEqual(1);
      expect(layout.hasStage).toBe(false);
    }
  });

  test("幅 390×844 で reduced-motion のとき、送ると panel が画面の中に scroll で入る", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await blockApiAsk(page);
    await openTop(page);
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await submitQuery(page, "補助金");
    await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    const scrollAfter = await page.evaluate(() => window.scrollY);
    expect(scrollAfter).toBeGreaterThan(scrollBefore);
    const top = await page.evaluate(() => document.querySelector("#main [data-cv-search-panel]").getBoundingClientRect().top);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeLessThanOrEqual(120);
  });

  test("索引の json の題に実体参照 (&nbsp;・&amp;) が残っていない", async ({ page }) => {
    await openTop(page);
    const bad = await page.evaluate(async () => {
      const res = await fetch("/assets/search/search-index.json", { credentials: "same-origin" });
      const json = await res.json();
      const entries = Array.isArray(json) ? json : json.entries;
      return entries.filter((e) => /&nbsp;|&amp;/.test(String(e.title || ""))).map((e) => e.title);
    });
    expect(bad).toEqual([]);
  });

  test("頁を開くと例の字は「例: 」で始まり、後ろが examples の q のどれか 1 つと同じ", async ({ page }) => {
    await blockExternal(page);
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => typeof window.CursorversSiteSearch !== "undefined");
    await page.waitForFunction(() => {
      const el = document.querySelector("#main [data-hero-example]");
      return el && el.textContent.startsWith("例: ");
    }, { timeout: 10000 });
    const state = await page.evaluate(() => {
      const text = document.querySelector("#main [data-hero-example]").textContent;
      const qs = window.CursorversSiteSearch.config.examples.map((e) => e.q);
      const rest = text.replace(/^例: /, "");
      return { text, rest, qs };
    });
    expect(state.text).toMatch(/^例: /);
    expect(state.rest, `字: ${state.text}`).not.toContain(",");
    expect(state.qs, `字: ${state.text}`).toContain(state.rest);
  });
});
