# DanceStage3D 1.3.0

本地接口补充（2026-12-15）：`MotionFrame` 支持可选 `joint_evidence` 与 `inferred_joints`，解析器会验证并保留这些字段；宿主显示推测肢体提示，人体坐标驱动保持原实现。本次已重新进行 TypeScript 检查和 Vite 构建。

来自组员交接的 `@mova/dance-stage-3d` 1.3.0。原组件声明 GPL-3.0，随附的 [GPL v3 文本](licenses/mannequin-js.txt)、[UAL 人偶来源](licenses/UAL-Source.txt)、[CC0 文本](licenses/UAL-CC0.txt) 和第三方声明保留在本目录。标准人偶由动作数据驱动，不还原舞者的个人外貌。

## 交接版本

本目录保留所用渲染组件的 TypeScript 源码、React 组件、Three.js 舞台、蒙皮驱动、热力图、GLB 和依赖锁。单人播放入口由根目录 `stage-adapter.js` 的单人及双人共用实现取代。工程根目录的 `vendor/stage4.js` 复用了交接包 `preview.html` 里预编译的 React、Three.js、组件和内嵌 GLB。改动只涉及预览页入口，移除独立页面并导出渲染接口。对应的重建入口是 `src/browser.ts`。

原 npm 包 SHA-256 为 `8833bbec9ac1147c98b9bc8ed794c18e69bc935253bd14e0ae5f019e7add9be2`。

## 重建

正常运行无需重建。在此目录安装 Node.js 22.12+ 和 npm 后运行以下命令。

```sh
npm ci
npm run build
npm test
```

构建使用 Vite 的 IIFE 库输出，GLB 内嵌，写到 `../vendor/stage4.js`。当前交付已验证的是随附预构建版本。本次环境未重新安装 npm 依赖，也没有重跑上游完整测试套件。

## 播放器约定

- 单人跟踪仅传 `userMotion`，`refMotion` 为 null。双人传两份动作，分别读取练习时间和映射后的参考时间。组件使用秒，外层播放器使用毫秒。
- 组件保留无效帧时间，忽略外部模型链接。比对算法会先判断练习侧是否需要校正镜像，镜面观看只改变显示方向。按时间段标记受影响的关节，逐帧误差值可选。
- 动作采样率与人偶渲染帧率相互独立。渲染性能要在部署设备上独立测量。
