const fs = require("fs");
const path = require("path");
const { test, expect } = require("@playwright/test");

const videoTitle =
  "【開業医のAI活用】有料版なら安全？患者情報は入れていい？最低限守る3つのルール｜大田原正幸先生（前編）";
const embedSrc = "https://www.youtube-nocookie.com/embed/3ozNHNiTkTw";
const watchHref = "https://youtu.be/3ozNHNiTkTw";
const articlePath = "news/2026-12-04-coremed-youtube.html";

const embedPages = ["/index.html", "/news.html", `/${articlePath}`];
const listPages = ["/index.html", "/news.html"];

test.describe("News embed", () => {
  for (const pagePath of embedPages) {
    test(`iframe on ${pagePath} is the agreed embed`, async ({ page }) => {
      await page.goto(pagePath, { waitUntil: "domcontentloaded" });

      const iframe = page.locator(`iframe[src="${embedSrc}"]`);
      await expect(iframe).toHaveCount(1);

      await expect(iframe).toHaveAttribute("loading", "lazy");
      await expect(iframe).toHaveAttribute("referrerpolicy", "strict-origin-when-cross-origin");
      await expect(iframe).toHaveAttribute("allowfullscreen", "");
      await expect(iframe).toHaveAttribute("title", videoTitle);
      await expect(iframe).toHaveAttribute("allow", "encrypted-media; picture-in-picture");

      const src = await iframe.getAttribute("src");
      expect(src).not.toContain("si=");
      expect(src).not.toContain("autoplay");

      const insideAnchor = await iframe.evaluate((el) => el.closest("a") !== null);
      expect(insideAnchor).toBe(false);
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

  test("iframe keeps 16:9 and fits in a 390px viewport", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/${articlePath}`, { waitUntil: "domcontentloaded" });

    const iframe = page.locator(`iframe[src="${embedSrc}"]`);
    await expect(iframe).toHaveCount(1);
    await iframe.scrollIntoViewIfNeeded();

    const box = await iframe.boundingBox();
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
});
