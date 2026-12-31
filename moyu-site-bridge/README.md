# Moyu Site Bridge

为本地工作台（Bag）摸鱼区提供**按需桥接**的轻量 Chrome Manifest V3 扩展。与工作区专用的 `workbench-bridge` 完全解耦，独立维护多站点适配器。

## 设计原则

- **零闲置内存**：
  - MV3 Service Worker 无请求约 30 秒后自动休眠，不常驻进程。
  - 仅在 Bag 点击「刷新首页」或「加载更多」时才按需拉起静默后台页；闲置 **3 分钟** 后通过 `chrome.alarms` 自动关闭由本扩展创建的后台页，也支持在 Bag 一键「释放后台页」立即归零。
  - 若用户在 Chrome 中已手动打开目标站点，本扩展会安全复用但不擅自关闭用户自己的标签页。
- **不落库、不碰反爬签名**：复用用户本机 Chrome 的真实登录态，直接从真实渲染页面读取列表，纯内存回传给 Bag。
- **多站点可扩展**：站点抓取逻辑按目录拆分在 `extension/adapters/`，后续接入 NGA、小红书只需新增对应 adapter 文件并在 `manifest.json` 追加 `host_permissions`。

## 已支持站点

| 站点 ID | 名称 | 目标页面 | 适配器 |
|---|---|---|---|
| `xiaoheihe` | 小黑盒 | `https://www.xiaoheihe.cn/app/bbs/home` | [`extension/adapters/xiaoheihe.js`](extension/adapters/xiaoheihe.js) |

## 安装步骤（一次性）

1. 在 Chrome 地址栏打开 `chrome://extensions`
2. 开启右上角「开发者模式」
3. 点击左上角「加载未打包的扩展程序」
4. 选择目录：`/Users/feng.zhou/code/github/alfredoo7/chrome-extension/moyu-site-bridge/extension`
5. 回到 Bag 页面按 `⌘R` 刷新即可使用

## 目录结构

```
moyu-site-bridge/
├── README.md
└── extension/
    ├── manifest.json
    ├── background.js          # 通用生命周期管理（按需打开 / 3 分钟闲置自动关闭 / 手动释放）
    ├── content.js             # localhost ↔ Service Worker 纯 postMessage 桥接
    └── adapters/
        ├── index.js           # 站点适配器注册表
        └── xiaoheihe.js       # 小黑盒首页适配器
```
