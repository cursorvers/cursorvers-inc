/**
 * Hero (白地に黒文字、背景は波の動画) 構造への整流 section
 *
 * locator 回避について:
 *   PWA start_url の pending navigation 中に page.locator の auto-wait が
 *   固まるため、本ファイルでは page.goto / page.waitForFunction /
 *   page.evaluate / expect.poll / page.route / page.emulateMedia のみを使用する。
 *   クリックは page.evaluate(() => el.click()) で行う。
 *
 * 経緯:
 *   2026-10-08 に V5 から白黒の 3D 医療街区ヒーローへ刷新した。
 *   2026-10-11 に背景を 3D から波の動画 (自サイトの hero_v13_*.mp4。2026-10-11 に原本から 1920×1080 / 960×540 で作り直した) に替えた。3D は cursorvers.jp へ移した。
 *   2026-12-05 に背景を 4 本の動画 (hero_v14 と assets/video/hero-clip-*) のローテーションへ替えた (2026-12-05 T44: 動画ごとの尺 data-dwell で順に、頭から) (plan A: full-bleed video behind, centred content, white veil)。
 */
const { test, expect } = require("@playwright/test");

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  serviceWorkers: "block",
});

test.describe("Hero (hero-mono) 構造への整流 section", () => {
  test("keeps the hero copy and wires both CTAs", async ({ page }) => {
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => document.readyState !== "loading");

    const contract = await page.evaluate(async () => {
      const main = document.querySelector("section#main.hero-mono");
      const primary = main ? main.querySelector(".hero-mono__primary") : null;
      const link = main ? main.querySelector(".hero-mono__link") : null;
      const heroVideos = document.querySelectorAll("[data-hero-video]");
      const heroVideo = document.querySelector("#main [data-hero-video]");
      const backdrop = document.querySelector("#main .lp-hero__backdrop");
      const clips = document.querySelectorAll("#main .lp-hero__backdrop .lp-hero__clip");
      // 提供時点の HTML をそのまま検査するため fetch して DOMParser で読む
      const html = await (await fetch("/")).text();
      const served = new DOMParser().parseFromString(html, "text/html");
      const servedClips = served.querySelectorAll(".lp-hero__backdrop .lp-hero__clip");
      return {
        heroExists: Boolean(main),
        h1Text: (document.querySelector("#main h1") || { textContent: "" }).textContent.trim(),
        subText: (document.querySelector("#main .hero-mono__sub") || { textContent: "" }).textContent.trim(),
        primaryHref: primary ? primary.getAttribute("href") : null,
        primaryText: primary ? primary.textContent.trim() : null,
        linkHref: link ? link.getAttribute("href") : null,
        linkText: link ? link.textContent.trim() : null,
        pathsAnchorExists: Boolean(document.querySelector("section#paths")),
        heroFxExists: Boolean(document.querySelector("canvas#heroFx")),
        stageExists: Boolean(document.querySelector("#main .lp-hero__stage")),
        heroVideoCount: heroVideos.length,
        clipCount: clips.length,
        heroVideo: heroVideo
          ? {
              clip: heroVideo.getAttribute("data-clip"),
              src: heroVideo.getAttribute("src"),
              mobile: heroVideo.getAttribute("data-src-mobile"),
              desktop: heroVideo.getAttribute("data-src-desktop"),
              preload: heroVideo.getAttribute("preload"),
              sourceCount: heroVideo.querySelectorAll("source").length,
            }
          : null,
        anySourceCount: document.querySelectorAll("#main video source").length,
        backdropAriaHidden: backdrop ? backdrop.getAttribute("aria-hidden") : null,
        // 提供時点の HTML では clip 1..3 は src を持たない
        servedClipsWithoutSrc: Array.from(servedClips)
          .filter((c) => c.getAttribute("data-clip") !== "0")
          .every((c) => c.getAttribute("src") === null),
      };
    });

    expect(contract).toMatchObject({
      heroExists: true,
      h1Text: "AIに、臨床の魂を",
      subText: "医療機関・社会福祉法人のAI導入を、臨床経験のある医師が設計し、職員に定着するまで伴走します。",
      primaryHref: "contact.html",
      linkHref: "#paths",
      linkText: "サービスを見る",
      pathsAnchorExists: true,
      heroFxExists: false,
      stageExists: false,
    });

    // 動画は 4 本で、hero video は clip 0 の 1 本だけ (AGENTS.md R1・R6、CSP の media-src 'self')
    expect(contract.clipCount).toBe(4);
    expect(contract.heroVideoCount).toBe(1);
    expect(contract.heroVideo).toEqual({
      clip: "0",
      src: "hero_v14_mobile.mp4",
      mobile: "hero_v14_mobile.mp4",
      desktop: "hero_v14_pc.mp4",
      preload: "auto",
      sourceCount: 0,
    });
    expect(contract.anySourceCount).toBe(0);
    expect(contract.backdropAriaHidden).toBe("true");
    expect(contract.servedClipsWithoutSrc).toBe(true);

    expect(contract.primaryText.startsWith("無料壁打ちを予約（30分）")).toBe(true);
  });

  test("header is visible and operable from the start", async ({ page }) => {
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => document.readyState !== "loading");

    const state = await page.evaluate(() => {
      const header = document.querySelector("header.glass-nav");
      const cs = header ? getComputedStyle(header) : null;
      return {
        headerExists: Boolean(header),
        hasRevealClass: header ? header.classList.contains("hero-nav-reveal") : null,
        opacity: cs ? cs.opacity : null,
        visibility: cs ? cs.visibility : null,
        pointerEvents: cs ? cs.pointerEvents : null,
        menuToggleExists: Boolean(document.querySelector("[data-mobile-menu-open]")),
      };
    });

    expect(state.headerExists).toBe(true);
    expect(state.hasRevealClass).toBe(false);
    expect(state.opacity).toBe("1");
    expect(state.visibility).toBe("visible");
    expect(state.pointerEvents).not.toBe("none");
    expect(state.menuToggleExists).toBe(true);
  });

  test("clip 0 plays the mobile source and shows the pause button", async ({ page }) => {
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => {
      const v = document.querySelector("#main [data-hero-video]");
      return v && v.currentSrc && !v.paused;
    }, null, { timeout: 15000 });

    const state = await page.evaluate(() => {
      const v = document.querySelector("#main [data-hero-video]");
      const btn = document.querySelector("#heroPause");
      return {
        currentSrc: v.currentSrc,
        muted: v.muted,
        pauseHidden: btn ? btn.hidden : null,
        pressed: btn ? btn.getAttribute("aria-pressed") : null,
      };
    });
    expect(state.currentSrc.endsWith("/hero_v14_mobile.mp4")).toBe(true);
    expect(state.muted).toBe(true);
    expect(state.pauseHidden).toBe(false);
    expect(state.pressed).toBe("false");
  });

  test("only clip 0 is requested before load", async ({ page }) => {
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => document.readyState === "complete");

    const state = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      const loadStart = nav ? nav.loadEventStart : 0;
      const mp4 = performance
        .getEntriesByType("resource")
        .filter((e) => e.name.indexOf(".mp4") !== -1)
        .map((e) => ({ name: e.name, startTime: e.startTime }));
      const beforeLoad = mp4.filter((e) => e.startTime < loadStart);
      return {
        loadStart,
        beforeLoadNames: beforeLoad.map((e) => e.name),
        beforeLoadAllHero: beforeLoad.every((e) => e.name.indexOf("hero_v14_mobile") !== -1),
      };
    });
    expect(state.beforeLoadAllHero).toBe(true);
  });

  test("clips rotate in order and each starts from its head", async ({ page }) => {
    test.setTimeout(45000);
    await page.goto("/", { waitUntil: "commit" });
    // clip 0 から 1 へ進むのを待つ
    await page.waitForFunction(() => {
      const b = document.querySelector("#main .lp-hero__backdrop");
      return b && b.getAttribute("data-active") === "1";
    }, null, { timeout: 25000 });

    const state = await page.evaluate(() => {
      const active = document.querySelectorAll("#main .lp-hero__clip.is-active");
      return {
        activeCount: active.length,
        activeClip: active.length === 1 ? active[0].getAttribute("data-clip") : null,
        currentTime: active.length === 1 ? active[0].currentTime : null,
      };
    });
    expect(state.activeCount).toBe(1);
    expect(state.activeClip).toBe("1");
    expect(state.currentTime).toBeLessThan(2.5);

    await page.waitForFunction(() => {
      const b = document.querySelector("#main .lp-hero__backdrop");
      return b && b.getAttribute("data-active") === "2";
    }, null, { timeout: 20000 });
    const t2 = await page.evaluate(() => {
      const active = document.querySelectorAll("#main .lp-hero__clip.is-active");
      return active.length === 1 ? active[0].currentTime : null;
    });
    expect(t2).toBeLessThan(2.5);

    // どの動画も loop しない (見えている間に頭へ戻らない)
    const loops = await page.evaluate(() =>
      Array.from(document.querySelectorAll("#main .lp-hero__clip")).map((v) => v.loop)
    );
    for (const l of loops) expect(l).toBe(false);
  });

  test("pause button stops motion (WCAG 2.2.2)", async ({ page }) => {
    test.setTimeout(60000);
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => {
      const v = document.querySelector("#main [data-hero-video]");
      return v && !v.paused && v.currentTime > 0.3;
    }, null, { timeout: 15000 });

    await page.evaluate(() => document.querySelector("#heroPause").click());
    const paused = await page.evaluate(() => {
      const btn = document.querySelector("#heroPause");
      const v = document.querySelector("#main .lp-hero__clip.is-active");
      return {
        pressed: btn.getAttribute("aria-pressed"),
        label: btn.textContent.trim(),
        videoPaused: v ? v.paused : null,
        activeAttr: document.querySelector("#main .lp-hero__backdrop").getAttribute("data-active"),
      };
    });
    expect(paused.pressed).toBe("true");
    expect(paused.label).toBe("Play");
    expect(paused.videoPaused).toBe(true);

    // ローテーションも止まる (最も長い尺 8 秒より長く待っても data-active が変わらない)
    await page.waitForTimeout(9000);
    const activeAfter = await page.evaluate(() => document.querySelector("#main .lp-hero__backdrop").getAttribute("data-active"));
    expect(activeAfter).toBe(paused.activeAttr);

    await page.evaluate(() => document.querySelector("#heroPause").click());
    expect(await page.evaluate(() => document.querySelector("#heroPause").getAttribute("aria-pressed"))).toBe("false");
    await page.waitForFunction((prev) => document.querySelector("#main .lp-hero__backdrop").getAttribute("data-active") !== prev, activeAfter, { timeout: 15000 });
  });

  test("a clip that fails to load is retried, then skipped", async ({ page }) => {
    test.setTimeout(60000);
    let aborts = 0;
    await page.route("**/hero-clip-clouds-*.mp4", (route) => { aborts++; route.abort(); });
    await page.addInitScript(() => {
      window.__heroActiveLog = [];
      document.addEventListener("DOMContentLoaded", () => {
        const b = document.querySelector("#main .lp-hero__backdrop");
        if (!b) return;
        new MutationObserver(() => {
          window.__heroActiveLog.push(b.getAttribute("data-active"));
        }).observe(b, { attributes: true, attributeFilter: ["data-active"] });
      });
    });
    await page.goto("/");
    await page.waitForFunction(() => {
      const b = document.querySelector("#main .lp-hero__backdrop");
      return b && b.getAttribute("data-active") === "2";
    }, null, { timeout: 40000 });
    const log = await page.evaluate(() => window.__heroActiveLog);
    expect(log).not.toContain("1");
    expect(aborts).toBeGreaterThanOrEqual(3); // 初回 + 2 回のやり直し
  });

  test("reduced-motion keeps the video still and offers Play", async ({ page }) => {
    test.setTimeout(30000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => document.readyState !== "loading");
    // 最も長い尺 (8 秒) より長く待って静止を確認
    await page.waitForTimeout(9500);

    const state = await page.evaluate(() => {
      const v = document.querySelector("#main [data-hero-video]");
      const btn = document.querySelector("#heroPause");
      return {
        activeAttr: document.querySelector("#main .lp-hero__backdrop").getAttribute("data-active"),
        paused: v.paused,
        currentTime: v.currentTime,
        pauseHidden: btn.hidden,
        pressed: btn.getAttribute("aria-pressed"),
        label: btn.textContent.trim(),
        clipRequested: performance
          .getEntriesByType("resource")
          .some((e) => e.name.indexOf("hero-clip-") !== -1 && e.name.indexOf(".mp4") !== -1),
      };
    });
    expect(state.activeAttr).toBe("0");
    expect(state.paused).toBe(true);
    // autoplay 属性で動き出す前に script が止めるため、進んでもごくわずか
    expect(state.currentTime).toBeLessThan(0.5);
    expect(state.pauseHidden).toBe(false);
    expect(state.label).toBe("Play");
    expect(state.pressed).toBe("true");
    // reduce では clip 1..3 を読み込まない
    expect(state.clipRequested).toBe(false);
  });

  test("hero stays operable when the video fails to load", async ({ page }) => {
    await page.route("**/*.mp4", (route) => route.abort());
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForTimeout(2000);

    const state = await page.evaluate(() => {
      const h1 = document.querySelector("#main h1");
      const primary = document.querySelector("#main .hero-mono__primary");
      const header = document.querySelector("header.glass-nav");
      const skip = document.querySelector("a.skip-link");
      return {
        h1: h1 ? h1.getBoundingClientRect() : null,
        h1Style: h1 ? getComputedStyle(h1) : null,
        primary: primary ? primary.getBoundingClientRect() : null,
        primaryStyle: primary ? getComputedStyle(primary) : null,
        headerOpacity: header ? getComputedStyle(header).opacity : null,
        skipHref: skip ? skip.getAttribute("href") : null,
      };
    });

    expect(state.h1.width).toBeGreaterThan(0);
    expect(state.h1.height).toBeGreaterThan(0);
    expect(state.h1Style.visibility).toBe("visible");
    expect(state.h1Style.opacity).not.toBe("0");

    expect(state.primary.width).toBeGreaterThan(0);
    expect(state.primary.height).toBeGreaterThan(0);
    expect(state.primaryStyle.visibility).toBe("visible");
    expect(state.primaryStyle.opacity).not.toBe("0");

    expect(state.headerOpacity).toBe("1");
    expect(state.skipHref).toBe("#main");

    await page.evaluate(() => document.querySelector("#main .hero-mono__link").click());
    await page.waitForFunction(() => location.hash === "#paths");
    expect(await page.evaluate(() => location.hash)).toBe("#paths");
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("hero copy and primary CTA remain visible", async ({ page }) => {
      await page.goto("/", { waitUntil: "commit" });
      await page.waitForFunction(() => document.readyState !== "loading");

      const state = await page.evaluate(() => {
        const h1 = document.querySelector("#main h1");
        const primary = document.querySelector("#main .hero-mono__primary");
        const header = document.querySelector("header.glass-nav");
        const backdrop = document.querySelector("#main .lp-hero__backdrop");
        return {
          h1: h1 ? h1.getBoundingClientRect() : null,
          h1Style: h1 ? getComputedStyle(h1) : null,
          primary: primary ? primary.getBoundingClientRect() : null,
          primaryStyle: primary ? getComputedStyle(primary) : null,
          headerOpacity: header ? getComputedStyle(header).opacity : null,
          videoDisplay: getComputedStyle(document.querySelector("#main [data-hero-video]")).display,
          backdropBg: backdrop ? getComputedStyle(backdrop).backgroundImage : null,
        };
      });

      expect(state.h1.width).toBeGreaterThan(0);
      expect(state.h1.height).toBeGreaterThan(0);
      expect(state.h1Style.visibility).toBe("visible");
      expect(state.h1Style.opacity).not.toBe("0");

      expect(state.primary.width).toBeGreaterThan(0);
      expect(state.primary.height).toBeGreaterThan(0);
      expect(state.primaryStyle.visibility).toBe("visible");
      expect(state.primaryStyle.opacity).not.toBe("0");

      expect(state.headerOpacity).toBe("1");

      // 停止手段 (JS のボタン) が無いので、noscript の style で動画を隠し静止画にする (WCAG 2.2.2)
      expect(state.videoDisplay).toBe("none");
      expect(state.backdropBg).toContain("hero-clip-01-wave");
    });
  });

  test("hero spans the full viewport width at 390px", async ({ page }) => {
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => document.readyState !== "loading");

    const state = await page.evaluate(() => {
      const copy = document.querySelector("#main .lp-hero__copy");
      const frame = document.querySelector("#main .lp-hero__frame");
      const backdrop = document.querySelector("#main .lp-hero__backdrop");
      const paths = document.querySelector("section#paths");
      const bd = backdrop.getBoundingClientRect();
      const pt = paths.getBoundingClientRect();
      return {
        copyWidth: copy.getBoundingClientRect().width,
        frameBg: getComputedStyle(frame).backgroundColor,
        backdropLeft: bd.left,
        backdropWidth: bd.width,
        backdropBottom: bd.bottom,
        pathsTop: pt.top,
      };
    });

    expect(Math.abs(state.copyWidth - 350)).toBeLessThanOrEqual(1);
    expect(state.frameBg).toBe("rgba(0, 0, 0, 0)");
    expect(Math.abs(state.backdropLeft)).toBeLessThanOrEqual(1);
    expect(Math.abs(state.backdropWidth - 390)).toBeLessThanOrEqual(1);
    expect(Math.abs(state.backdropBottom - state.pathsTop)).toBeLessThanOrEqual(1);
  });

  test("hero spans the full viewport width at 1440px", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(() => document.readyState !== "loading");

    const state = await page.evaluate(() => {
      const bd = document.querySelector("#main .lp-hero__backdrop").getBoundingClientRect();
      const h1 = document.querySelector("#main h1").getBoundingClientRect();
      const sb = document.querySelector("#main .lp-hero__search").getBoundingClientRect();
      return {
        bdWidth: bd.width,
        bdHeight: bd.height,
        h1Cx: h1.left + h1.width / 2,
        sbCx: sb.left + sb.width / 2,
      };
    });

    expect(Math.abs(state.bdWidth - 1440)).toBeLessThanOrEqual(1);
    expect(state.bdHeight).toBeGreaterThanOrEqual(899);
    expect(Math.abs(state.h1Cx - 720)).toBeLessThanOrEqual(2);
    expect(Math.abs(state.sbCx - 720)).toBeLessThanOrEqual(2);
  });
});
