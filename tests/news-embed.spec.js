const fs = require("fs");
const path = require("path");
const { test, expect } = require("@playwright/test");

const videoTitle =
  "【開業医のAI活用】有料版なら安全？患者情報は入れていい？最低限守る3つのルール（前編）";
const embedSrc = "https://www.youtube-nocookie.com/embed/3ozNHNiTkTw";
const watchHref = "https://youtu.be/3ozNHNiTkTw";
const articlePath = "news/2026-12-04-coremed-youtube.html";
const thumbSrc = "https://i.ytimg.com/vi/3ozNHNiTkTw/hqdefault.jpg";
const videoId = "3ozNHNiTkTw";

const embedPages = ["/index.html", "/news.html", `/${articlePath}`];
const listPages = ["/index.html", "/news.html"];

const htmlStub = "<!doctype html><title>stub</title>";
const gifBase64 =
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

test.describe("News embed", () => {
  test.beforeEach(async ({ context }) => {
    await context.route("https://www.youtube-nocookie.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: htmlStub })
    );
    await context.route("https://i.ytimg.com/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "image/gif",
        body: Buffer.from(gifBase64, "base64"),
      })
    );
    await context.route("https://youtu.be/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: htmlStub })
    );
  });

  for (const pagePath of embedPages) {
    test(`facade on ${pagePath} loads the agreed embed on click`, async ({
      page,
    }) => {
      await page.goto(pagePath, { waitUntil: "domcontentloaded" });

      await expect(page.locator(".news-embed-frame iframe")).toHaveCount(0);

      const facade = page.locator(
        `button.yt-facade[data-yt-id="${videoId}"]`
      );
      await expect(facade).toHaveCount(1);
      await expect(facade).toHaveAttribute("data-yt-title", videoTitle);
      await expect(facade).toHaveAttribute(
        "aria-label",
        `動画を再生：${videoTitle}`
      );
      await expect(facade.locator("img")).toHaveAttribute("src", thumbSrc);

      const insideAnchor = await facade.evaluate((el) => el.closest("a") !== null);
      expect(insideAnchor).toBe(false);

      await facade.click();

      const iframe = page.locator(".news-embed-frame iframe");
      await expect(iframe).toHaveCount(1);
      await expect(iframe).toHaveAttribute("src", `${embedSrc}?autoplay=1`);
      await expect(iframe).toHaveAttribute("title", videoTitle);
      await expect(iframe).toHaveAttribute(
        "referrerpolicy",
        "strict-origin-when-cross-origin"
      );
      await expect(iframe).toHaveAttribute("allowfullscreen", "");
      await expect(iframe).toHaveAttribute(
        "allow",
        "autoplay; encrypted-media; picture-in-picture"
      );

      const src = await iframe.getAttribute("src");
      expect(src).not.toContain("si=");

      const iframeInAnchor = await iframe.evaluate(
        (el) => el.closest("a") !== null
      );
      expect(iframeInAnchor).toBe(false);

      await expect(facade).toHaveCount(0);
    });

    test(`watch link on ${pagePath} opens YouTube safely`, async ({ page }) => {
      await page.goto(pagePath, { waitUntil: "domcontentloaded" });

      const link = page.locator(`a[href="${watchHref}"]`);
      await expect(link).toHaveCount(1);

      await expect(link).toHaveAttribute("target", "_blank");
      const rel = (await link.getAttribute("rel")) || "";
      const relTokens = rel.split(/\s+/);
      expect(relTokens).toContain("noopener");
      expect(relTokens).toContain("noreferrer");
    });
  }

  for (const pagePath of listPages) {
    test(`title links to the article page on ${pagePath}`, async ({ page }) => {
      await page.goto(pagePath, { waitUntil: "domcontentloaded" });

      const articleLink = page.locator(`a[href="${articlePath}"]`);
      expect(await articleLink.count()).toBeGreaterThan(0);
    });
  }

  test("embed frame keeps 16:9 and fits in a 390px viewport", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/${articlePath}`, { waitUntil: "domcontentloaded" });

    const frame = page.locator(".news-embed-frame");
    await expect(frame).toHaveCount(1);
    await frame.scrollIntoViewIfNeeded();

    const box = await frame.boundingBox();
    expect(box).not.toBeNull();
    expect(box.width).toBeLessThanOrEqual(390);
    expect(box.height / box.width).toBeCloseTo(0.5625, 2);
  });

  test("_headers allows only Cloudflare and youtube-nocookie in frame-src", async () => {
    const headersPath = path.join(process.cwd(), "_headers");
    const content = fs.readFileSync(headersPath, "utf8");

    const cspLine = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => /^Content-Security-Policy\s*:/i.test(line));
    expect(cspLine).toBeDefined();

    const directives = cspLine
      .replace(/^Content-Security-Policy\s*:/i, "")
      .split(";")
      .map((directive) => directive.trim())
      .filter((directive) => directive.length > 0);

    const frameSrc = directives.find((directive) => directive.startsWith("frame-src"));
    expect(frameSrc).toBeDefined();

    const sources = frameSrc.split(/\s+/).slice(1);
    expect(sources.sort()).toEqual(
      ["https://challenges.cloudflare.com", "https://www.youtube-nocookie.com"].sort()
    );
  });

  test("_headers allows i.ytimg.com in img-src", async () => {
    const headersPath = path.join(process.cwd(), "_headers");
    const content = fs.readFileSync(headersPath, "utf8");

    const cspLine = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => /^Content-Security-Policy\s*:/i.test(line));
    expect(cspLine).toBeDefined();

    const directives = cspLine
      .replace(/^Content-Security-Policy\s*:/i, "")
      .split(";")
      .map((directive) => directive.trim())
      .filter((directive) => directive.length > 0);

    const imgSrc = directives.find((directive) => directive.startsWith("img-src"));
    expect(imgSrc).toBeDefined();

    const tokens = imgSrc.split(/\s+/).slice(1);
    expect(tokens).toContain("https://i.ytimg.com");
  });

  test("file:// preview opens YouTube in a new tab instead of an erroring embed", async ({
    page,
    context,
  }) => {
    const fileUrl = require("url").pathToFileURL(
      path.join(process.cwd(), articlePath)
    ).href;
    await page.goto(fileUrl, { waitUntil: "load" });

    const facade = page.locator(`button.yt-facade[data-yt-id="${videoId}"]`);
    await expect(facade).toHaveCount(1);
    await facade.scrollIntoViewIfNeeded();

    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      facade.click(),
    ]);
    await popup.waitForLoadState("domcontentloaded").catch(() => {});

    expect(popup.url().startsWith("https://youtu.be/3ozNHNiTkTw")).toBe(true);
    await expect(page.locator(".news-embed-frame iframe")).toHaveCount(0);
    await expect(facade).toHaveCount(1);
  });
});
