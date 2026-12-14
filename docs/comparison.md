# 双视频动作比对

## 浏览器内计算

1. 导入已有结果或使用 SAM3D 服务时，直接使用 Stage4 的时间戳、坐标和缺失标记。本机 MediaPipe 按约 15 Hz 取样。最初只检测到侧边舞者或未找到全身时，额外检查画面中央，优先选择靠近中央且躯干大小相近或更大的舞者。后续检查躯干位置和大小是否连续。双膝和双踝须通过可见度检查，肩肘腕和髋膝踝至少十处有效。平滑只用相邻有效帧，缺帧不插值。该方法无法保证人在遮挡、换位后仍能被正确识别。
2. 以髋中心为原点，以左右腿骨段长度之和的平均值为尺度。使用躯干、头部、双侧上下臂和大腿小腿共十条骨段的方向、端点位置及伸展距离。
3. 分别评估原始方向、横向翻转、横向翻转并交换左右标签。若导入数据已标明 unmirror_applied，保持原方向。歧义时保留原方向。镜面观看仅影响显示。
4. 最多采样 1500 个位置。在受限窗口里执行 DTW，用方向差和时间偏移代价构造单调映射，平滑后用同一映射驱动参考视频与参考人偶。两段有效的匹配点才参加评分。
5. 姿态误差为各骨段方向夹角除以 90°，幅度误差为归一化伸展距离差除以 0.55，节奏误差为匹配时刻之差的绝对值除以 650 毫秒。各分量截断至 0–1，按有效点平均。相似度得分等于 100 乘以一减平均误差。综合误差权重分别为 55%、20%、25%。这些系数属于项目设计，尚未在独立标注集上校准。
6. 从达到阈值的误差峰中选择不重叠片段，最多五段。没有明显差异就不生成建议。误差曲线的空白表示缺少有效匹配。分段建议描述对应帧的关节角度、相对位置或时间差。在开发版点击「查看关键帧」可对照参考和练习视频，仅当使用双视频本机 MediaPipe 时提供截图入口，标注使用提取时保留的二维点。

## 外部团队服务

本仓库默认通过上述客户端算法完成评分。若使用团队服务，在分析设置里启用实际部署的地址，外部服务需允许前端来源，并为视频提供字节范围请求。以下为本前端接受的接口，若后端字段不同请在 `api.js` 映射。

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

本地导出的 comparison.json 仅保留时间映射、指标与建议。每个片段另有 peak_ms 和 reference_ms，曲线用 null 表示缺帧。它不包含原片、访问地址和骨架轨迹，不能当作 Stage4 动作文件重新导入。
