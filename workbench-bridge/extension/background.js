const NATIVE_HOST_NAME = "com.alfredoo7.workbench_bridge";
const VALID_COLORS = new Set([
  "grey",
  "blue",
  "red",
  "yellow",
  "green",
  "pink",
  "purple",
  "cyan",
  "orange",
]);

// ---------------------------------------------------------------------------
// Bag Channel: Open / Reuse / Close Tab Groups by JIRA key
// ---------------------------------------------------------------------------

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeUrlForMatch(raw) {
  try {
    const u = new URL(raw);
    const pathname = u.pathname.replace(/\/+$/, "");
    return `${u.origin.toLowerCase()}${pathname}`;
  } catch {
    return String(raw || "").trim();
  }
}

function extractFeishuDocToken(raw) {
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    if (
      !host.endsWith("feishu.cn") &&
      !host.endsWith("larkoffice.com") &&
      !host.endsWith("larksuite.com")
    ) {
      return null;
    }
    const m = u.pathname.match(
      /\/(?:wiki|docx|docs|sheets|base)\/([A-Za-z0-9]+)/i
    );
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

function findMatchingTab(tabs, targetUrl) {
  const targetKey = normalizeUrlForMatch(targetUrl);
  const targetToken = extractFeishuDocToken(targetUrl);

  for (const tab of tabs) {
    const tabUrl = tab.url || tab.pendingUrl || "";
    if (!tabUrl) continue;
    if (normalizeUrlForMatch(tabUrl) === targetKey) {
      return tab;
    }
    if (targetToken && extractFeishuDocToken(tabUrl) === targetToken) {
      return tab;
    }
  }
  return null;
}

function groupMatchesJiraKey(groupTitle, jiraKey) {
  if (!groupTitle || !jiraKey) return false;
  const re = new RegExp(
    `^\\s*${escapeRegExp(jiraKey)}(?:\\b|\\s|[^0-9A-Za-z]|$)`,
    "i"
  );
  return re.test(groupTitle);
}

async function openOrReuseTabGroup(payload, senderWindowId) {
  const jiraKey = String(payload?.jiraKey || "").trim().toUpperCase();
  const title = String(payload?.title || "").trim();
  const color = VALID_COLORS.has(payload?.color) ? payload.color : "blue";
  const urls = Array.isArray(payload?.urls)
    ? payload.urls.map((u) => String(u || "").trim()).filter(Boolean)
    : [];

  if (!jiraKey || urls.length === 0) {
    throw new Error("缺少 JIRA 编号或文档链接");
  }

  let windowId = senderWindowId;
  if (typeof windowId !== "number") {
    const currentWin = await chrome.windows.getLastFocused();
    windowId = currentWin.id;
  }

  const groupTitle = title ? `${jiraKey} ${title}` : jiraKey;
  const existingGroups = await chrome.tabGroups.query({ windowId });
  const matchedGroup = existingGroups.find((g) =>
    groupMatchesJiraKey(g.title, jiraKey)
  );

  if (matchedGroup) {
    const groupTabs = await chrome.tabs.query({ groupId: matchedGroup.id });
    const newTabIds = [];
    let primaryTabId = null;

    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      const existingTab = findMatchingTab(groupTabs, url);
      if (existingTab) {
        if (i === 0 && typeof existingTab.id === "number") {
          primaryTabId = existingTab.id;
        }
        continue;
      }

      const created = await chrome.tabs.create({
        windowId,
        url,
        active: false,
      });
      if (typeof created.id === "number") {
        newTabIds.push(created.id);
        groupTabs.push(created);
        if (i === 0) {
          primaryTabId = created.id;
        }
      }
    }

    if (newTabIds.length > 0) {
      await chrome.tabs.group({
        groupId: matchedGroup.id,
        tabIds: newTabIds,
      });
    }

    if (matchedGroup.collapsed) {
      await chrome.tabGroups.update(matchedGroup.id, {
        collapsed: false,
      });
    }

    const targetTabId = primaryTabId ?? newTabIds[0] ?? groupTabs[0]?.id;
    if (typeof targetTabId === "number") {
      await chrome.tabs.update(targetTabId, { active: true });
    }

    return { ok: true, reused: true, openedCount: newTabIds.length };
  }

  const createdTabIds = [];
  for (const url of urls) {
    const created = await chrome.tabs.create({
      windowId,
      url,
      active: false,
    });
    if (typeof created.id === "number") {
      createdTabIds.push(created.id);
    }
  }

  if (createdTabIds.length === 0) {
    throw new Error("未能创建标签页");
  }

  const groupId = await chrome.tabs.group({
    createProperties: { windowId },
    tabIds: createdTabIds,
  });

  await chrome.tabGroups.update(groupId, {
    title: groupTitle,
    color,
    collapsed: false,
  });

  await chrome.tabs.update(createdTabIds[0], { active: true });

  return { ok: true, reused: false, openedCount: createdTabIds.length };
}

