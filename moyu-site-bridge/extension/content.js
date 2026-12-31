/**
 * Pure postMessage bridge between localhost Bag workbench and Moyu Site Bridge
 * MV3 service worker. Deliberately avoids mutating the page DOM so React/Next.js
 * hydration is never disturbed.
 */
(() => {
  const ALLOWED_ORIGINS = new Set(["http://localhost", "http://127.0.0.1"]);

  function isAllowedOrigin(origin) {
    try {
      const u = new URL(origin);
      return ALLOWED_ORIGINS.has(`${u.protocol}//${u.hostname}`);
    } catch {
      return false;
    }
  }

  function getVersionSafe() {
    try {
      if (!chrome?.runtime?.id) {
        return { version: null, invalidated: true };
      }
      return {
        version: chrome.runtime.getManifest().version,
        invalidated: false,
      };
    } catch {
      return { version: null, invalidated: true };
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (!isAllowedOrigin(event.origin)) return;

    const data = event.data;
    if (!data || typeof data !== "object") return;

    if (data.type === "BAG_MOYU_PING") {
      const info = getVersionSafe();
      window.postMessage(
        {
          type: "BAG_MOYU_PONG",
          requestId: data.requestId,
          extension: "moyu-site-bridge",
          version: info.version,
          invalidated: info.invalidated,
        },
        event.origin
      );
      return;
    }

    if (data.type === "BAG_MOYU_ACTION") {
      const requestId = data.requestId;
      try {
        if (!chrome?.runtime?.id) {
          window.postMessage(
            {
              type: "BAG_MOYU_RESULT",
              requestId,
              ok: false,
              error:
                "Moyu Site Bridge 刚刚更新或已重载，请按 ⌘R 刷新当前 Bag 页面后再试",
            },
            event.origin
          );
          return;
        }

        chrome.runtime.sendMessage(
          { type: "MOYU_SITE_ACTION", payload: data.payload },
          (response) => {
            const lastErr = chrome.runtime.lastError;
            if (lastErr) {
              window.postMessage(
                {
                  type: "BAG_MOYU_RESULT",
                  requestId,
                  ok: false,
                  error: lastErr.message || "扩展后台通信失败",
                },
                event.origin
              );
              return;
            }
            window.postMessage(
              {
                type: "BAG_MOYU_RESULT",
                requestId,
                ...(response || { ok: false, error: "扩展未返回数据" }),
              },
              event.origin
            );
          }
        );
      } catch {
        window.postMessage(
          {
            type: "BAG_MOYU_RESULT",
            requestId,
            ok: false,
            error:
              "Moyu Site Bridge 刚刚更新或已重载，请按 ⌘R 刷新当前 Bag 页面后再试",
          },
          event.origin
        );
      }
    }
  });
})();
