# 双视频动作比对

## SAM3D 双视频回放

公开网页和开发版都可对两段视频分别调用组员的 SAM3D 提取服务，也可导入两组已有的 Stage4 结果。播放器使用两条原始时间轴的共同区间，使用各自的时间戳和无效帧标记。播放时可手动切换视角和镜面显示。网页不进行动作配准或评分。

## 开发版的团队分析服务

如果组员提供了独立的双视频分析服务，可在本机开发版的「分析设置」里主动选择并连接。只显示服务返回的结果。外部服务需允许前端来源，并为视频提供字节范围请求。以下为本前端接受的接口，若后端字段不同请在 `api.js` 映射。

| 方法 | 输入与返回 |
| --- | --- |
| GET /api/health | status 为 ok |
| POST /api/tasks | multipart 字段 reference_video、user_video、goal。返回 task_id |
| GET /api/tasks/{id} | status 取 queued、running、processing、succeeded、failed、cancelled。可含 progress 和 message |
| GET /api/tasks/{id}/result | 返回下表中的对象 |

| 结果字段 | 含义 |
| --- | --- |
| title、duration_ms | 片名和练习时间轴的总毫秒数 |
| reference_url、user_url | 视频 URL。相对路径按分析服务地址解析 |
| motion.reference、motion.user | 两个 Stage4 JSON 对象，或包含 fps、joints 和扁平坐标 frames 的旧格式 |
| metrics.scores | total、pose、amplitude、rhythm 四个 0–100 数值 |
| metrics.mirrored | 练习片是否需要水平校正。已完成镜像校正的轨迹应关闭重复校正 |
| metrics.curve | 时间递增的毫秒和误差指数二元数组，服务端只发送有效点 |
| metrics.intervals | 每项含唯一 id、start_ms、end_ms、joints。区间左闭右开 |
| report.cards | 每项含 interval_id、title、observation 和 cue，必须对应已知片段 |
| alignment | 可选单调映射，每项为练习毫秒和参考毫秒，覆盖 0 至 duration_ms |
| metrics.joint_errors | 可选逐帧关节误差，按练习帧索引排列 |

本地导出的 comparison.json 仅保留时间映射、指标与建议。它不包含原片、访问地址和骨架轨迹，不能当作 Stage4 动作文件重新导入。
