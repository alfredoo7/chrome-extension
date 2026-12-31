import { getSiteAdapter } from "./adapters/index.js";

const MANAGED_TABS_KEY = "moyuManagedTabs";
const IDLE_ALARM_PREFIX = "moyu-idle:";
const IDLE_CLOSE_MINUTES = 3;

async function getManagedTabs() {
  try {
    const res = await chrome.storage.session.get(MANAGED_TABS_KEY);
    return res && typeof res[MANAGED_TABS_KEY] === "object" && res[MANAGED_TABS_KEY]
      ? { ...res[MANAGED_TABS_KEY] }
      : {};
  } catch {
    return {};
  }
}

async function setManagedTab(siteId, tabId) {
  const map = await getManagedTabs();
  map[siteId] = tabId;
  await chrome.storage.session.set({ [MANAGED_TABS_KEY]: map });
}

async function clearManagedTab(siteId) {
  const map = await getManagedTabs();
  if (siteId in map) {
    delete map[siteId];
    await chrome.storage.session.set({ [MANAGED_TABS_KEY]: map });
  }
  try {
    await chrome.alarms.clear(`${IDLE_ALARM_PREFIX}${siteId}`);
  } catch {
    // ignore
  }
}

async function scheduleIdleClose(siteId) {
  await chrome.alarms.create(`${IDLE_ALARM_PREFIX}${siteId}`, {
    delayInMinutes: IDLE_CLOSE_MINUTES,
  });
}

async function getLiveTab(tabId) {
  if (typeof tabId !== "number") return null;
  try {
    return await chrome.tabs.get(tabId);
  } catch {
    return null;
  }
}

/**
 * Wait for a tab to reach `status === "complete"` on the target origin.
 * When `triggerAction` is provided (e.g. reload or url navigation), listeners
 * are attached BEFORE triggering so we never resolve early on the stale
 * pre-navigation `status === "complete"`.
 */
function waitForTabNavigation(tabId, { expectedOrigin = "", triggerAction = null, timeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      resolve();
    };

    const matchesOrigin = (url) =>
      !expectedOrigin || (typeof url === "string" && url.startsWith(expectedOrigin));

    const timer = setTimeout(finish, timeoutMs);

    function onUpdated(updatedId, info, updatedTab) {
      if (updatedId !== tabId) return;
      if (info.status === "complete" && matchesOrigin(updatedTab?.url)) {
        finish();
      }
    }

    function onRemoved(removedId) {
      if (removedId === tabId) {
        finish();
      }
    }

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    if (typeof triggerAction === "function") {
      Promise.resolve()
        .then(() => triggerAction())
        .catch(() => finish());
    } else {
      chrome.tabs.get(tabId).then(
        (tab) => {
          if (tab && tab.status === "complete" && matchesOrigin(tab.url)) {
            finish();
          }
        },
        () => finish()
      );
    }
  });
}

// Auto-close managed background tabs after idle timeout so idle memory returns to 0
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (!alarm || !alarm.name || !alarm.name.startsWith(IDLE_ALARM_PREFIX)) {
    return;
  }
  const siteId = alarm.name.slice(IDLE_ALARM_PREFIX.length);
  const map = await getManagedTabs();
  const tabId = map[siteId];
  if (typeof tabId !== "number") return;

  const tab = await getLiveTab(tabId);
  if (tab && !tab.active) {
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // Tab may already be closed
    }
  }
  await clearManagedTab(siteId);
});

// Clean up state when a managed tab is closed manually or by Chrome
chrome.tabs.onRemoved.addListener(async (closedTabId) => {
  const map = await getManagedTabs();
  let changed = false;
  for (const [siteId, tabId] of Object.entries(map)) {
    if (tabId === closedTabId) {
      delete map[siteId];
      changed = true;
      try {
        await chrome.alarms.clear(`${IDLE_ALARM_PREFIX}${siteId}`);
      } catch {
        // ignore
      }
    }
  }
  if (changed) {
    await chrome.storage.session.set({ [MANAGED_TABS_KEY]: map });
  }
});

async function resolveSiteTab(adapter) {
  const managedMap = await getManagedTabs();
  const managedTabId = managedMap[adapter.id];
  if (typeof managedTabId === "number") {
    const tab = await getLiveTab(managedTabId);
    if (tab) {
      return { tab, created: false, managed: true };
    }
    await clearManagedTab(adapter.id);
  }

  // Reuse an existing homepage tab if the user already opened one
  const existingTabs = await chrome.tabs.query({ url: adapter.urlPattern });
  const homeTab = existingTabs.find((t) => adapter.isHomeUrl(t.url));
  if (homeTab) {
    return { tab: homeTab, created: false, managed: false };
  }

  // Otherwise open a silent background tab and manage its lifecycle
  const createdTab = await chrome.tabs.create({
    url: adapter.homeUrl,
    active: false,
  });
  await setManagedTab(adapter.id, createdTab.id);
  return { tab: createdTab, created: true, managed: true };
}

