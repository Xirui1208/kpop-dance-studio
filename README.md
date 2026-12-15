# KPOP · 舞蹈复盘室 V2（本地新版）

**当前维护版本：`2.0.0-local`。请使用 `main` 分支。旧网页版已废弃，保留在 [旧网页版快照 a514ba6](https://github.com/Xirui1208/kpop-dance-studio/tree/a514ba65ec3add50c8ddd5c2be3424b53399497b)，不要按旧版网页部署教程运行。**

上传单人舞蹈视频，在本机完成人体姿态提取，再同步回放原动作和 3D 人偶。浏览器是本地应用界面，计算由本机 Python / WSL CUDA 完成，无需部署网站或云服务器。

| 版本 | 用途 | 状态 |
| --- | --- | --- |
| `main` / `2.0.0-local` | Windows 本地提取与回放 | **新版，继续维护** |
| 旧版快照 `a514ba6` | 原 GitHub Pages 网页版 | **旧版，停止维护** |

## 如何使用新版

**已配置提取环境的电脑：** 下载或克隆本仓库，双击 `启动本机版.cmd`；结束后台服务时双击 `停止本机服务.cmd`。如果提取工程在其他位置，设置环境变量 `KPOP_SAM3D_PROJECT` 指向该工程。普通使用不需要 Node.js 或重新构建前端。

**首次在新电脑使用：** 仓库已有前端、服务、提取和所需 SAM3D 源码，但不包含大模型权重、已安装的 Python / WSL 系统和显卡驱动。先按 [环境迁移说明](runtime/环境迁移说明.md) 配置 Windows + NVIDIA + WSL2，再按 [模型准备](extractor/models/README.md) 放置权重。仅下载 GitHub ZIP 不能直接开始 GPU 提取。

**只想看已有结果：** 用 Python 启动 `python server/motion_server.py --port 8064`，打开 `http://127.0.0.1:8064/`，导入配套的 `normalized.mp4` 与 `stage4_motion.json`。这个模式不启用 GPU 提取。

完整操作见 [本机版使用说明](本机版使用说明.md)，版本变化见 [CHANGELOG](CHANGELOG.md)。

## 新版处理规则

- 视频开头没有足够人体线索时自动输出空帧，满足条件后自动开始；手动跳过片头是可选项。
- 小腿、脚踝出画或局部遮挡时，允许 SAM3D 推测完整人体，界面注明推测关节；严重躯干或下半身缺失仍为空帧。
- 不做身份保持或追错人判断；镜头切到其他人物时可能继续处理其他人物。
- 空帧保留时间轴，不跨空帧补动作；跟踪覆盖率不是动作精度或舞蹈评分。
- 标准化视频、提取结果和任务历史保存在本机 `local-data/`，不提交到 GitHub。

## 代码位置

| 内容 | 位置 |
| --- | --- |
| 本地界面、任务与同步回放 | `index.html`、`app.js`、`api.js` |
| 本机启动、HTTP 接口与任务队列 | `start-local.ps1`、`server/` |
| 提取模块、SAM3D 代码与测试 | `extractor/` |
| 人体渲染源码与预构建文件 | `stage4/`、`vendor/stage4.js` |
| 安装记录与第三方许可 | `runtime/` |
| 旧网址的迁移提示 | `pages/template.html` → `docs/index.html` |

`extract.js`、`compare.js`、`keyframe.js`、`stage.js`、`pages/viewer.js` 及 `docs/vendor/vision/` 是留存兼容代码，当前单人提取入口不加载它们。新功能请接 `extractor/` 与 `server/`，不要恢复旧浏览器姿态估算入口。

## 开发与验证

改动前端源文件无需重建整站；修改 `stage4/src/` 后需构建渲染组件。旧网址提示更新后执行 `python pages/build.py`。请使用自己的工作分支，通过 Pull Request 合并到 `main`。

```sh
python -B qa/server_test.py
node --test qa/stage4.test.cjs
python pages/build.py --check
```

前端测试中的真实动作检查需要设置 `KPOP_MOTION` 和 `KPOP_VIDEO`；未设置时会跳过对应项。在已配置提取环境中进入 `extractor/` 执行 `python -m unittest discover -s tests`。源码包中的 31 项提取检查有 2 项依赖额外权重或本地样例，缺少资产时明确跳过；当前源码独立验证为 29 项通过、2 项跳过。

V2 已在开发电脑完成两段视频的 GPU 提取和 Edge 回放，尚未在另一台全新电脑完成安装验收。权重和源码分别遵守各自许可，详见 [环境与许可说明](runtime/环境迁移说明.md)。
