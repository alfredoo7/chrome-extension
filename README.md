# chrome-extension

个人 Chrome 扩展仓库，按插件分目录组织，供本地工作台（Bag）与 Alfred 工作流（Garden）等工具统一复用。

## 插件清单

| 插件目录 | 扩展加载路径 | 用途 |
|---|---|---|
| [`workbench-bridge/`](workbench-bridge/) | `workbench-bridge/extension` | 个人工作台统一桥接助手：同时支持 Bag 页面一键打开/复用/关闭 Chrome 标签组，以及 Garden Alfred `ct` 工作流实时搜索与精准定位活跃标签/标签组 |
| [`moyu-site-bridge/`](moyu-site-bridge/) | `moyu-site-bridge/extension` | 摸鱼区多站点按需桥接扩展（小黑盒等）：复用 Chrome 登录态按需拉取首页与下拉加载，3 分钟闲置自动关闭后台页，零闲置内存占用 |

## 添加新插件约定

如需新增独立扩展，在仓库根目录下平级新建 `<plugin-name>/` 目录，内含 `extension/`（供 Chrome「加载未打包的扩展程序」选中）与独立的 `README.md`，并在上表登记。
