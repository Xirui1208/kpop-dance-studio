// MediaPipe Pose Landmarker runs locally. Lazy-load WASM only for actual extraction.
(() => {
  'use strict';

  // Both the full app and the project Pages site serve the same model files.
  const assetRoot = typeof document !== 'undefined' && document.currentScript?.dataset?.visionRoot || './vendor/vision/';
  const jointIds = {
    left_shoulder: 11,
    right_shoulder: 12,
    left_elbow: 13,
    right_elbow: 14,
    left_wrist: 15,
    right_wrist: 16,
    left_hip: 23,
    right_hip: 24,
    left_knee: 25,
    right_knee: 26,
    left_ankle: 27,
    right_ankle: 28
  };
  const names = ['hips', 'spine', 'neck', 'head', ...Object.keys(jointIds)];
  const average = (a, b) => a.map((n, i) => (n + b[i]) / 2);
  function readPose(result, aspect) {
    const points = result.worldLandmarks?.[0],
      screen = result.landmarks?.[0];
    if (!points || !screen || points.length < 29 || screen.length < 29) return null;
    const good = i => points[i] && [points[i].x, points[i].y, points[i].z].every(Number.isFinite) && screen[i] && (screen[i].visibility ?? 1) > .30 && screen[i].x > -.03 && screen[i].x < 1.03 && screen[i].y > -.03 && screen[i].y < 1.03;
    // A close-up may pass the 10/12 rule with two extrapolated ankles.
    if (![11, 12, 23, 24].every(good)) return null;
    if (![25, 26, 27, 28].every(good) ||
        [27, 28].some(i => screen[i].y > 1 || screen[i].y < 0) ||
        ![27, 28].some(i => (screen[i].visibility ?? 1) > .55)) {
      return {invalid_reason: 'legs_occluded_or_truncated'};
    }
    if (Object.values(jointIds).filter(good).length < 10) return null;
    const point = i => [points[i].x, -points[i].y, -points[i].z];
    const pose = {};
    for (const [name, id] of Object.entries(jointIds)) pose[name] = point(id);
    pose.hips = average(point(23), point(24));
    pose.neck = average(point(11), point(12));
    pose.spine = average(pose.hips, pose.neck);
    pose.head = average(point(7), point(8));
    if (!Object.values(pose).every(p => p.every(Number.isFinite))) return null;
    const xy = i => [screen[i].x, screen[i].y];
    const image = Object.fromEntries(Object.entries(jointIds).map(([k, i]) => [k, xy(i).map(v => Number(v.toFixed(5)))]));
    image.neck = average(image.left_shoulder, image.right_shoulder);
    image.head = average(xy(7), xy(8));
    const hips = average(image.left_hip, image.right_hip);
    const [x, y] = average(image.neck, hips);
    // Distances in units of video height, including in portrait recordings.
    const size = Math.hypot((hips[0] - image.neck[0]) * aspect, hips[1] - image.neck[1]);
    return {pose, image, x, y, size};
  }
  function follows(last, next, aspect, missed) {
    if (!next || next.invalid_reason) return false;
    if (!last) return true;
    const distance = Math.hypot((next.x - last.x) * aspect, next.y - last.y);
    return distance < last.size * (.48 + Math.min(missed, 5) * .07) + .015 &&
      next.size > last.size * .58 && next.size < last.size * 1.6;
  }
  function preferCenter(full, center, aspect) {
    if (!center || center.invalid_reason || Math.abs(center.x - .5) > .14) return false;
    if (!full || full.invalid_reason) return true;
    // A partly masked view of the same off-centre solo dancer is not a new subject.
    return Math.abs(full.x - center.x) * aspect > .45 * full.size &&
      center.size >= .8 * full.size && Math.abs(center.x - .5) + .08 < Math.abs(full.x - .5);
  }
  function focusFrame(ctx, mid, acquiring) {
    // Fade the sides only on the inference canvas. Keep the original coordinates,
    // aspect ratio and the complete video for playback and keyframe annotations.
    const {width, height} = ctx.canvas;
    const radius = Math.min(.44, (acquiring ? .13 : .165) * height / width);
    const fade = Math.min(.06, radius * .4);
    const gradient = ctx.createLinearGradient((mid - .5) * width, 0, (mid + .5) * width, 0);
    for (const side of [-1, 1]) {
      gradient.addColorStop(.5 + side * (radius - fade), 'rgba(99,99,99,0)');
      gradient.addColorStop(.5 + side * (radius + fade), 'rgba(99,99,99,.98)');
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  }
  function detect(model, canvas, time) {
    let result;
    try {
      result = model.detectForVideo(canvas, time);
      return readPose(result, canvas.width / canvas.height);
    } catch (error) {
      console.error(error);
      throw Error('本机动作识别中断。请使用较短的单人视频重试。');
    } finally {
      result?.close?.();
    }
  }
  function makeTrack(samples, fps) {
    const raw = samples.map(s => s?.pose);
    const observed = raw.filter(Boolean);
    if (observed.length < 2) throw Error('没有足够的全身动作。请使用光线充足、全身入镜的单人视频。');
    // Place the lowest ankle on the floor. Smooth only consecutive detections.
    const frames = raw.map((pose, i) => {
      const joints = {};
      if (pose) {
        const left = raw[i - 1] || pose,
          right = raw[i + 1] || pose;
        const height = p => Math.min(p.left_ankle[1], p.right_ankle[1]);
        const floor = .2 * height(left) + .6 * height(pose) + .2 * height(right);
        for (const k of names) {
          joints[k] = pose[k].map((v, j) => Number((.2 * left[k][j] + .6 * v + .2 * right[k][j] - (j === 1 ? floor : 0)).toFixed(6)));
        }
      }
      return {
        frame_idx: i,
        timestamp: i / fps,
        valid: !!pose,
        joints_3d: joints,
        invalid_reason: samples[i]?.invalid_reason
      };
    });
    return KpopMotion.parse({
      schema_version: 'stage4-motion-1.1',
      fps,
      duration: (frames.length - 1) / fps,
      joint_names: names,
      frames,
      metadata: {
        engine: 'MediaPipe Pose Landmarker Lite',
        video_time_offset_s: 0,
        image_landmarks: samples.map(s => s?.image ?? null)
      }
    });
  }
  function waitVideo(video, event, signal, trigger) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => end(Error('读取视频超时，请尝试 H.264 编码的 MP4。')), 18000);
      const fail = () => end(Error('当前浏览器无法解码该视频，请转换为 H.264 MP4。'));
      const cancel = () => end(Error('已停止分析'));
      const done = () => end();
      function end(error) {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        video.removeEventListener(event, done);
        video.removeEventListener('error', fail);
        if (error) reject(error);else resolve();
      }
      if (signal.aborted) return cancel();
      video.addEventListener(event, done);
      video.addEventListener('error', fail);
      signal.addEventListener('abort', cancel);
      try {
        trigger();
      } catch (e) {
        end(e);
      }
    });
  }
  async function createModel() {
    if (location.protocol === 'file:') throw Error('提取动作需要通过本地服务或网站打开。请按 README 启动项目，也可以直接导入已有动作。');
    try {
      const path = new URL(assetRoot, document.baseURI).href;
      const {FilesetResolver, PoseLandmarker} = await import(path + 'vision_bundle.mjs');
      const wasm = await FilesetResolver.forVisionTasks(path + 'wasm');
      return await PoseLandmarker.createFromOptions(wasm, {
        baseOptions: {
          modelAssetPath: path + 'pose_landmarker_lite.task',
          delegate: 'CPU'
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: .5,
        minPosePresenceConfidence: .5,
        minTrackingConfidence: .5
      });
    } catch (e) {
      console.error(e);
      throw Error('动作模型加载失败。请检查网络连接并重试，或在支持 WebAssembly 和 WebGL 的新版浏览器中打开。');
    }
  }
  async function analyze(file, signal, report) {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    let model, probe;
    try {
      report('读取视频…', 0);
      await waitVideo(video, 'loadeddata', signal, () => {
        video.src = url;
        video.load();
      });
      if (!Number.isFinite(video.duration) || video.duration < .3 || !video.videoWidth) throw Error('请选择时长至少 0.3 秒的有效视频。');
      if (video.duration > 120) throw Error('本机分析一次支持 120 秒，请先裁剪到需要练习的片段。');
      report('正在加载 MediaPipe，首次使用需下载约 15 MB…', null);
      model = await createModel();
      const count = Math.ceil(video.duration * 15),
        fps = count / video.duration;
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 854 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const ctx = canvas.getContext('2d', {
        alpha: false
      });
      if (!ctx) throw Error('无法读取视频画面，请关闭其他播放页面后重试。');
      const samples = [];
      const aspect = canvas.width / canvas.height;
      let last = null, missed = 0, focus = null;
      for (let i = 0; i < count; i++) {
        if (signal.aborted) throw Error('已停止分析');
        if (i) await waitVideo(video, 'seeked', signal, () => {
          video.currentTime = i / fps;
        });
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const time = Math.round(i * 1000 / fps);
        if (focus !== null) focusFrame(ctx, focus, false);
        let person = detect(model, canvas, time);
        const jumped = last && person?.pose && !follows(last, person, aspect, missed);
        const checkCenter = !last && (!person?.pose || Math.abs(person.x - .5) > .14);
        if (focus === null && (checkCenter || jumped)) {
          // Use independent VIDEO state so a lock on a background dancer cannot
          // bias the second look. Retain the full view for a lone dancer at the side.
          probe ??= await createModel();
          if (signal.aborted) throw Error('已停止分析');
          const mid = last?.x ?? .5;
          focusFrame(ctx, mid, true);
          const other = detect(probe, canvas, time);
          if (last ? follows(last, other, aspect, missed) : preferCenter(person, other, aspect)) {
            model.close();
            model = probe;
            probe = null;
            person = other;
            focus = mid;
          }
        }
        if (person?.pose && !follows(last, person, aspect, missed)) person = {invalid_reason: 'motion_jump'};
        if (person?.pose) {
          last = person;
          missed = 0;
          // Follow sustained lateral movement without chasing each shoulder sway.
          if (focus !== null && Math.abs(person.x - focus) * aspect > .06) focus += .3 * (person.x - focus);
          probe?.close();
          probe = null;
        } else missed++;
        samples.push(person);
        if (i % 3 === 0 || i + 1 === count) {
          report('正在提取动作 · ' + (i + 1) + ' / ' + count + ' 帧', 100 * (i + 1) / count);
        }
      }
      return makeTrack(samples, fps);
    } finally {
      probe?.close();
      model?.close();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    }
  }
  // Keep only the latest two successful tracks, never image data or filenames.
  const recent = new Map();
  async function track(file, signal, progress) {
    let key;
    if (window.crypto?.subtle && file.size <= 64 * 1024 * 1024) {
      const bytes = await file.arrayBuffer();
      key = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join('-');
      if (recent.has(key)) {
        progress('已找到本次会话的提取结果', 100);
        return recent.get(key);
      }
    }
    const data = await analyze(file, signal, progress);
    if (key && !signal.aborted) {
      recent.set(key, data);
      if (recent.size > 2) recent.delete(recent.keys().next().value);
    }
    return data;
  }
  async function run(files, signal, progress = () => {}) {
    if (![1, 2].includes(files?.length) || files.some(f => !f?.size)) {
      throw Error('请选择一段有效的舞蹈视频，或选择两段视频进行对照。');
    }
    const single = files.length === 1;
    // A cancelled load may finish later. Never update the next dialog's progress.
    const report = (msg, pct) => { if (!signal.aborted) progress(msg, pct); };
    const items = [];
    for (const [i, file] of files.entries()) {
      if (signal.aborted) throw Error('已停止分析');
      const prefix = single ? '' : i === 0 ? '参考视频 · ' : '练习视频 · ';
      const data = await track(file, signal, (msg, pct) => report(prefix + msg, pct == null ? null : (100 * i + pct) / files.length));
      if (signal.aborted) throw Error('已停止分析');
      items.unshift({
        video: file,
        data
      });
    }
    const session = KpopMotion.localSession(items);
    session.source = 'browser';
    return session;
  }
  window.KpopExtract = {
    run,
    clear: () => recent.clear()
  };
  if (typeof module !== 'undefined') module.exports = {readPose, preferCenter, follows, makeTrack};
})();
