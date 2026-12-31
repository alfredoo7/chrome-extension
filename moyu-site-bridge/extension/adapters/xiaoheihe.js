/**
 * Xiaoheihe (小黑盒) site adapter for Moyu Site Bridge.
 *
 * IMPORTANT: `extractXiaoheiheInPage` MUST be a standalone function declaration
 * (NOT an object method shorthand) and completely self-contained (no outer
 * closure references), because Chrome MV3 `chrome.scripting.executeScript`
 * serializes `func.toString()` as `(${func.toString()})(...args)`.
 */

async function extractXiaoheiheInPage(mode) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const LINK_SELECTOR = 'a[href*="/app/bbs/link/"], a[href*="/bbs/link/"]';

  const getPostAnchors = () =>
    Array.from(document.querySelectorAll(LINK_SELECTOR));

  const getCanonicalUrlSet = () => {
    const set = new Set();
    for (const a of getPostAnchors()) {
      try {
        const u = new URL(a.getAttribute("href") || "", location.origin);
        set.add(`${u.origin}${u.pathname}`);
      } catch {
        // ignore invalid href
      }
    }
    return set;
  };

  const findScrollContainers = () => {
    const containers = [];
    const candidates = document.querySelectorAll("main, section, div");
    for (const el of candidates) {
      if (el.scrollHeight <= el.clientHeight + 120) continue;
      if (el.clientHeight < 250) continue;
      const style = window.getComputedStyle(el);
      const overflowY = style.overflowY;
      if (
        overflowY === "auto" ||
        overflowY === "scroll" ||
        overflowY === "overlay"
      ) {
        containers.push(el);
      }
    }
    return containers;
  };

  /**
   * Xiaoheihe's scroll-list listens to `window` scroll (on `document.documentElement`)
   * with a 100ms throttle/debounce and triggers `emit("load")` when:
   *   scrollHeight - (scrollTop + clientHeight) < 900
   * So we must scroll all the way to `scrollHeight` and explicitly dispatch a
   * `scroll` event (critical when the tab is in the background).
   */
  const scrollToBottomAndFire = async (withBounce = false) => {
    const docEl = document.documentElement;
    const maxY = Math.max(
      docEl?.scrollHeight || 0,
      document.body?.scrollHeight || 0
    );

    if (withBounce && maxY > 500) {
      const upY = Math.max(0, maxY - 450);
      window.scrollTo({ top: upY, behavior: "instant" });
      if (docEl) docEl.scrollTop = upY;
      window.dispatchEvent(new Event("scroll"));
      await sleep(160);
    }

    const latestMaxY = Math.max(
      docEl?.scrollHeight || 0,
      document.body?.scrollHeight || 0
    );
    window.scrollTo({ top: latestMaxY, behavior: "instant" });
    if (docEl) docEl.scrollTop = latestMaxY;
    window.dispatchEvent(new Event("scroll"));
    document.dispatchEvent(new Event("scroll"));

    for (const el of findScrollContainers()) {
      el.scrollTop = el.scrollHeight;
      el.dispatchEvent(new Event("scroll"));
    }

    const anchors = getPostAnchors();
    const last = anchors[anchors.length - 1];
    if (last && typeof last.scrollIntoView === "function") {
      last.scrollIntoView({ block: "end", behavior: "instant" });
      // Re-clamp to very bottom after scrollIntoView in case footer/padding sits below
      const afterMaxY = Math.max(
        docEl?.scrollHeight || 0,
        document.body?.scrollHeight || 0
      );
      window.scrollTo({ top: afterMaxY, behavior: "instant" });
      if (docEl) docEl.scrollTop = afterMaxY;
      window.dispatchEvent(new Event("scroll"));
    }
  };

  const hasNeedLoginBanner = () =>
    Boolean(document.querySelector(".scroll-list__to-login"));

  const hasNoMoreBanner = () =>
    Boolean(document.querySelector(".scroll-list__no-more-desc"));

  let addedCount = 0;

  if (mode === "refresh") {
    // Wait up to 6s for SPA hydration & initial feed render
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline && getPostAnchors().length === 0) {
      await sleep(250);
    }
    if (getPostAnchors().length > 0) {
      await sleep(300);
    }
  } else if (mode === "load-more") {
    // If tab was freshly created on cold load-more, wait for initial posts first
    if (getPostAnchors().length === 0) {
      const initDeadline = Date.now() + 5000;
      while (Date.now() < initDeadline && getPostAnchors().length === 0) {
        await sleep(250);
      }
    }

    const beforeUrls = getCanonicalUrlSet();
    await scrollToBottomAndFire(false);

    const deadline = Date.now() + 6000;
    let bounced = false;
    while (Date.now() < deadline) {
      await sleep(300);

      if (hasNeedLoginBanner() || hasNoMoreBanner()) {
        break;
      }

      const currentUrls = getCanonicalUrlSet();
      let newlyFound = 0;
      for (const u of currentUrls) {
        if (!beforeUrls.has(u)) newlyFound += 1;
      }

      if (newlyFound > 0) {
        addedCount = newlyFound;
        // Let remaining items in the same page batch finish rendering
        await sleep(300);
        break;
      }

      if (!bounced && Date.now() > deadline - 3800) {
        bounced = true;
        await scrollToBottomAndFire(true);
      }
    }
  }

  const NOISE_EXACT = new Set([
    "关注",
    "已关注",
    "分享",
    "收藏",
    "举报",
    "置顶",
    "精选",
    "推荐",
    "热门",
    "更多",
    "展开",
    "收起",
  ]);

  const STAT_RE =
    /^(?:\d+(?:\.\d+)?[万wWkK+]?|\d+\s*(?:赞|评|回复|浏览|阅读|分享)|(?:赞|评|回复)\s*\d+(?:\.\d+)?[万wWkK+]?)$/;

  const TIME_RE =
    /^(?:刚刚|\d+\s*(?:秒|分钟|小时|天|周|月|年)前|\d{1,2}-\d{1,2}(?:\s+\d{1,2}:\d{2})?|\d{4}-\d{1,2}-\d{1,2})$/;

  const normalizeLines = (raw) =>
    String(raw || "")
      .split(/\n+/)
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter((s) => s.length > 0 && !NOISE_EXACT.has(s));

  const pickFirstText = (root, selectors) => {
    for (const sel of selectors) {
      const el = root.querySelector(sel);
      const text = el?.textContent?.replace(/\s+/g, " ").trim();
      if (text && !NOISE_EXACT.has(text)) return text;
    }
    return "";
  };

  const byUrl = new Map();
  const posts = [];

  for (const anchor of getPostAnchors()) {
    let parsedUrl;
    try {
      parsedUrl = new URL(anchor.getAttribute("href") || "", location.origin);
    } catch {
      continue;
    }
    const canonicalUrl = `${parsedUrl.origin}${parsedUrl.pathname}`;
    if (byUrl.has(canonicalUrl)) continue;

    const idMatch = parsedUrl.pathname.match(/\/link\/([^/?#]+)/);
    const id = idMatch ? idMatch[1] : canonicalUrl;

    const card =
      anchor.closest(
        'article, li, [class*="feed-item"], [class*="post-item"], [class*="link-item"], [class*="bbs-item"], [class*="card"], [class*="item"]'
      ) || anchor;

    // Avoid climbing to a huge wrapper containing multiple posts
    const scope =
      card.querySelectorAll(LINK_SELECTOR).length <= 2 ? card : anchor;

    let title = pickFirstText(scope, [
      "h1",
      "h2",
      "h3",
      "h4",
      '[class*="title"]',
      '[class*="Title"]',
    ]);

    const anchorLines = normalizeLines(anchor.innerText || anchor.textContent);
    const scopeLines = normalizeLines(scope.innerText || scope.textContent);

    if (!title) {
      const candidates = (
        anchorLines.length > 0 ? anchorLines : scopeLines
      ).filter(
        (line) => !STAT_RE.test(line) && !TIME_RE.test(line) && line.length >= 2
      );
      candidates.sort((a, b) => b.length - a.length);
      title = candidates[0] || "";
    }

    if (!title || title.length < 2) continue;

    let topic = pickFirstText(scope, [
      '[class*="topic"]',
      '[class*="Topic"]',
      '[class*="community"]',
      '[class*="circle"]',
      '[class*="game-name"]',
      '[class*="tag"]',
    ]);
    if (topic === title || STAT_RE.test(topic) || TIME_RE.test(topic)) {
      topic = "";
    }

    let author = pickFirstText(scope, [
      ".bbs-new-style-bottom__user-name",
      '[class*="user-name"]',
      '[class*="author"]',
      '[class*="Author"]',
      '[class*="nickname"]',
      '[class*="nick"]',
      '[class*="username"]',
    ]);
    if (
      author === title ||
      author === topic ||
      STAT_RE.test(author) ||
      TIME_RE.test(author)
    ) {
      author = "";
    }

    const statParts = [];
    for (const line of scopeLines) {
      if (line === title || line === topic || line === author) continue;
      if (STAT_RE.test(line) && statParts.length < 3) {
        statParts.push(line);
      }
    }

    if (!topic || !author) {
      const extras = scopeLines.filter(
        (line) =>
          line !== title &&
          line !== topic &&
          line !== author &&
          !STAT_RE.test(line) &&
          !TIME_RE.test(line) &&
          line.length <= 24
      );
      if (!topic && extras[0]) topic = extras[0];
      if (!author && extras[1]) author = extras[1];
    }

    const post = {
      id,
      title: title.slice(0, 180),
      url: canonicalUrl,
      topic: topic.slice(0, 32),
      author: author.slice(0, 32),
      stats: statParts.join(" · "),
    };

    byUrl.set(canonicalUrl, post);
    posts.push(post);
  }

  return {
    posts,
    pageUrl: location.href,
    addedCount: mode === "load-more" ? addedCount : posts.length,
    needLogin: hasNeedLoginBanner(),
    noMore: hasNoMoreBanner(),
  };
}

export const xiaoheiheAdapter = {
  id: "xiaoheihe",
  name: "小黑盒",
  origin: "https://www.xiaoheihe.cn",
  homeUrl: "https://www.xiaoheihe.cn/app/bbs/home",
  urlPattern: "https://www.xiaoheihe.cn/*",
  isHomeUrl(url) {
    return typeof url === "string" && url.includes("xiaoheihe.cn/app/bbs/home");
  },
  extractInPage: extractXiaoheiheInPage,
};
