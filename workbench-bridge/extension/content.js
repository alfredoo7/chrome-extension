(() => {
  const EXT_VERSION = "2.0.0";

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "BAG_TAB_GROUP_PING") {
      if (!chrome?.runtime?.id) {
        window.postMessage(
          {
            type: "BAG_TAB_GROUP_PONG",
            requestId: msg.requestId,
            invalidated: true,
          },
          window.location.origin
        );
        return;
      }
      window.postMessage(
        {
          type: "BAG_TAB_GROUP_PONG",
          requestId: msg.requestId,
          version: EXT_VERSION,
        },
        window.location.origin
      );
      return;
    }

    if (msg.type === "BAG_OPEN_TAB_GROUP") {
      const requestId = msg.requestId;
      try {
        chrome.runtime.sendMessage(
          {
            type: "OPEN_TAB_GROUP",
            payload: msg.payload,
          },
          (response) => {
            const lastError = chrome.runtime.lastError;
            window.postMessage(
              {
                type: "BAG_OPEN_TAB_GROUP_RESULT",
                requestId,
                ok: !lastError && Boolean(response?.ok),
                reused: Boolean(response?.reused),
                openedCount: Number(response?.openedCount ?? 0),
                error: lastError?.message || response?.error || null,
              },
              window.location.origin
            );
          }
        );
      } catch {
        window.postMessage(
          {
            type: "BAG_OPEN_TAB_GROUP_RESULT",
            requestId,
            ok: false,
            error: "插件刚刚刷新过，请按 ⌘R 刷新当前页面后再试",
          },
          window.location.origin
        );
      }
      return;
    }

    if (msg.type === "BAG_CLOSE_TAB_GROUP") {
      const requestId = msg.requestId;
      try {
        chrome.runtime.sendMessage(
          {
            type: "CLOSE_TAB_GROUP",
            payload: msg.payload,
          },
          (response) => {
            const lastError = chrome.runtime.lastError;
            window.postMessage(
              {
                type: "BAG_CLOSE_TAB_GROUP_RESULT",
                requestId,
                ok: !lastError && Boolean(response?.ok),
                closedGroupCount: Number(response?.closedGroupCount ?? 0),
                closedTabCount: Number(response?.closedTabCount ?? 0),
                error: lastError?.message || response?.error || null,
              },
              window.location.origin
            );
          }
        );
      } catch {
        window.postMessage(
          {
            type: "BAG_CLOSE_TAB_GROUP_RESULT",
            requestId,
            ok: false,
            error: "插件刚刚刷新过，请按 ⌘R 刷新当前页面后再试",
          },
          window.location.origin
        );
      }
    }
  });
})();