async function closeTabGroupByJiraKey(payload, senderWindowId, senderTabId) {
  const jiraKey = String(payload?.jiraKey || "").trim().toUpperCase();
  if (!jiraKey) {
    throw new Error("缺少 JIRA 编号");
  }

  let matchedGroups = [];
  if (typeof senderWindowId === "number") {
    const winGroups = await chrome.tabGroups.query({ windowId: senderWindowId });
    matchedGroups = winGroups.filter((g) => groupMatchesJiraKey(g.title, jiraKey));
  }
  if (matchedGroups.length === 0) {
    const allGroups = await chrome.tabGroups.query({});
    matchedGroups = allGroups.filter((g) => groupMatchesJiraKey(g.title, jiraKey));
  }

  if (matchedGroups.length === 0) {
    return { ok: true, closedGroupCount: 0, closedTabCount: 0 };
  }

  const tabIdsToRemove = [];
  for (const group of matchedGroups) {
    const tabs = await chrome.tabs.query({ groupId: group.id });
    for (const tab of tabs) {
      if (typeof tab.id === "number" && tab.id !== senderTabId) {
        tabIdsToRemove.push(tab.id);
      }
    }
  }

  if (tabIdsToRemove.length > 0) {
    await chrome.tabs.remove(tabIdsToRemove);
  }

  return {
    ok: true,
    closedGroupCount: matchedGroups.length,
    closedTabCount: tabIdsToRemove.length,
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message) return false;

  if (message.type === "OPEN_TAB_GROUP") {
    openOrReuseTabGroup(message.payload, sender.tab?.windowId)
      .then((result) => sendResponse(result))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    return true;
  }

  if (message.type === "CLOSE_TAB_GROUP") {
    closeTabGroupByJiraKey(message.payload, sender.tab?.windowId, sender.tab?.id)
      .then((result) => sendResponse(result))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    return true;
  }

  return false;
});

// ---------------------------------------------------------------------------
// Native Messaging Bridge: Live Tabs & Tab Groups Snapshot + Focus/Close API
// (Used by Garden Alfred `ct` workflow and local CLI tools)
// ---------------------------------------------------------------------------

let nativePort = null;
let lastConnectAttemptMs = 0;
let snapshotTimer = null;

async function buildTabsSnapshot() {
  const [tabs, groups, windows] = await Promise.all([
    chrome.tabs.query({}),
    chrome.tabGroups.query({}),
    chrome.windows.query ? chrome.windows.query({}) : chrome.windows.getAll({}),
  ]);

  const groupMap = new Map();
  for (const g of groups) {
    groupMap.set(g.id, {
      title: g.title || "",
      color: g.color || "grey",
      collapsed: Boolean(g.collapsed),
    });
  }

  const focusedWindowIds = new Set(
    windows.filter((w) => w.focused).map((w) => w.id)
  );

  const items = tabs
    .filter((t) => typeof t.id === "number")
    .map((t) => {
      const groupId = typeof t.groupId === "number" ? t.groupId : -1;
      const group = groupId >= 0 ? groupMap.get(groupId) : null;
      return {
        tabId: t.id,
        windowId: t.windowId,
        index: typeof t.index === "number" ? t.index : 0,
        title: (t.title || t.url || t.pendingUrl || "").trim(),
        url: (t.url || t.pendingUrl || "").trim(),
        active: Boolean(t.active),
        windowFocused: focusedWindowIds.has(t.windowId),
        pinned: Boolean(t.pinned),
        groupId,
        groupTitle: group ? group.title : "",
        groupColor: group ? group.color : "",
        groupCollapsed: group ? group.collapsed : false,
        lastAccessed: typeof t.lastAccessed === "number" ? t.lastAccessed : 0,
      };
    });

  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    tabs: items,
  };
}

