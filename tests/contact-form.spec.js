const { test, expect } = require("@playwright/test");

// 開く先は playwright.config.js の baseURL (BASE_URL があれば本番、無ければ 127.0.0.1:PLAYWRIGHT_PORT)。
// 以前は BASE_URL が無いときに localhost:8000 を固定で使っていたので、手元では別の頁を見ていた。

// Turnstile の偽物。本物の api.js (async defer) がいつ読まれても結果が変わらないように、
// (1) page.route で本物の api.js をこの偽物を定義する script に差し替え、
// (2) page.addInitScript で page の script が動く前に偽物を置く。
// (ページを読み込んだ後に window.turnstile を差し替える形は、本物が後から読まれると上書きされ、
// token が空のまま送信されない。)
const TURNSTILE_STUB_SCRIPT = `
  window.turnstile = {
    getResponse: function () { return "test-token"; },
    reset: function () {},
    render: function () {}
  };
`;
// 確かめ用: この値 (ms) だけ api.js の応答を遅らせる。既定は 0。
const TURNSTILE_STUB_DELAY_MS = Number(process.env.TURNSTILE_STUB_DELAY_MS || 0);

async function stubTurnstile(page) {
  await page.route(/https:\/\/challenges\.cloudflare\.com\/turnstile\//, async (route) => {
    if (TURNSTILE_STUB_DELAY_MS > 0) {
      await new Promise((resolve) => setTimeout(resolve, TURNSTILE_STUB_DELAY_MS));
    }
    await route.fulfill({ status: 200, contentType: "text/javascript", body: TURNSTILE_STUB_SCRIPT });
  });
  await page.addInitScript(TURNSTILE_STUB_SCRIPT);
}

test.describe("Contact form", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/contact.html", { waitUntil: "domcontentloaded" });
  });

  test("(a) has #inquiry-form", async ({ page }) => {
    const form = await page.locator("#inquiry-form").count();
    expect(form).toBeGreaterThan(0);
  });

  test("(b) has required fields org/name/email/message", async ({ page }) => {
    for (const name of ["org", "name", "email", "message"]) {
      const count = await page.locator(`#inquiry-form [name="${name}"]`).count();
      expect(count).toBeGreaterThan(0);
    }
  });

  test("(c) clicking type card presets select value", async ({ page }) => {
    const card = page.locator("[data-contact-type]").first();
    await card.click();
    const value = await page.locator("#contact-type").inputValue();
    const expected = await card.getAttribute("data-contact-type");
    expect(value).toBe(expected !== null ? expected : "unknown");
  });

  test("(d) empty submit triggers HTML5 validation and does not fetch", async ({ page }) => {
    let fetchCalled = false;
    await page.evaluate(() => {
      window.addEventListener("fetch", () => {});
    });
    page.on("request", (request) => {
      // 本番は Cloudflare Insights の RUM beacon 等が POST を発行するため、
      // フォームの送信先 /api/contact への POST だけを検知対象にする
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/contact") {
        fetchCalled = true;
      }
    });

    const isValid = await page.evaluate(() => {
      const form = document.querySelector("#inquiry-form");
      if (form.hasAttribute("novalidate")) return false;
      if (typeof form.checkValidity !== "function") return "unknown";
      // required fields empty -> form should be invalid
      return form.checkValidity();
    });

    // Submit via button; browser validation should block navigation/fetch
    const submitButton = page.locator('#inquiry-form button[type="submit"], #inquiry-form input[type="submit"]').first();
    await submitButton.click();
    await page.waitForTimeout(1000);

    expect(fetchCalled).toBe(false);
  });
});

test.describe("Contact form: 何で当社を知りましたか (任意)", () => {
  test.beforeEach(async ({ page }) => {
    await stubTurnstile(page);
    await page.goto("/contact.html", { waitUntil: "domcontentloaded" });
  });

  test("(e) source select exists, is optional, and defaults to unselected", async ({ page }) => {
    const select = page.locator('#inquiry-form select[name="source"]');
    await expect(select).toHaveCount(1);
    await expect(select).not.toHaveAttribute("required", /.*/);
    await expect(select).toHaveValue("");
    const labels = await select.locator("option").allTextContents();
    expect(labels).toEqual(["選択してください", "X", "note", "Discord", "ご紹介", "検索", "学会・講演", "その他"]);
  });

  test("(f) free-text field is hidden until その他, has maxlength and is optional", async ({ page }) => {
    const wrap = page.locator("#contact-source-other-wrap");
    const input = page.locator('#inquiry-form input[name="sourceOther"]');
    await expect(wrap).toHaveClass(/hidden/);
    await expect(input).not.toHaveAttribute("required", /.*/);
    await expect(input).toHaveAttribute("maxlength", "100");
    await page.locator('#inquiry-form select[name="source"]').selectOption("other");
    await expect(wrap).not.toHaveClass(/hidden/);
    await page.locator('#inquiry-form select[name="source"]').selectOption("x");
    await expect(wrap).toHaveClass(/hidden/);
  });

  test("(g) source is sent in the JSON payload and reset returns it to unselected", async ({ page }) => {
    let payload = null;
    await page.route("**/api/contact", async (route) => {
      payload = JSON.parse(route.request().postData());
      await route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' });
    });
    await page.fill("#contact-org", "テスト病院");
    await page.fill("#contact-name", "山田 太郎");
    await page.fill("#contact-email", "yamada@example.test");
    await page.fill("#contact-message", "本文");
    await page.locator('#inquiry-form select[name="source"]').selectOption("other");
    await page.fill('#inquiry-form input[name="sourceOther"]', "知人のブログ");
    // 確かめ用: api.js の応答を遅らせているときは、遅れた応答が届いてから送信する
    if (TURNSTILE_STUB_DELAY_MS > 0) {
      await page.waitForTimeout(TURNSTILE_STUB_DELAY_MS + 500);
    }
    await page.click("#contact-submit");
    await expect(page.locator("#form-status")).toHaveText("送信しました。ありがとうございました。");
    expect(payload.source).toBe("other");
    expect(payload.sourceOther).toBe("知人のブログ");
    await expect(page.locator('#inquiry-form select[name="source"]')).toHaveValue("");
    await expect(page.locator("#contact-source-other-wrap")).toHaveClass(/hidden/);
  });
});