async function handleMoyuAction(payload) {
  const site = payload?.site;
  const mode = payload?.mode;
  const adapter = getSiteAdapter(site);
  if (!adapter) {
    return { ok: false, error: `不支持的站点适配器: ${String(site || "")}` };
  }

  if (mode === "open-site") {
    const managedMap = await getManagedTabs();
    const managedTabId = managedMap[adapter.id];
    const managedTab =
      typeof managedTabId === "number" ? await getLiveTab(managedTabId) : null;

    if (managedTab) {
      // User explicitly focuses the tab: release auto-close management
      await clearManagedTab(adapter.id);
      await chrome.tabs.update(managedTab.id, { active: true });
      await chrome.windows.update(managedTab.windowId, { focused: true });
      return {
        ok: true,
        pageUrl: managedTab.url || adapter.homeUrl,
        hasManagedTab: false,
      };
    }

    const existing = await chrome.tabs.query({ url: adapter.urlPattern });
    const target = existing.find((t) => adapter.isHomeUrl(t.url)) || existing[0];
    if (target) {
      await chrome.tabs.update(target.id, { active: true });
      await chrome.windows.update(target.windowId, { focused: true });
      return {
        ok: true,
        pageUrl: target.url || adapter.homeUrl,
        hasManagedTab: false,
      };
    }

    const opened = await chrome.tabs.create({
      url: adapter.homeUrl,
      active: true,
    });
    return {
      ok: true,
      pageUrl: opened.url || adapter.homeUrl,
      hasManagedTab: false,
    };
  }

  if (mode === "close-source") {
    const managedMap = await getManagedTabs();
    const tabId = managedMap[adapter.id];
    let closed = false;
    if (typeof tabId === "number") {
      try {
        await chrome.tabs.remove(tabId);
        closed = true;
      } catch {
        // Already closed
      }
      await clearManagedTab(adapter.id);
    }
    return { ok: true, closed, hasManagedTab: false };
  }

  if (mode !== "refresh" && mode !== "load-more") {
    return { ok: false, error: `不支持的操作模式: ${String(mode || "")}` };
  }

  const { tab, created, managed } = await resolveSiteTab(adapter);
  const tabId = tab.id;
  const expectedOrigin = adapter.origin || "";

  if (mode === "refresh") {
    if (created) {
      await waitForTabNavigation(tabId, { expectedOrigin });
    } else if (!adapter.isHomeUrl(tab.url)) {
      await waitForTabNavigation(tabId, {
        expectedOrigin,
        triggerAction: () => chrome.tabs.update(tabId, { url: adapter.homeUrl }),
      });
    } else {
      await waitForTabNavigation(tabId, {
        expectedOrigin,
        triggerAction: () => chrome.tabs.reload(tabId),
      });
    }
  } else if (mode === "load-more") {
    if (created) {
      await waitForTabNavigation(tabId, { expectedOrigin });
    } else if (!adapter.isHomeUrl(tab.url)) {
      await waitForTabNavigation(tabId, {
        expectedOrigin,
        triggerAction: () => chrome.tabs.update(tabId, { url: adapter.homeUrl }),
      });
    }
  }

  if (managed) {
    await scheduleIdleClose(adapter.id);
  }

  let results;
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId },
      func: adapter.extractInPage,
      args: [mode],
    });
  } catch (err) {
    return {
      ok: false,
      hasManagedTab: managed,
      error: `读取${adapter.name}页面脚本失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const data = results?.[0]?.result;
  if (!data || !Array.isArray(data.posts)) {
    return {
      ok: false,
      hasManagedTab: managed,
      error: `未能从${adapter.name}页面读取帖子列表，请先点击「打开官网」确认已登录且页面正常加载`,
    };
  }

  return {
    ok: true,
    posts: data.posts,
    pageUrl: data.pageUrl || adapter.homeUrl,
    addedCount: typeof data.addedCount === "number" ? data.addedCount : undefined,
    needLogin: Boolean(data.needLogin),
    noMore: Boolean(data.noMore),
    hasManagedTab: managed,
    idleCloseMinutes: IDLE_CLOSE_MINUTES,
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "MOYU_SITE_ACTION") {
    return false;
  }

  handleMoyuAction(message.payload)
    .then((res) => sendResponse(res))
    .catch((err) =>
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      })
    );

  return true;
});
