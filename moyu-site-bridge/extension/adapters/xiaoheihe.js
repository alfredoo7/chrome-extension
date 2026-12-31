/**
 * Xiaoheihe (小黑盒) site adapter for Moyu Site Bridge.
 *
 * Notice: `extractInPage` is serialized and executed inside the target page via
 * `chrome.scripting.executeScript`, so it MUST remain completely self-contained
 * with no closure references to outer scope.
 */

export const xiaoheiheAdapter = {
  id: "xiaoheihe",
  name: "小黑盒",
  homeUrl: "https://www.xiaoheihe.cn/app/bbs/home",
  urlPattern: "https://www.xiaoheihe.cn/*",
  isHomeUrl(url) {
    return typeof url === "string" && url.includes("xiaoheihe.cn/app/bbs/home");
  },
  async extractInPage(mode) {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const LINK_SELECTOR = 'a[href*="/app/bbs/link/"], a[href*="/bbs/link/"]';

    const getPostAnchors = () =>
      Array.from(document.querySelectorAll(LINK_SELECTOR));

    const findScrollContainers = () => {
      const containers = [];
      const candidates = document.querySelectorAll("main, section, div");
      for (const el of candidates) {
        if (el.scrollHeight <= el.clientHeight + 200) continue;
        if (el.clientHeight < 300) continue;
        const style = window.getComputedStyle(el);
        const overflowY = style.overflowY;
        if (overflowY === "auto" || overflowY === "scroll") {
          containers.push(el);
        }
      }
      return containers;
    };

    const nudgeScrollDown = () => {
      const step = Math.max(window.innerHeight * 1.35, 1000);
      window.scrollBy({ top: step, behavior: "instant" });
      for (const el of findScrollContainers()) {
        el.scrollTop = Math.min(el.scrollTop + step, el.scrollHeight);
      }
      const anchors = getPostAnchors();
      const last = anchors[anchors.length - 1];
      if (last && typeof last.scrollIntoView === "function") {
        last.scrollIntoView({ block: "end", behavior: "instant" });
      }
    };

    if (mode === "refresh") {
      // Wait up to 5s for SPA hydration & initial feed render
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && getPostAnchors().length === 0) {
        await sleep(250);
      }
      // Small settle wait for remaining items in first screen
      if (getPostAnchors().length > 0) {
        await sleep(300);
      }
    } else if (mode === "load-more") {
      const beforeCount = getPostAnchors().length;
      nudgeScrollDown();
      const deadline = Date.now() + 4500;
      let nudgedAgain = false;
      while (Date.now() < deadline) {
        await sleep(300);
        const currentCount = getPostAnchors().length;
        if (currentCount > beforeCount) {
          await sleep(250);
          break;
        }
        if (!nudgedAgain && Date.now() > deadline - 2200) {
          nudgedAgain = true;
          nudgeScrollDown();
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
        const candidates = (anchorLines.length > 0 ? anchorLines : scopeLines).filter(
          (line) => !STAT_RE.test(line) && !TIME_RE.test(line) && line.length >= 2
        );
        // Prefer the longest meaningful text line as the post title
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
        '[class*="author"]',
        '[class*="Author"]',
        '[class*="nickname"]',
        '[class*="nick"]',
        '[class*="user-name"]',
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

      // Fallback heuristic for topic / author if CSS classes were hashed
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
    };
  },
};
