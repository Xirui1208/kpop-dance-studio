// SAM3D jobs and the optional team comparison service.
(() => {
  function baseURL(value) {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('请输入有效的 HTTP(S) 服务地址。');
    return url.href.replace(/\/+$/, '');
  }
  async function json(url, options = {}) {
    const res = await fetch(url, options);
    if (!res.ok) {
      let message;
      try {
        const info = await res.json();
        message = info.error?.message || info.message || info.detail;
      } catch {}
      throw Object.assign(Error('HTTP ' + res.status + ' · ' + (typeof message === 'string' ? message : '分析服务请求失败。')), {
        status: res.status
      });
    }
    try {
      return await res.json();
    } catch {
      throw Error('服务响应不是有效的 JSON。');
    }
  }
  function validate(r, base) {
    const bad = () => {
      throw Error('分析结果格式异常，请按 README 核对时间轴、骨架与报告字段。');
    };
    if (!r || r.source && /^(?:mock|fixture|sample|demo|replay)$/i.test(r.source) || !Number.isFinite(r.duration_ms) || r.duration_ms <= 0) bad();
    const sourceUrl = s => {
      if (typeof s !== 'string' || !s) bad();
      const u = new URL(s, base + '/');
      if (!['http:', 'https:'].includes(u.protocol)) bad();
      return u.href;
    };
    const m = r.metrics;
    if (!m || !m.scores || !['total', 'pose', 'amplitude', 'rhythm'].every(k => Number.isFinite(m.scores[k]) && m.scores[k] >= 0 && m.scores[k] <= 100) || typeof m.mirrored !== 'boolean') bad();
    const timeline = (a, alignment = false) => Array.isArray(a) && a.every((v, i) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite) && v[0] >= 0 && v[0] <= r.duration_ms && v[1] >= 0 && (alignment || v[1] <= 100) && (!i || v[0] > a[i - 1][0] && (!alignment || v[1] >= a[i - 1][1])));
    if (!timeline(m.curve) || !m.curve.length || !Array.isArray(m.intervals)) bad();
    if (r.alignment && (!timeline(r.alignment, true) || r.alignment.length < 2 || r.alignment[0][0] !== 0 || r.alignment[r.alignment.length - 1][0] !== r.duration_ms)) bad();
    const ids = new Set();
    for (const i of m.intervals) {
      if (!i || typeof i.id !== 'string' || !i.id || ids.has(i.id) || !Number.isFinite(i.start_ms) || !Number.isFinite(i.end_ms) || i.start_ms < 0 || i.start_ms >= i.end_ms || i.end_ms > r.duration_ms || !Array.isArray(i.joints) || !i.joints.every(j => typeof j === 'string')) bad();
      ids.add(i.id);
    }
    if (!Array.isArray(r.report?.cards) || !r.report.cards.every(c => c && ids.has(c.interval_id) && ['title', 'observation', 'cue'].every(k => typeof c[k] === 'string'))) bad();
    const motion = r.motion ? {
      ...r.motion
    } : null;
    if (motion) for (const key of ['reference', 'user']) {
      const t = motion[key];
      if (Array.isArray(t?.joint_names)) {
        const clip = KpopMotion.parse(t);
        const endMs = key === 'reference' && r.alignment ? r.alignment[r.alignment.length - 1][1] : r.duration_ms;
        if ((clip.duration + 1 / clip.fps) * 1000 + 2 < endMs) bad();
        motion[key] = clip;
        continue;
      }
      if (!t || !Array.isArray(t.joints) || !t.joints.length || !t.joints.every(x => typeof x === 'string') || !Number.isFinite(t.fps) || t.fps <= 0 || !Array.isArray(t.frames) || !t.frames.length) bad();
      if (!t.frames.every(f => f === null || Array.isArray(f) && f.length === t.joints.length * 3 && f.every(x => x === null || Number.isFinite(x)))) bad();
    }
    return {
      duration_ms: r.duration_ms,
      alignment: r.alignment,
      report: r.report,
      metrics: m,
      motion,
      source: 'api',
      title: typeof r.title === 'string' ? r.title : '双视频分析',
      reference_url: sourceUrl(r.reference_url),
      user_url: sourceUrl(r.user_url),
      reference_webm_url: r.reference_webm_url ? sourceUrl(r.reference_webm_url) : null,
      user_webm_url: r.user_webm_url ? sourceUrl(r.user_webm_url) : null
    };
  }
  function wait(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason || Error('已取消'));
        return;
      }
      const stop = () => {
        clearTimeout(id);
        reject(signal.reason);
      };
      const id = setTimeout(() => {
        signal.removeEventListener('abort', stop);
        resolve();
      }, ms);
      signal.addEventListener('abort', stop, {
        once: true
      });
    });
  }
  async function analyze(base, files, goal, signal, progress) {
    const form = new FormData();
    form.append('reference_video', files[0]);
    form.append('user_video', files[1]);
    form.append('goal', goal);
    progress('正在上传双视频…', null);
    const created = await json(base + '/api/tasks', {
      method: 'POST',
      body: form,
      signal
    });
    if (typeof created.task_id !== 'string' || !created.task_id) throw Error('服务未返回有效的任务编号。');
    const path = base + '/api/tasks/' + encodeURIComponent(created.task_id);
    while (true) {
      const t = await json(path, {
        signal
      });
      if (t.status === 'succeeded') {
        progress('正在读取分析结果…', 100);
        return validate(await json(path + '/result', {
          signal
        }), base);
      }
      if (t.status === 'failed' || t.status === 'cancelled') throw Error(typeof t.message === 'string' ? t.message : '服务未能完成分析。');
      if (!['queued', 'processing', 'running'].includes(t.status)) throw Error('服务返回了未知的任务状态。');
      progress(t.message || (t.status === 'queued' ? '任务已排队…' : '正在分析动作…'), Number.isFinite(t.progress) ? Math.min(100, Math.max(0, t.progress)) : null);
      await wait(900, signal);
    }
  }
  // Module 1 returns a single normalized video and a timed Stage4 track, never scores.
  async function extract(base, file, signal, report, options = {}) {
    const form = new FormData();
    form.append('video', file);
    if (options.startSeconds) {
      if (!Number.isFinite(options.startSeconds) || options.startSeconds < 0) throw Error('开始时间须为非负秒数。');
      form.append('start_seconds', String(options.startSeconds));
    }
    const path = base + '/api/motion-jobs';
    report('正在上传舞蹈视频…');
    const created = await json(path, {
      method: 'POST',
      body: form,
      redirect: 'error',
      signal
    });
    if (typeof created.job_id !== 'string' || !created.job_id) throw Error('提取服务没有返回任务编号。');
    if (created.mode && created.mode !== 'sam3d') throw Error('该服务没有启用 SAM3D 提取。');
    return resume(base, created.job_id, signal, report);
  }
  async function resume(base, jobId, signal, report) {
    const path = base + '/api/motion-jobs';
    const created = {job_id:jobId};
    const statusURL = path + '/' + encodeURIComponent(created.job_id);
    const media = raw => {
      if (typeof raw !== 'string' || !raw.trim()) throw Error('提取结果缺少视频或动作地址。');
      const url = new URL(raw, base + '/');
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error('服务返回了无效的媒体地址。');
      return url.href;
    };
    for (;;) {
      const job = await json(statusURL, {
        signal
      });
      if (job.mode && job.mode !== 'sam3d') throw Error('该服务没有启用 SAM3D 提取。');
      if (job.job_id !== undefined && job.job_id !== created.job_id) throw Error('提取任务编号不一致。');
      if (job.status === 'failed') throw Error(job.error?.message || '动作提取失败。');
      if (job.status === 'succeeded') {
        const result = job.result;
        if (!result) throw Error('提取服务没有返回结果。');
        if (result.valid_frame_count === 0) throw Error('未提取到可靠动作，请更换全身可见的单人视频。');
        report('正在读取标准化视频和动作…');
        const url = media(result.normalized_video_url);
        const data = KpopMotion.parse(await json(media(result.motion_url), {
          signal
        }));
        checkEngine(data);
        const total = data.frames.length,
          valid = data.frames.filter(f => f.valid !== false).length;
        for (const [key, value] of Object.entries({
          frame_count: total,
          valid_frame_count: valid,
          missing_frame_count: total - valid,
          fps: data.fps
        })) {
          if (result[key] != null && result[key] !== value) throw Error('任务统计与动作文件不一致，请检查结果。');
        }
        if (result.duration_seconds != null) KpopMotion.checkDuration(data, result.duration_seconds);
        return KpopMotion.session({
          url,
          data
        }, null, 'extracted');
      }
      if (!['running', 'queued'].includes(job.status)) throw Error('未知的提取任务状态。');
      report(job.message || (job.status === 'queued' ? '任务已排队…' : '正在提取动作…'));
      await wait(1200, signal);
    }
  }
  // Stage4 1.3.0 exports can omit engine. Never infer a model from joint coordinates.
  function checkEngine(data) {
    const engine = data.metadata?.engine;
    if (engine && !/sam[ _-]?3d/i.test(engine)) throw Error('该动作文件标明了其他提取模型，请使用组员的 SAM3D 结果。');
  }
  async function sam3dHealth(base, signal) {
    let health;
    try {
      health = await json(base + '/api/health', {signal});
    } catch (error) {
      // /api/health is optional in the handoff. Verify the job on submission.
      if ([404, 405].includes(error.status)) return false;
      throw error;
    }
    if (health?.status !== 'ok' || health.motion_jobs === false || (health.mode && health.mode !== 'sam3d')) {
      throw Error('该地址未启用 SAM3D，请检查提取服务。');
    }
    return true;
  }
  // Only a repository-controlled file or our own local wrapper can set the default.
  // Never derive an upload destination from query parameters, fragments or local storage.
  async function defaultSAM3D(config, signal) {
    if (!['https:', 'http:'].includes(location.protocol)) return null;
    const opts = {signal, cache:'no-store', redirect:'error', mode:'same-origin'};
    if (config === 'docs/sam3d.json') {
      try {
        const h = await json('/api/health', opts);
        if (h.service === 'kpop' && h.status === 'ok' && h.mode === 'sam3d' && h.motion_jobs === true) {
          return {base: location.origin, checked:true};
        }
      } catch (err) {
        if (signal.aborted) throw err;
      }
    }
    const data = await json(config, opts);
    if (!data?.service) return null;
    if (typeof data.service !== 'string') throw Error('提取地址格式错误。');
    const base = baseURL(data.service);
    const local = ['127.0.0.1','localhost'].includes(location.hostname) && base === location.origin;
    if (!base.startsWith('https://') && !local) throw Error('提取服务需要 HTTPS 地址。');
    return {base, checked:await sam3dHealth(base, signal)};
  }
  async function extractClips(base, files, signal, report, options = {}) {
    if (!base || ![1, 2].includes(files?.length) || files.some(f => !f?.size)) {
      throw Error('请连接 SAM3D 服务并选择视频。');
    }
    if (files.length === 1) return extract(base, files[0], signal, report, options);
    const [reference, practice] = await Promise.all(files.map((file, i) =>
      extract(base, file, signal, msg => report((i ? '练习' : '参考') + ' · ' + msg))));
    const clip = session => ({url: session.user_url, data: session.motion.user});
    return KpopMotion.session(clip(practice), clip(reference), 'extracted');
  }
  // Single-video jobs are independent of the optional two-video service.
  function routeInput(input, pairEngine, samBase) {
    if (input === 'files') return 'files';
    if (input === 'extract') return samBase ? 'sam3d' : 'configure';
    if (input === 'pair' && pairEngine === 'sam3d') return samBase ? 'sam3d' : 'configure';
    if (input === 'pair' && pairEngine === 'team') return pairEngine;
    throw Error('未选择有效的处理方式。');
  }
  window.KpopAPI = {
    routeInput,
    checkEngine,
    extractClips,
    sam3dHealth,
    defaultSAM3D,
    baseURL,
    extract,
    resume,
    validate,
    analyze,
    health: (base, signal) => json(base + '/api/health', {
      signal
    })
  };
})();
