// Media times are seconds inside Stage4. Only the host player uses milliseconds.
(() => {
  const name = key => ({
    pelvis: 'hips',
    chest: 'spine'
  })[key] || key.replace(/[A-Z]/g, x => '_' + x.toLowerCase());
  const core = ['hips', 'spine', 'neck', 'head', ...['left', 'right'].flatMap(side => ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle'].map(k => side + '_' + k))];
  const toOld = k => ({
    hips: 'pelvis',
    spine: 'chest'
  })[k] || k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
  function parse(input) {
    if (!input || !Array.isArray(input.frames) || !input.frames.length || !input.frames[0]?.joints_3d) throw Error('请选择 Stage4 导出的 stage4_motion.json，不能使用内部 motion_data.json。');
    if (Math.abs(input.frames[0].timestamp) > .001 || Math.abs(input.metadata?.video_time_offset_s || 0) > .001) throw Error('请选择与标准化视频零点对齐的动作文件。');
    if (!window.KpopStageRuntime) throw Error('未找到 Stage4 组件，请检查 vendor/stage4.js。');
    // Preserve every gap and use the built-in model, never a URL supplied by an imported file.
    const data = KpopStageRuntime.parseMotion(input);
    delete data.mesh_glb_url;
    if (data.metadata) delete data.metadata.source_video;
    if (!data.frames.some(f => f.valid !== false)) throw Error('未提取到可靠动作，请更换全身可见的单人视频。');
    return data;
  }
  function fromTrack(track, flip = false) {
    if (!track) return null;
    if (track.joint_names) {
      if (!flip || track.metadata?.unmirror_applied) return track;
      return {
        ...track,
        frames: track.frames.map(f => ({
          ...f,
          joints_3d: Object.fromEntries(Object.entries(f.joints_3d).map(([k, [x, y, z]]) => [k, [-x, y, z]]))
        }))
      };
    }
    const keys = track.joints.map(name);
    const frames = track.frames.map((row, i) => {
      const joints = {};
      if (row) keys.forEach((k, j) => {
        const p = row.slice(j * 3, j * 3 + 3);
        if (p.length === 3 && p.every(Number.isFinite)) {
          if (flip) p[0] *= -1;
          joints[k] = p;
        }
      });
      const valid = core.every(k => joints[k]);
      return {
        frame_idx: i,
        timestamp: i / track.fps,
        valid,
        joints_3d: valid ? joints : {}
      };
    });
    return {
      fps: track.fps,
      duration: (frames.length - 1) / track.fps,
      joint_names: keys,
      frames
    };
  }
  function at(track, seconds) {
    let lo = 0,
      hi = track.frames.length;
    while (lo < hi) {
      const mid = lo + hi >>> 1;
      if (track.frames[mid].timestamp <= seconds + 1e-8) lo = mid + 1;else hi = mid;
    }
    return track.frames[Math.max(0, lo - 1)];
  }
  function spans(track) {
    const segments = [];
    for (const f of track.frames) {
      const valid = f.valid !== false;
      let prev = segments[segments.length - 1];
      if (!prev || prev.valid !== valid) {
        if (prev) prev.end = f.timestamp;
        segments.push({
          start: f.timestamp,
          valid,
          count: 1
        });
      } else prev.count++;
    }
    segments[segments.length - 1].end = track.duration + 1 / track.fps;
    return segments;
  }
  function checkDuration(track, seconds) {
    if (!Number.isFinite(seconds) || Math.abs(track.duration + 1 / track.fps - seconds) > Math.max(.08, 1.25 / track.fps)) throw Error('视频和动作时长不匹配，请使用同一次提取的 normalized.mp4 和 stage4_motion.json。');
  }
  function heat(state) {
    const names = state.motionData?.user?.joints || state.motionData?.user?.joint_names || [];
    const scores = {};
    for (const [k, x] of Object.entries(state.jointErrorValues || {})) {
      const key = Array.isArray(state.jointErrorValues) ? names[k] : k;
      if (key && Number.isFinite(x)) scores[name(key)] = Math.min(1, Math.max(0, x));
    }
    for (const k of state.jointErrors) if (scores[name(k)] == null) scores[name(k)] = 1;
    return Object.keys(scores).length ? scores : undefined;
  }
  function session(clip, reference, source = 'import') {
    const inputs = reference ? [clip, reference] : [clip];
    const motion = {
      user: clip.data,
      reference: reference?.data || null
    };
    return {
      title: reference ? '双人动作对照' : '单人动作回放',
      id: source,
      source,
      motion,
      single: !reference,
      tracked: true,
      duration_ms: Math.round(1000 * Math.min(...inputs.map(p => p.data.duration + 1 / p.data.fps))),
      user_url: clip.url,
      reference_url: reference?.url,
      owned: inputs.filter(p => p.owned).map(p => p.url)
    };
  }
  async function localPair(video, json) {
    if (!video?.size || !json?.size) throw Error('每组需要标准化视频和对应的 Stage4 JSON。');
    let raw;
    try {
      raw = JSON.parse((await json.text()).replace(/^\uFEFF/, ''));
    } catch {
      throw Error('无法读取动作文件，请使用 UTF-8 编码的 JSON。');
    }
    return {
      data: parse(raw),
      video
    };
  }
  function localSession(pairs) {
    const clips = pairs.map(p => ({
      data: p.data,
      url: URL.createObjectURL(p.video),
      owned: true
    }));
    return session(clips[0], clips[1]);
  }
  window.KpopMotion = {
    parse,
    at,
    spans,
    checkDuration,
    fromTrack,
    heat,
    session,
    localPair,
    localSession,
    name,
    toOld
  };
})();
