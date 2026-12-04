const fs = require("fs");
const path = require("path");
const { test, expect } = require("@playwright/test");

const videoTitle =
  "【開業医のAI活用】有料版なら安全？患者情報は入れていい？最低限守る3つのルール（前編）";
const embedSrc = "https://www.youtube-nocookie.com/embed/3ozNHNiTkTw";
const watchHref = "https://youtu.be/3ozNHNiTkTw";
const articlePath = "news/2026-12-04-coremed-youtube.html";
const listPages = ["/index.html", "/news.html"];

const htmlStub = "<!doctype html><title>stub</title>";

function cspDirectives(content) {
  const cspLine = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => /^Content-Security-Policy\s*:/i.test(line));
  expect(cspLine).toBeDefined();

  return cspLine
    .replace(/^Content-Security-Policy\s*:/i, "")
    .split(";")
    .map((directive) => directive.trim())
    .filter((directive) => directive.length > 0);
}

test.describe("News embed", () => {
  test.beforeEach(async ({ context }) => {
    await context.route("https://www.youtube-nocookie.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: htmlStub })
    );
    await context.route("https://youtu.be/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: htmlStub })
    );
  });

  for (const pagePath of listPages) {
    test(`list card on ${pagePath} links to the article and has no embed`, async ({
      page,
    }) => {
      await page.goto(pagePath, { waitUntil: "domcontentloaded" });

      const articleLink = page.locator(`a[href="${articlePath}"]`);
      expect(await articleLink.count()).toBeGreaterThan(0);

      await expect(page.locator(`iframe[src="${embedSrc}"]`)).toHaveCount(0);
      await expect(page.locator(".news-embed-frame")).toHaveCount(0);
      await expect(page.locator(`a[href="${watchHref}"]`)).toHaveCount(0);
      await expect(page.locator(".yt-facade")).toHaveCount(0);
    });
  }

  test("article page has one direct iframe with the agreed attributes", async ({
    page,
  }) => {
    await page.goto(`/${articlePath}`, { waitUntil: "domcontentloaded" });

    const iframe = page.locator(`iframe[src="${embedSrc}"]`);
    await expect(iframe).toHaveCount(1);
    await expect(iframe).toHaveAttribute("loading", "lazy");
    await expect(iframe).toHaveAttribute("title", videoTitle);
    await expect(iframe).toHaveAttribute(
      "referrerpolicy",
      "strict-origin-when-cross-origin"
    );
    await expect(iframe).toHaveAttribute("allowfullscreen", "");
    await expect(iframe).toHaveAttribute(
      "allow",
      "encrypted-media; picture-in-picture"
    );

    const src = await iframe.getAttribute("src");
    expect(src).not.toContain("si=");
    expect(src).not.toContain("autoplay");

    const insideAnchor = await iframe.evaluate((el) => el.closest("a") !== null);
    expect(insideAnchor).toBe(false);
    await expect(page.locator(".yt-facade")).toHaveCount(0);
  });

  test("watch link on the article page opens YouTube safely", async ({ page }) => {
    await page.goto(`/${articlePath}`, { waitUntil: "domcontentloaded" });

    const link = page.locator(`a[href="${watchHref}"]`);
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute("target", "_blank");
    const rel = (await link.getAttribute("rel")) || "";
    const relTokens = rel.split(/\s+/);
    expect(relTokens).toContain("noopener");
    expect(relTokens).toContain("noreferrer");
  });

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
    const content = fs.readFileSync(path.join(process.cwd(), "_headers"), "utf8");
    const directives = cspDirectives(content);
    const frameSrc = directives.find((directive) => directive.startsWith("frame-src"));
    expect(frameSrc).toBeDefined();

    const sources = frameSrc.split(/\s+/).slice(1);
    expect(sources.sort()).toEqual(
      ["https://challenges.cloudflare.com", "https://www.youtube-nocookie.com"].sort()
    );
  });

  test("_headers does not allow i.ytimg.com in img-src", async () => {
    const content = fs.readFileSync(path.join(process.cwd(), "_headers"), "utf8");
    const directives = cspDirectives(content);
    const imgSrc = directives.find((directive) => directive.startsWith("img-src"));
    expect(imgSrc).toBeDefined();

    const tokens = imgSrc.split(/\s+/).slice(1);
    expect(tokens).not.toContain("https://i.ytimg.com");
  });
});
