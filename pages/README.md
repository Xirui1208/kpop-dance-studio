# 旧网页入口已停用

`main` 仅维护 V2 本地应用。`template.html` 是旧地址的迁移提示；`build.py` 只把它同步到 `docs/index.html`，不再打包在线应用。

`viewer.js` 是留存的旧入口代码，当前不被任何页面加载。完整旧网页版见 README 的 `a514ba6` 快照链接；它不依赖新建分支，也不会随新版提交变化。请在根目录 `index.html`、`app.js` 和 `server/` 开发新版。
