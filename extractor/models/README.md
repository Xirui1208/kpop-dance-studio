# 模型资产（不随 Git 下载）

本仓库包含提取代码，模型权重单独交接。请向提取端同学索取 `KPOP-local-SAM3D-source-and-weights.zip`，把其中 `KPOP-local/extractor/models/` 的内容放入当前目录，保留子目录结构。不要把 ZIP 或大权重提交到 Git。

必须包含：

- `sam3d/model.ckpt`
- `sam3d/model_config.yaml`（仓库已有）
- `sam3d/assets/mhr_model.pt`
- `detector/` 下的 YOLOX ONNX 模型
- `pose/` 下的 RTMPose ONNX 模型

准确相对路径、字节数与 SHA256 见 [manifest.json](manifest.json)。只回放已有 `normalized.mp4` 与 `stage4_motion.json` 不需要这些权重。

SAM3D 和 MHR 分别遵守 `runtime/licenses/` 中的许可；不要将所有模型资产统称为 MIT。代码下载完成不等于 GPU 推理环境已安装，安装说明见 [环境迁移说明](../../runtime/环境迁移说明.md)。
