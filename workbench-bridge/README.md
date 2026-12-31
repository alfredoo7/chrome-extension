# Workbench Bridge · Chrome 工作台桥接助手

单个 Chrome 扩展同时服务两个本地工作流：
1. **Bag 工作台（`http://localhost:*`）**：一键打开/复用/关闭项目对应的 Chrome 标签组（飞书主文档 + JIRA），以及健康检查连通探测。
2. **Garden Alfred `ct` 工作流**：实时同步活跃 Chrome 标签与标签组快照到本机，支持毫秒级搜索、自动展开折叠标签组并精准定位或关闭标签页。

## 安装步骤（一次性）

### 1. 加载 Chrome 扩展
1. Chrome 打开 `chrome://extensions`
2. 开启右上角「开发者模式」，点击「加载未打包的扩展程序」
3. 选择目录：`/Users/feng.zhou/code/github/alfredoo7/chrome-extension/workbench-bridge/extension`

### 2. 注册 Native Messaging 本机桥接（供 Garden `ct` 使用）
```bash
/Users/feng.zhou/code/github/alfredoo7/chrome-extension/workbench-bridge/native-host/install_host.sh
```
脚本会自动从 Chrome Profile 识别扩展 ID 并写入 `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.alfredoo7.workbench_bridge.json`（若未自动识别，复制扩展卡片上的 32 位 ID 作为参数传入即可）。完成后在 `chrome://extensions` 点一次插件卡片的刷新图标生效。

## 协议约定

### 通道 A：Bag 网页 `window.postMessage`（`localhost:*`）
- `BAG_TAB_GROUP_PING` → `BAG_TAB_GROUP_PONG { version, invalidated? }`
- `BAG_OPEN_TAB_GROUP { jiraKey, title, color, urls }` → `BAG_OPEN_TAB_GROUP_RESULT`
- `BAG_CLOSE_TAB_GROUP { jiraKey }` → `BAG_CLOSE_TAB_GROUP_RESULT`

### 通道 B：Native Messaging + 本机快照/Socket（`~/.cache/workbench-bridge/`）
- 快照文件：`~/.cache/workbench-bridge/tabs.json`（含 `tabs[].{ tabId, windowId, index, title, url, groupId, groupTitle, groupColor, groupCollapsed, active, windowFocused, lastAccessed }`）
- 控制 Socket：`~/.cache/workbench-bridge/bridge.sock`（每行一条 JSON 指令：`PING` / `FOCUS_TAB` / `CLOSE_TAB` / `REFRESH`）