async function handleNativeCommand(msg) {
  if (!msg || typeof msg !== "object") return;
  const requestId = msg.requestId;

  const reply = (payload) => {
    if (!nativePort) return;
    try {
      nativePort.postMessage({
        type: "COMMAND_RESULT",
        requestId,
        ...payload,
      });
    } catch {
      // ignore broken port
    }
  };

  try {
    if (msg.type === "FOCUS_TAB") {
      const tabId = Number(msg.tabId);
      if (!Number.isFinite(tabId)) {
        reply({ ok: false, error: "无效的 tabId" });
        return;
      }

      const tab = await chrome.tabs.get(tabId);
      if (typeof tab.groupId === "number" && tab.groupId >= 0) {
        try {
          const group = await chrome.tabGroups.get(tab.groupId);
          if (group?.collapsed) {
            await chrome.tabGroups.update(tab.groupId, { collapsed: false });
          }
        } catch {
          // ignore if group vanished
        }
      }

      if (typeof tab.windowId === "number") {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
      await chrome.tabs.update(tabId, { active: true });
      reply({ ok: true, tabId, windowId: tab.windowId });
      scheduleSnapshotPush(50);
      return;
    }

    if (msg.type === "CLOSE_TAB") {
      const tabId = Number(msg.tabId);
      if (!Number.isFinite(tabId)) {
        reply({ ok: false, error: "无效的 tabId" });
        return;
      }
      await chrome.tabs.remove(tabId);
      reply({ ok: true, tabId });
      scheduleSnapshotPush(50);
      return;
    }

    if (msg.type === "REFRESH") {
      const snapshot = await buildTabsSnapshot();
      if (nativePort) {
        nativePort.postMessage({ type: "SNAPSHOT", snapshot });
      }
      reply({ ok: true, count: snapshot.tabs.length });
      return;
    }

    reply({ ok: false, error: `未知指令：${String(msg.type)}` });
  } catch (err) {
    reply({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function ensureNativePort() {
  if (nativePort) return nativePort;
  const now = Date.now();
  // Avoid hammering reconnects if the host has not been registered yet
  if (now - lastConnectAttemptMs < 5000) {
    return null;
  }
  lastConnectAttemptMs = now;

  try {
    const port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
    port.onMessage.addListener((msg) => {
      void handleNativeCommand(msg);
    });
    port.onDisconnect.addListener(() => {
      // Read chrome.runtime.lastError to silence unchecked error warnings
      void chrome.runtime.lastError;
      if (nativePort === port) {
        nativePort = null;
      }
    });
    nativePort = port;
    return port;
  } catch {
    return null;
  }
}

async function pushSnapshotNow() {
  const port = ensureNativePort();
  if (!port) return;
  try {
    const snapshot = await buildTabsSnapshot();
    port.postMessage({ type: "SNAPSHOT", snapshot });
  } catch {
    // ignore transient errors while Chrome is closing tabs/windows
  }
}

function scheduleSnapshotPush(delayMs = 150) {
  if (snapshotTimer !== null) {
    clearTimeout(snapshotTimer);
  }
  snapshotTimer = setTimeout(() => {
    snapshotTimer = null;
    void pushSnapshotNow();
  }, delayMs);
}

// Subscribe to tab & tabGroup lifecycle events to keep local snapshot fresh
chrome.tabs.onCreated.addListener(() => scheduleSnapshotPush());
chrome.tabs.onRemoved.addListener(() => scheduleSnapshotPush());
chrome.tabs.onMoved.addListener(() => scheduleSnapshotPush());
chrome.tabs.onAttached.addListener(() => scheduleSnapshotPush());
chrome.tabs.onDetached.addListener(() => scheduleSnapshotPush());
chrome.tabs.onActivated.addListener(() => scheduleSnapshotPush(80));
chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
  if (
    changeInfo.title !== undefined ||
    changeInfo.url !== undefined ||
    changeInfo.status === "complete" ||
    changeInfo.pinned !== undefined ||
    changeInfo.groupId !== undefined
  ) {
    scheduleSnapshotPush();
  }
});

if (chrome.tabGroups) {
  chrome.tabGroups.onCreated.addListener(() => scheduleSnapshotPush());
  chrome.tabGroups.onRemoved.addListener(() => scheduleSnapshotPush());
  chrome.tabGroups.onUpdated.addListener(() => scheduleSnapshotPush());
  chrome.tabGroups.onMoved.addListener(() => scheduleSnapshotPush());
}

chrome.windows.onFocusChanged.addListener(() => scheduleSnapshotPush(80));
chrome.runtime.onStartup.addListener(() => scheduleSnapshotPush(200));
chrome.runtime.onInstalled.addListener(() => scheduleSnapshotPush(200));

// Kick off initial sync when service worker boots
scheduleSnapshotPush(150);
