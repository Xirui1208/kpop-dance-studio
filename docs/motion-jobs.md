# SAM3D 提取服务接入

公开版和本机开发版均可通过「分析设置」对接组员的 SAM3D 服务。若已有组员提取的文件，可以直接导入同一次任务的标准化视频和 Stage4 动作。未连接服务、接口出错或提取失败时，页面不会切换到其他模型。

以下命令供已经安装组员 1 原始项目和完整推理环境的同学使用。

## 启动

在原项目使用的 Python 环境里，从本仓库根目录运行，最后一个参数替换为包含 `motion_extractor/` 的项目目录。

```sh
python3 server/motion_server.py --port 8064 --mode sam3d --project "/path/to/project"
```

在运行上述命令的电脑上打开 [本机首页](http://127.0.0.1:8064/)。页面识别到本机服务启用 SAM3D 后，可以从「单人练习」选择视频。此封装只监听本机，其他同学可以接收导出的两个文件后在各自电脑上导入。

## 公开网页接入

请提取端同学在具备原始推理环境的主机上运行任务接口，提供可访问的 HTTPS 服务根地址。公开网页的来源是 `https://xirui1208.github.io`，任务接口和动作 JSON 需允许该来源跨域访问。视频也要通过 HTTPS 提供，并支持字节范围请求以便拖动播放。部署方需自行管理访问权限、容量和文件清理。本机封装仅用于本机，不能将本机地址直接发给其他同学。

打开网页的「分析设置」，填写组员确认的服务根地址并点击「检测并启用」。只在当前页面保留地址。接口草案未强制健康检查，若该端点返回 404 或 405，页面标记地址待验证，在提交时核对任务。若服务明确返回 motion_jobs 为 false，页面会拒绝启用。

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
