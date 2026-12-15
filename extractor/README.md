# V2 本地提取模块

这里是与前端一起维护的提取源码。Windows 负责 FFmpeg 和 DirectML 2D 检测，WSL CUDA 负责 SAM3D 推理；默认 `single-visibility-v2`。

- `motion_extractor/`：预处理、可见性筛选、结果导出。
- `vendor/sam_body4d/`：从 SAM-Body4D 复制的所需代码及许可。
- `sam3d_worker.py`：WSL GPU 推理入口。
- `models/`：模型配置与资产清单，Git 仓库不包含大权重。
- `tests/`：提取模块回归测试。

先按 [模型准备](models/README.md) 和 [环境迁移说明](../runtime/环境迁移说明.md) 配置，再使用仓库根目录的 `启动本机版.cmd`。当前已配置的工程可以通过 `KPOP_SAM3D_PROJECT` 指定，无需重新安装。

单独运行：在本目录执行 `python -m motion_extractor <视频路径> --backend sam3d --output output/my_run`。配置好的 Windows Python 和 WSL 环境均为必需。

局部不可见的关节由模型推测，`joint_evidence` / `inferred_joints` 传给前端。空帧保留时间戳，不插值；不判断是否换人。详细规则见 [追踪与提速说明](SAM3D追踪与提速说明.md)。
