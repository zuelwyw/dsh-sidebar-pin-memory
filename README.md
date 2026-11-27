# 侧栏固定记忆 / Sidebar pin memory

DSH 0.2.2-rc.5 的外挂插件：记住左侧栏原生“取消固定”的选择，让面板入口在刷新后仍留在“更多”菜单。

A companion plugin for DSH 0.2.2-rc.5 that persists the native sidebar's unpin choices, so panel entries stay in the More menu after a reload.

## 问题 / Problem

DSH 原生的“从左侧栏取消固定”会把入口移入“更多”，但这个状态只保存在网页内存中。刷新页面后，`插件市场`、`自动化任务`、`精选科研插件` 等入口会回到左侧主列表。

The native "Unpin from sidebar" action moves panel entries into More, but keeps the choice only in browser memory. After a reload, entries such as Plugin Market, Automation Tasks and Curated Research Plugins reappear in the main sidebar.

## 方案 / How it works

本插件不替换侧栏、不改其他插件、不模拟点击。它读取原生 `ui-sidebar` 注入的 `setPinned` 与 `entryPins`，把面板 id 写入本机浏览器的 `localStorage`（键：`dsh-sidebar-pin-memory:v1`），并在下次启动时差量恢复。

This plugin does not replace the sidebar, modify other plugins, or simulate clicks. It borrows `setPinned` and `entryPins` from the native `ui-sidebar`, stores panel ids in browser `localStorage` (key: `dsh-sidebar-pin-memory:v1`), and restores the state on the next boot.

## 安装 / Install

```bash
dsh plugin --profile web add github:zuelwyw/dsh-sidebar-pin-memory#v1.0.0
```

安装后重启 `dsh web` 并刷新页面。

After installation, restart `dsh web` and reload the page.

## 使用 / Usage

1. 用侧栏行上的别针按钮，把不常用的面板入口取消固定，移入“更多”。
2. 刷新页面：这些入口仍留在“更多”。
3. 在“更多”菜单里用图钉把入口重新固定到左侧栏：再次刷新后它仍在主列表。

1. Use the pin button on a sidebar row to unpin an entry into More.
2. Reload the page: the entry stays in More.
3. Re-pin an entry from More: it stays in the main sidebar after future reloads.

## 卸载 / Uninstall

```bash
dsh plugin --profile web remove dsh-sidebar-pin-memory
```

卸载后 DSH 恢复原生行为。插件保存的 `localStorage` 条目不会被自动删除；如需清理，可在浏览器开发者工具中删除 `dsh-sidebar-pin-memory:v1`。

Uninstalling restores DSH's native behavior. The stored `localStorage` entry is not removed automatically; delete `dsh-sidebar-pin-memory:v1` in browser developer tools if desired.

## 兼容性 / Compatibility

- DSH `0.2.2-rc.5`（严格匹配 `engines.dsh`）
- 仅 Web 客户端；不使用 Host 服务，不提供 Agent 工具
- 状态只保存在当前浏览器和站点，不跨设备同步

## 测试 / Tests

```bash
npm run check
node test/native-sidebar.test.cjs /usr/lib/node_modules/@deepseek-ai/dsh
```

## License

MIT
