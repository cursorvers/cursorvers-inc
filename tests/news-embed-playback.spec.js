// このファイルはネットワーク接続と Google Chrome が必要です。
// YT_PLAYBACK=1 が設定されている場合のみ実行され、それ以外 (CI 含む) ではスキップされます。
const { test, expect } = require("@playwright/test");

const videoId = "3ozNHNiTkTw";
const articlePath = "news/2026-12-04-coremed-youtube.html";
const embedPages = ["/index.html", "/news.html", `/${articlePath}`];

test.use({ channel: process.env.YT_PLAYBACK ? "chrome" : undefined });

test.describe("News embed playback (network, opt-in)", () => {
  test.skip(
    !process.env.YT_PLAYBACK,
    "set YT_PLAYBACK=1 to run; needs network and Google Chrome"
  );
  test.setTimeout(60000);

  for (const pagePath of embedPages) {
    test(`real playback on ${pagePath}`, async ({ page }) => {
      await page.goto(pagePath, { waitUntil: "load" });

      const facade = page.locator(`button.yt-facade[data-yt-id="${videoId}"]`);
      await expect(facade).toHaveCount(1);
      await facade.scrollIntoViewIfNeeded();
      await facade.click();

      await expect
        .poll(
          () =>
            page
              .frames()
              .some(
                (f) =>
                  f
                    .url()
                    .includes(`youtube-nocookie.com/embed/${videoId}`)
              ),
          { timeout: 15000 }
        )
        .toBeTruthy();
      const frame = page
        .frames()
        .find((f) =>
          f
            .url()
            .includes(`youtube-nocookie.com/embed/${videoId}`)
        );

      const readTime = () =>
        frame.evaluate(() => document.querySelector("video")?.currentTime || 0);

      await expect.poll(readTime, { timeout: 20000 }).toBeGreaterThan(0.5);

      const t1 = await readTime();
      await page.waitForTimeout(3000);
      const t2 = await readTime();
      expect(t2 - t1).toBeGreaterThan(1);

      const errorText = await frame.evaluate(
        () => document.querySelector(".ytp-error")?.innerText
      );
      expect(errorText).toBeFalsy();
    });
  }
});
