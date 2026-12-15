# SAM3D 提取服务接入

服务部署后，组员只需点首页的「上传舞蹈视频」，选定文件即自动提取和回放。若已有组员提取的文件，可以直接导入同一次任务的标准化视频和 Stage4 动作。未连接服务、接口出错或提取失败时，页面不会切换到其他模型。

以下命令供已经安装组员 1 原始项目和完整推理环境的同学使用。

## 启动

Windows 提取机可以把包含 `motion_extractor/` 的原项目文件夹拖到仓库根目录的 `start-sam3d.cmd` 上。脚本优先使用该项目的 `.venv`，否则使用系统当前的 Python。使用其他环境时，请先激活原项目的 Python 环境，再从本仓库根目录运行以下命令，并把路径换成原项目目录。

```sh
python3 server/motion_server.py --port 8064 --mode sam3d --project "/path/to/project"
```

在运行上述命令的电脑上打开 [本机首页](http://127.0.0.1:8064/)。页面识别到本机服务启用 SAM3D 后，点「上传舞蹈视频」即可开始。此封装只监听本机，其他同学可以接收导出的两个文件后在各自电脑上导入。

## 公开网页接入

以下操作由维护服务和网站的同学完成一次。普通使用者无需进入「分析设置」。

1. 在组员原来的推理机器上运行 SAM3D。使用本仓库的 Python 封装给公开网页联调时，在上一条命令末尾加 `--allow-pages`。该选项仅允许 `https://xirui1208.github.io` 跨域请求提取相关接口，默认关闭。脚本仍只监听本机。
2. 在部署方管理的 HTTPS 网关上提供任务、结果和媒体接口。视频需支持字节范围请求。请由部署方限制访问和请求量，管理文件保留期限。跨域设置本身不提供访问控制，不要直接把本机调试端口暴露到公网。也可以使用组员已有的兼容接口。
3. 由网站维护者把实际 HTTPS 根地址填到 [sam3d.json](sam3d.json) 的 `service` 字段并发布到 main。只填写可公开的地址，不要填密钥、查询参数或本机地址。配置会随 GitHub Pages 公开。更新这个文件无需重新构建网页。保留空字符串即停用默认上传。
4. 等待 Pages 更新后，打开首页并确认接收地址，选一段新视频，核对任务返回的标准化视频、动作文件、缺失标记和时间轴。

「分析设置」里的手动地址仅在当前页生效。接口草案未强制健康检查。该端点返回 404 或 405 时，页面在提交时验证任务。服务明确返回 motion_jobs 为 false 或不匹配的 mode 时，页面会拒绝使用。

## 接口

| 请求 | 说明 |
| --- | --- |
| GET /api/health | 返回 status、service、mode、motion_jobs 和 coach_model |
| POST /api/motion-jobs | multipart/form-data，单个 video 字段。成功响应 202，返回 job_id 和任务状态。未启用 SAM3D 时返回 503 |
| GET /api/motion-jobs/{id} | 返回 job_id、mode、status 和完成后的 result 或失败的 error |
| GET /api/motion-jobs/{id}/files/normalized.mp4 | 标准化视频，支持 HEAD 和单段字节范围 |
| GET /api/motion-jobs/{id}/files/stage4_motion.json | 同一次任务输出的动作文件，时间单位为秒 |
| POST /api/coach | 独立可选接口，仅启用本机视觉模型后使用。JSON 含 image 字段的 JPEG Base64 和 measurement 量化观察，最长 2 MiB |

以下限制适用于本仓库的本机封装。单个视频请求整体不超过 64 MiB，允许 MP4、MOV、WebM、M4V、AVI、MKV。接口根据文件内容的 SHA-256 复用同一服务进程中的任务。任务状态依次为 queued、running、succeeded 或 failed。单工作线程串行提取，每个子进程上限 360 秒，前端总等待上限 15 分钟。停止等待会终止客户端轮询，后台任务可能继续运行。最多 32 项，完成一小时后的结果会在后续任务请求时清理，正常停止服务时清除临时目录。

`server/worker.py` 在外部项目根目录导入 `motion_extractor.sam3d.extract_motion`，传入视频路径、output_dir、preview=False 和 inference_batch_size=4。接口只发布标准化视频和 Stage4 动作文件，剔除来源绝对路径和外部网格地址。结果含 normalized_video_url、motion_url、fps、frame_count、valid_frame_count、missing_frame_count 和 duration_seconds。前端核对帧统计以及视频时长。

动作 JSON 必须提供 fps、duration、joint_names 和递增的 frames。帧记录含 frame_idx、timestamp、valid、joints_3d。有效帧至少提供 hips、spine、neck、head 及两侧肩、肘、腕、髋、膝、踝。坐标以米为单位，x 向画面右侧，y 向上，z 朝观察者。失跟帧保留原时间，valid 为 false，joints_3d 为空对象。

## 旧版可选接口（当前网页未调用）

`server/coach.py` 只与本机 127.0.0.1 的 11434 端口通信。启动时和每次推理前检查 Ollama 是否有已安装、支持图像的本地模型。使用 [Ollama Chat](https://docs.ollama.com/api/chat) 的结构化响应和[图像输入](https://docs.ollama.com/capabilities/vision)。成功返回 model、observation 和 cue。未配置、超时或输出不符合要求时保留原测量值，用户可以继续复盘。
