// このファイルはネットワーク接続と Google Chrome が必要です。
// YT_PLAYBACK=1 が設定されている場合のみ実行され、それ以外 (CI 含む) ではスキップされます。
const { test, expect } = require("@playwright/test");

const videoId = "3ozNHNiTkTw";
const articlePath = "news/2026-12-04-coremed-youtube.html";

// Google Chrome を明示的に使う。headless でも実際のプレーヤーに近い挙動を確認するため。
test.use({ channel: process.env.YT_PLAYBACK ? "chrome" : undefined });

test.describe("News embed playback (network, opt-in)", () => {
  test.skip(
    !process.env.YT_PLAYBACK,
    "set YT_PLAYBACK=1 to run; needs network and Google Chrome"
  );
  test.setTimeout(60000);

  test("direct iframe on the article page plays after a click", async ({ page }) => {
    await page.goto(`/${articlePath}`, { waitUntil: "load" });

    const iframeLocator = page.locator(".news-embed-frame iframe");
    await expect(iframeLocator).toHaveCount(1);
    await iframeLocator.scrollIntoViewIfNeeded();

    await expect
      .poll(
        () =>
          page
            .frames()
            .some((f) => f.url().includes(`youtube-nocookie.com/embed/${videoId}`)),
        { timeout: 15000 }
      )
      .toBeTruthy();

    const frame = page
      .frames()
      .find((f) => f.url().includes(`youtube-nocookie.com/embed/${videoId}`));
    expect(frame).toBeTruthy();

    await frame.waitForSelector("video", { timeout: 20000 });

    const readTime = () =>
      frame.evaluate(() => document.querySelector("video")?.currentTime || 0);

    // 最初は停止しているはず。再生ボタン（なければ動画本体）を押して開始する。
    const clickPlay = async () => {
      const playButton = frame.getByRole("button", {
        name: /play video|動画を再生/i,
      }).first();
      if ((await playButton.count()) > 0) {
        await playButton.click({ force: true }).catch(() => {});
      } else {
        await iframeLocator.click({ force: true }).catch(() => {});
      }
    };

    let started = false;
    for (let attempt = 0; attempt < 3 && !started; attempt += 1) {
      await clickPlay();
      try {
        await expect.poll(readTime, { timeout: 6000 }).toBeGreaterThan(0.3);
        started = true;
      } catch {
        // もう一度押す（人手でも同じ操作になりうる）。
      }
    }
    expect(started).toBe(true);

    const t1 = await readTime();
    await page.waitForTimeout(3000);
    const t2 = await readTime();
    expect(t2 - t1).toBeGreaterThan(1);

    const errorText = await frame.evaluate(
      () => document.querySelector(".ytp-error")?.innerText
    );
    expect(errorText).toBeFalsy();
  });
});
