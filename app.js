(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const ref = $('ref-video'),
    user = $('user-video'),
    videos = [ref, user];
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const time = (ms, precise = true) => {
    ms = Math.max(0, Math.round(ms || 0));
    return String(Math.floor(ms / 60000)).padStart(2, '0') + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0') + (precise ? '.' + String(ms % 1000).padStart(3, '0') : '');
  };
  const short = ms => (ms / 1000).toFixed(2) + 's';
  const paths = {
    help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 4 2.8c-1 .4-1 1-1 2.2M12 17h.01',
    layers: 'M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
    sync: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm8 0v16',
    mirror: 'M12 2v20M8 5 2 18h6V5Zm8 0v13h6L16 5Z',
    down: 'm6 9 6 6 6-6',
    upload: 'M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
    monitor: 'M3 4h18v13H3zM8 21h8m-4-4v4',
    expand: 'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6',
    reset: 'M3 11a9 9 0 1 1 2.7 7M3 5v6h6',
    play: 'm7 4 13 8-13 8Z',
    pause: 'M8 4v16m8-16v16',
    repeat: 'm16 3 4 4-4 4M4 12V9a2 2 0 0 1 2-2h14M8 21l-4-4 4-4m12-1v3a2 2 0 0 1-2 2H4',
    activity: 'M2 13h5l3-9 4 16 3-9 2 2h3',
    sliders: 'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11M8 4v4m6 2v4m-8 2v4',
    spark: 'm12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5ZM20 2v4m-2-2h4',
    close: 'm5 5 14 14m0-14L5 19',
    film: 'M3 4h18v16H3zM7 4v16m10-16v16M3 9h4m10 0h4M3 15h4m10 0h4',
    arrow: 'm8 5 7 7-7 7'
  };
  function icon(k) {
    return '<svg class="lineicon" aria-hidden="true" viewBox="0 0 24 24" fill="' + (k === 'play' ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[k] + '"/></svg>';
  }
  document.querySelectorAll('[data-icon]').forEach(n => n.innerHTML = icon(n.dataset.icon));
  function node(tag, txt, cls) {
    const e = document.createElement(tag);
    if (txt != null) e.textContent = txt;
    if (cls) e.className = cls;
    return e;
  }
  function button(txt, fn, cls) {
    const b = node('button', txt, cls);
    b.type = 'button';
    b.onclick = fn;
    return b;
  }
  function empty(where, message) {
    where.replaceChildren(node('p', message, 'empty'));
  }
  let deck = window.KpopStageAdapter || window.KpopFallbackStage;
  let stage;
  try {
    stage = deck.mount($('stage'));
  } catch {
    deck = window.KpopFallbackStage;
    stage = deck.mount($('stage'));
  }
  const M = KpopMotion;
  let inputMode = 'pair';
  const localHost = ['localhost', '127.0.0.1'].includes(location.hostname);
  let s,
    ready = false,
    playing = false,
    t = 0,
    intervalId = null,
    repeat = false,
    layout = 'side',
    sound = 0,
    frame = 0,
    playSeq = 0,
    loadSeq = 0;
  let mediaAbort,
    task,
    toastTimer,
    apiBase = '',
    probeSeq = 0,
    lastProbe = '尚未连接',
    stageFault = '',
    taskState = '尚未提交',
    engine = 'sam3d',
    samBase = '',
    samStatus = '未连接，可导入结果';
  const defaultBase = localHost ? location.origin : '';
  apiBase = defaultBase;
  $('api-base').value = apiBase;
  const sources = {
    browser: '双视频 · MediaPipe',
    import: 'Stage4 导入',
    extracted: 'SAM3D 服务',
    local: '视频预览',
    api: '团队服务'
  };
  const engines = {
    browser: '本机 MediaPipe',
    sam3d: 'SAM3D',
    team: '团队服务'
  };
  // Importing a result never sends files. Service selections live in this page only.
  function engineInfo() {
    const value = $('engine').value;
    $('remote-options').hidden = value === 'browser';
    $('api-base').required = value !== 'browser';
    $('api-base').disabled = value === 'browser';
    $('save-mode').textContent = value === 'browser' ? '仅双视频使用本机分析' : '检测并启用';
    $('api-base').value = value === 'sam3d' ? samBase || defaultBase : engine === 'team' ? apiBase : '';
    $('engine-info').textContent = {
      browser: '仅双视频使用本机估算，结果可能受遮挡影响。单视频仍使用 SAM3D 或导入文件。',
      sam3d: '请填提取服务的根地址。单视频直接用返回的标准化视频和 Stage4 动作。双视频将分别提取后在本机比对。',
      team: '双视频发送至已部署的团队服务，使用其评分和报告。单视频仍使用 SAM3D 或导入文件。'
    }[value];
  }
  $('engine').onchange = engineInfo;
  engineInfo();
  // Match the media clock while playing. Explicit seeks also update the renderer while paused.
  stage.setClock?.(() => {
    const userTime = ready && (s?.single || playing) ? user.currentTime : t / 1000;
    return {
      userTime,
      refTime: mapRef(userTime * 1000).ms / 1000
    };
  });
  function stageLabels() {
    if (!s) return;
    const basic = $('stage').dataset.engine === '骨架兼容模式' || deck === KpopFallbackStage;
    $('camera').hidden = $('stage-style').hidden = basic || !s.motion;
    $('stage-mode').hidden = !!s.single || !s.motion;
    $('stage-reset').hidden = !s.motion;
    $('stage-title').textContent = basic ? '兼容骨架' : $('stage-style').textContent === '骨架' ? '3D 人体' : '3D 骨架';
    $('stage-legend').hidden = !s.motion;
    $('stage-legend').innerHTML = s.single ? basic ? '骨架兼容模式' : '跟随视频时间' : (basic ? '<i class="blue"></i>参考<i class="pink"></i>练习' : '<i class="cyan"></i>参考<i class="white"></i>练习') + (s.metrics ? '<i class="red"></i>偏差' : '');
  }
  $('stage').addEventListener('stagechange', () => {
    stageLabels();
    board();
  });
  function notice(msg) {
    clearTimeout(toastTimer);
    $('notice').textContent = msg;
    $('notice').hidden = false;
    toastTimer = setTimeout(() => $('notice').hidden = true, 3000);
  }
  function route() {
    const hash = location.hash.slice(1);
    const emptyReview = hash === 'review' && !s;
    const dest = emptyReview ? 'home' : ['review', 'home', 'integration'].includes(hash) ? hash : 'home';
    if (emptyReview) {
      history.replaceState(null, '', '#home');
      if (!dialog.open) $('open-upload').click();
    }
    for (const id of ['review', 'home', 'integration']) $(id).hidden = id !== dest;
    document.querySelectorAll('nav a').forEach(a => {
      if (a.hash === '#' + dest) a.setAttribute('aria-current', 'page');else a.removeAttribute('aria-current');
    });
    stage.suspend?.(dest !== 'review');
    if (dest !== 'review') {
      document.querySelector('.player').classList.remove('expanded-player');
      pause();
    } else {
      renderTime(t);
      stageLabels();
    }
    if (dest === 'integration') board();
    window.scrollTo(0, 0);
  }
  function mapRef(ms) {
    const a = s?.alignment;
    if (!a?.length) return {
      ms,
      rate: 1
    };
    let lo = 0,
      hi = a.length - 1;
    while (lo + 1 < hi) {
      const m = lo + hi >> 1;
      if (a[m][0] <= ms) lo = m;else hi = m;
    }
    const slope = (a[hi][1] - a[lo][1]) / (a[hi][0] - a[lo][0]);
    return {
      ms: a[lo][1] + (ms - a[lo][0]) * slope,
      rate: slope
    };
  }
  function poseTime(ms) {
    const group = s.metrics?.intervals.find(i => ms >= i.start_ms && ms < i.end_ms);
    const validPair = !s.renderMotion || M.at(s.motion.user, ms / 1000).valid !== false && M.at(s.motion.reference, mapRef(ms).ms / 1000).valid !== false;
    const state = {
      motionData: s.renderMotion || s.motion,
      currentTimeMs: ms,
      referenceTimeMs: mapRef(ms).ms,
      jointErrors: validPair ? group?.joints || [] : [],
      jointErrorValues: validPair && s.metrics?.joint_errors?.[Math.floor(ms * (s.motion?.user?.fps || 0) / 1000)] || null,
      normalizedMirror: !s.renderMotion && !!s.metrics?.mirrored,
      mirror: $('mirror').checked,
      layout
    };
    try {
      stage.update(state);
    } catch {
      if (deck !== KpopFallbackStage) {
        try {
          stage.destroy?.();
        } catch {}
        deck = KpopFallbackStage;
        stage = deck.mount($('stage'));
        stageFault = '外接组件出错，已切换内置视口';
        stage.update(state);
        notice(stageFault);
      }
    }
  }
  function renderTime(ms) {
    if (!s) return;
    t = clamp(ms, 0, s.duration_ms || 0);
    $('scrub').style.setProperty('--played', (s.duration_ms ? 100 * t / s.duration_ms : 0) + '%');
    $('clock').textContent = time(t);
    $('scrub').value = t;
    $('ref-time').textContent = (mapRef(t).ms / 1000).toFixed(3) + ' s';
    $('user-time').textContent = (t / 1000).toFixed(3) + ' s';
    const head = $('playhead');
    if (head) {
      const x = 32 + 564 * t / s.duration_ms;
      head.setAttribute('x1', x);
      head.setAttribute('x2', x);
    }
    poseTime(t);
    if (s.tracked && !s.metrics) {
      const frame = M.at(s.motion.user, t / 1000);
      const lost = frame.valid === false;
      const reason = {
        confirming_identity: '正在确认舞者',
        lost_timeout: '跟踪超时',
        legs_occluded_or_truncated: '腿部被遮挡或出画',
        appearance_mismatch: '舞者外观不匹配',
        motion_jump: '动作位置突变'
      }[frame.invalid_reason];
      $('frame-readout').textContent = '第 ' + (frame.frame_idx + 1) + ' 帧 · ' + (lost ? (reason || '跟踪中断') + '，人体隐藏' : '动作有效');
      $('step-back').disabled = !ready || frame === s.motion.user.frames[0];
      $('step-next').disabled = !ready || frame === s.motion.user.frames.at(-1);
      $('frame-readout').classList.toggle('missing', lost);
      const cursor = $('tracking-head');
      if (cursor) cursor.style.left = 'calc(' + Math.min(100, t / s.duration_ms * 100) + '% - 1px)';
    }
  }
  function playUI() {
    const b = $('play');
    b.innerHTML = icon(playing ? 'pause' : 'play');
    b.setAttribute('aria-label', playing ? '暂停' : '播放');
  }
  function pause() {
    playSeq++;
    playing = false;
    cancelAnimationFrame(frame);
    videos.forEach(v => v.pause());
    playUI();
  }
  function mediaTime(v, ms) {
    return clamp(ms / 1000, 0, Number.isFinite(v.duration) ? v.duration : 1e9);
  }
  function setCurrent(v, ms) {
    const target = mediaTime(v, ms);
    if (v.readyState >= 1 && Math.abs(v.currentTime - target) > .0001) v.currentTime = target;
  }
  function seek(ms) {
    if (!s) return;
    ms = clamp(ms, 0, s.duration_ms);
    if (!s.single) setCurrent(ref, mapRef(ms).ms);
    setCurrent(user, ms);
    renderTime(ms);
  }
  function selectInterval(id) {
    if (!ready) return;
    pause();
    const i = s.metrics?.intervals.find(x => x.id === id);
    intervalId = i?.id || null;
    markIntervals();
    if (i) {
      seek(i.start_ms);
      $('player-status').textContent = '已定位 ' + short(i.start_ms) + ' – ' + short(i.end_ms) + '，播放可回看此片段。';
    }
  }
  function clearSelection() {
    intervalId = null;
    markIntervals();
    if (ready) $('player-status').textContent = s.compareError || '';
  }
  function markIntervals() {
    for (const el of document.querySelectorAll('[data-focus-id]')) el.setAttribute('aria-pressed', String(el.dataset.focusId === intervalId));
  }
  function level() {
    return Number($('speed').value);
  }
  function alignRef(ms, force = false) {
    if (s.single) return;
    const target = mapRef(ms),
      delta = mediaTime(ref, target.ms) - ref.currentTime;
    if (force || !ref.seeking && Math.abs(delta) > .050) setCurrent(ref, target.ms);
    if (target.rate === 0 || target.ms >= ref.duration * 1000) {
      ref.pause();
      return;
    }
    const rate = clamp(level() * target.rate, .0625, 16);
    if (Math.abs(ref.playbackRate - rate) > .001) ref.playbackRate = rate;
    if (playing && ref.paused && (force || !ref.seeking)) ref.play().catch(() => {});
  }
  function tick() {
    if (!playing) return;
    const pos = Math.min(user.currentTime * 1000, s.duration_ms),
      active = s.metrics?.intervals.find(x => x.id === intervalId),
      end = active?.end_ms ?? s.duration_ms;
    if (pos >= end || user.ended) {
      pause();
      seek(end);
      if (repeat) {
        seek(active?.start_ms || 0);
        start();
      }
      return;
    }
    alignRef(pos);
    renderTime(pos);
    frame = requestAnimationFrame(tick);
  }
  async function start() {
    if (!ready || playing) return;
    const active = s.metrics?.intervals.find(x => x.id === intervalId);
    if (t >= (active?.end_ms ?? s.duration_ms) - 1 || active && t < active.start_ms) seek(active?.start_ms || 0);
    const seq = ++playSeq;
    playing = true;
    playUI();
    user.playbackRate = level();
    alignRef(t, true);
    try {
      await user.play();
      if (seq === playSeq) tick();
    } catch {
      if (seq === playSeq) {
        pause();
        $('player-status').textContent = '播放失败，请重新选择兼容的视频文件。';
      }
    }
  }
  function controls(on) {
    for (const id of ['play', 'scrub', 'speed', 'repeat', 'sound']) $(id).disabled = !on;
  }
  function loadVideo(v, url, poster, signal, webm) {
    return new Promise((resolve, reject) => {
      let timer,
        alternative = webm;
      const clean = () => {
        clearTimeout(timer);
        v.removeEventListener('loadeddata', done);
        v.removeEventListener('error', fail);
        signal.removeEventListener('abort', aborted);
      };
      const done = () => {
        clean();
        Number.isFinite(v.duration) && v.duration > 0 ? resolve(v.duration) : reject(Error('视频没有有效时长。'));
      };
      const fail = () => {
        if (alternative && !signal.aborted) {
          v.src = alternative;
          alternative = null;
          v.addEventListener('error', fail, {
            once: true
          });
          v.load();
          return;
        }
        clean();
        reject(Error('浏览器无法读取此视频。请使用兼容的 H.264 MP4 或 WebM，并检查媒体链接。'));
      };
      const aborted = () => {
        clean();
        reject(Error('已切换会话'));
      };
      v.addEventListener('loadeddata', done, {
        once: true
      });
      v.addEventListener('error', fail, {
        once: true
      });
      signal.addEventListener('abort', aborted, {
        once: true
      });
      timer = setTimeout(() => {
        clean();
        reject(Error('视频读取超时，请检查文件或服务后重试。'));
      }, 18000);
      v.poster = poster || '';
      if (alternative && !v.canPlayType('video/mp4; codecs="avc1.42E01E"') && v.canPlayType('video/webm; codecs="vp9"')) {
        v.src = alternative;
        alternative = null;
      } else v.src = url;
      v.load();
    });
  }
  async function loadSession(next) {
    const seq = ++loadSeq;
    mediaAbort?.abort();
    mediaAbort = new AbortController();
    const signal = mediaAbort.signal;
    pause();
    const old = s;
    s = next;
    $('stepper').hidden = true;
    $('exports').hidden = true;
    $('exports').open = false;
    $('export-links').replaceChildren();
    stage.suspend?.($('review').hidden);
    ready = false;
    t = 0;
    intervalId = null;
    repeat = false;
    layout = 'side';
    document.querySelector('.check').classList.remove('active');
    $('stage-mode').textContent = '叠加';
    $('review').classList.toggle('solo', !!s.single);
    $('ref-view').hidden = !!s.single;
    $('user-label').textContent = s.single ? s.source === 'extracted' || s.motion?.user.metadata?.video === 'normalized.mp4' ? '标准化视频' : '舞蹈视频' : '练习视频';
    $('view-title').textContent = s.single ? '视频与人体' : '同步对照';
    $('stage-style').textContent = '骨架';
    $('camera').value = 'front';
    const tracking = s.tracked && !s.metrics;
    $('motion-panel').hidden = !tracking;
    $('compare-panel').hidden = !!tracking;
    $('chart-title').textContent = tracking ? '跟踪时间轴' : '动作误差';
    $('chart-hint').innerHTML = tracking ? '紫色有效 · 灰色缺失' : '<i class="red"></i>点击红区定位';
    $('chart-hint').hidden = !tracking && !s.metrics?.intervals?.length;
    sound = 0;
    $('sound').textContent = '静音';
    videos.forEach(v => v.muted = true);
    stage.setStyle?.('mannequin');
    stage.setLayout?.('side');
    stage.reset?.();
    $('mirror').checked = false;
    videos.forEach(v => v.classList.remove('mirrored'));
    $('repeat').setAttribute('aria-pressed', 'false');
    $('speed').value = '1';
    $('session-title').textContent = s.title;
    $('source-tag').textContent = sources[s.source];
    if (s.source === 'import' && /mediapipe/i.test(s.motion.user.metadata?.engine || '')) {
      $('source-tag').textContent = 'MediaPipe 文件';
    }
    $('source-tag').className = 'chip';
    $('player-status').textContent = '正在加载视频…';
    controls(false);
    drawResult();
    renderTime(0);
    stageLabels();
    if (s.single) {
      ref.removeAttribute('src');
      ref.removeAttribute('poster');
      ref.load();
    }
    const loads = Promise.all([s.single ? Infinity : loadVideo(ref, s.reference_url, s.refPoster, signal, s.reference_webm_url), loadVideo(user, s.user_url, s.userPoster, signal, s.user_webm_url)]);
    old?.exports?.forEach(u => URL.revokeObjectURL(u));
    if (old?.owned) old.owned.forEach(u => URL.revokeObjectURL(u));
    try {
      const [rd, ud] = await loads;
      if (seq !== loadSeq) return false;
      const original = s.duration_ms;
      if (s.tracked) {
        M.checkDuration(s.motion.user, ud);
        if (!s.single) M.checkDuration(s.motion.reference, rd);
      }
      if (s.source === 'api' && (s.duration_ms > ud * 1000 + 65 || (s.alignment?.slice(-1)[0]?.[1] ?? s.duration_ms) > rd * 1000 + 65)) throw Error('分析时间轴超过媒体时长，请检查视频和对齐映射。');
      s.duration_ms = Math.min(s.duration_ms || Infinity, Math.round(ud * 1000), s.alignment ? Infinity : Math.round(rd * 1000));
      if (s.tracked && !s.single) {
        try {
          Object.assign(s, KpopCompare.compare(s.motion.reference, s.motion.user));
          s.duration_ms = Math.min(s.duration_ms, Math.round(ud * 1000));
          $('motion-panel').hidden = true;
          $('compare-panel').hidden = false;
          $('chart-title').textContent = '动作误差';
          $('chart-hint').hidden = !s.metrics.intervals.length;
          $('chart-hint').innerHTML = '<i class="red"></i>点击红区定位';
          if (s.metrics.mirrored) user.classList.add('mirrored');
        } catch (err) {
          s.compareError = err.message;
          console.warn(err);
        }
      }
      if (original !== s.duration_ms || s.tracked) drawResult();
      setupExports();
      $('stepper').hidden = !s.single || !s.tracked;
      ready = true;
      controls(true);
      $('player-status').textContent = '';
      const first = s.tracked && s.motion.user.frames.find(f => f.valid !== false);
      // Skip initial identity-acquisition gaps without removing frames or changing timestamps.
      const initial = first ? Math.ceil(first.timestamp * 1000) : 0;
      seek(initial);
      $('player-status').textContent = s.compareError || '';
      updateMeta();
      board();
      return true;
    } catch (e) {
      if (seq !== loadSeq) return false;
      mediaAbort.abort();
      $('player-status').textContent = e.message;
      $('exports').hidden = true;
      $('scores').replaceChildren();
      $('reports').replaceChildren();
      $('chart').replaceChildren();
      $('intervals').replaceChildren();
      if (s.tracked || s.metrics) {
        s.metrics = null;
        s.renderMotion = null;
        stage.suspend?.(true);
        stage.update({
          motionData: null,
          currentTimeMs: 0,
          layout: 'side'
        });
        $('stage').textContent = '请重新选择配套文件';
        s.motion = null;
        s.owned?.forEach(u => URL.revokeObjectURL(u));
        s.owned = [];
        s.tracked = false;
        $('motion-panel').hidden = true;
        $('chart').replaceChildren();
        $('intervals').replaceChildren();
        $('stage-legend').hidden = true;
      }
      updateMeta();
      board();
      return false;
    }
  }
  function updateMeta() {
    const type = s.tracked ? s.single ? '单人跟踪' : s.metrics ? '双人对照 · 动作已对齐' : '双人同步播放' : s.source === 'local' ? '双视频预览' : s.source === 'api' ? '服务分析' : '等待视频';
    $('session-meta').textContent = type + '  /  ' + (s.duration_ms ? (s.duration_ms / 1000).toFixed(2) + ' 秒' : '待读取') + (s.metrics?.mirrored ? '  /  已识别镜像' : '');
    $('duration').textContent = time(s.duration_ms, !!s.tracked);
    $('scrub').max = s.duration_ms || 1;
  }
  function svgNode(tag, attrs, txt) {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (txt != null) e.textContent = txt;
    return e;
  }
  function motionSummary() {
    const track = s.motion.user;
    const fragments = M.spans(track);
    const valid = track.frames.filter(f => f.valid !== false).length;
    const total = track.frames.length;
    const pct = 100 * valid / total;
    $('motion-fps').textContent = Number(track.fps.toFixed(2)) + ' FPS';
    const head = node('div', null, 'tracking-count');
    head.append(node('strong', pct.toFixed(1) + '%'), node('span', '跟踪覆盖率'));
    const line = node('div', null, 'coverage-track'),
      fill = node('i');
    fill.style.width = pct + '%';
    line.append(fill);
    const info = node('div', valid + ' 帧有效 · ' + (total - valid) + ' 帧缺失 · 共 ' + total + ' 帧', 'coverage-info');
    $('motion-stats').replaceChildren(head, line, info);
    function locate(sec) {
      if (!ready) return;
      pause();
      clearSelection();
      seek(sec * 1000);
    }
    const bar = node('div', null, 'tracking-strip');
    const duration = s.duration_ms / 1000;
    for (const span of fragments) {
      if (span.start >= duration) break;
      const end = Math.min(span.end, duration);
      const b = button('', e => {
        const r = b.getBoundingClientRect();
        const sec = e.detail ? span.start + (end - span.start) * (e.clientX - r.left) / Math.max(1, r.width) : span.start;
        locate(sec);
      }, span.valid ? 'available' : 'gap');
      b.style.width = (end - span.start) * 100 / duration + '%';
      b.title = (span.valid ? '有效' : '跟踪中断') + ' ' + span.start.toFixed(2) + ' – ' + end.toFixed(2) + ' 秒';
      b.setAttribute('aria-label', b.title);
      bar.append(b);
    }
    const headLine = node('i');
    headLine.id = 'tracking-head';
    bar.append(headLine);
    const ticks = node('div', null, 'tracking-labels');
    for (let i = 0; i <= 4; i++) ticks.append(node('span', (duration * i / 4).toFixed(2) + ' s'));
    $('chart').append(bar, ticks);
    const cues = $('motion-cues');
    cues.replaceChildren();
    function cue(sec, title, hint) {
      const b = button('', () => locate(sec));
      b.append(node('span', sec.toFixed(2) + 's'), node('b', title), node('small', hint));
      cues.append(b);
    }
    for (const f of fragments.filter(x => x.start < duration).slice(0, 5)) {
      cue(Math.min(duration, f.start + .25 / track.fps), f.valid ? '跟踪有效' : '跟踪中断', f.count + ' 帧 · ' + (f.valid ? '可以换角度观察动作。' : '暂时隐藏人体，不填补动作。'));
    }
    cues.append(node('p', s.single ? '覆盖率指动作文件中有效帧的比例。缺失帧按原始时间保留，人体暂时隐藏。' : s.compareError || '时间轴显示练习侧跟踪情况。'));
  }
  function chart() {
    const container = $('chart'),
      chips = $('intervals');
    container.replaceChildren();
    chips.replaceChildren();
    if (s.tracked && !s.metrics) return motionSummary();
    if (!s.metrics) {
      empty(container, '提交分析后可查看误差曲线和重点片段。');
      return;
    }
    const svg = svgNode('svg', {
        viewBox: '0 0 612 116',
        preserveAspectRatio: 'none',
        role: 'group',
        'aria-label': '动作误差指数，范围 0 至 100'
      }),
      x = ms => 32 + 564 * ms / s.duration_ms,
      y = v => 88 - v * .74;
    for (const val of [0, 50, 100]) {
      svg.append(svgNode('line', {
        x1: 32,
        x2: 596,
        y1: y(val),
        y2: y(val),
        stroke: '#383643',
        'stroke-dasharray': val ? '3 4' : 'none'
      }), svgNode('text', {
        x: 0,
        y: y(val) + 3
      }, val));
    }
    for (const i of s.metrics.intervals) {
      const group = svgNode('rect', {
        x: x(i.start_ms),
        width: Math.max(1, x(i.end_ms) - x(i.start_ms)),
        y: 10,
        height: 79,
        fill: '#542e3a',
        'data-interval': i.id
      });
      svg.append(group);
      const b = button(short(i.start_ms) + ' – ' + short(i.end_ms), () => selectInterval(i.id));
      b.dataset.focusId = i.id;
      b.setAttribute('aria-label', '定位至 ' + b.textContent);
      chips.append(b);
    }
    let line = '',
      drawing = false;
    for (const [ms, v] of s.metrics.curve) {
      if (!Number.isFinite(v)) {
        drawing = false;
        continue;
      }
      line += (drawing ? ' L' : ' M') + x(ms) + ' ' + y(v);
      drawing = true;
    }
    svg.append(svgNode('path', {
      d: line,
      fill: 'none',
      stroke: '#cbaaff',
      'stroke-width': 2,
      'vector-effect': 'non-scaling-stroke',
      'pointer-events': 'none'
    }));
    for (let n = 0; n < 5; n++) {
      const ms = s.duration_ms * n / 4;
      svg.append(svgNode('text', {
        x: x(ms),
        y: 109,
        'text-anchor': n === 4 ? 'end' : n === 0 ? 'start' : 'middle'
      }, (ms / 1000).toFixed(ms % 1000 ? 1 : 0) + 's'));
    }
    svg.append(svgNode('line', {
      id: 'playhead',
      x1: x(t),
      x2: x(t),
      y1: 6,
      y2: 91,
      stroke: '#f8f5ff',
      'stroke-width': 1.5,
      'pointer-events': 'none'
    }));
    svg.onclick = e => {
      if (!ready) return;
      const bounds = svg.getBoundingClientRect(),
        ms = clamp(((e.clientX - bounds.left) * 612 / bounds.width - 32) / 564 * s.duration_ms, 0, s.duration_ms);
      const hit = s.metrics.intervals.find(i => ms >= i.start_ms && ms < i.end_ms);
      if (hit) selectInterval(hit.id);else {
        pause();
        clearSelection();
        seek(ms);
      }
    };
    container.append(svg);
  }
  function drawResult() {
    updateMeta();
    chart();
    const rep = $('reports'),
      scores = $('scores');
    rep.replaceChildren();
    scores.replaceChildren();
    $('report-source').textContent = s.source === 'api' ? '服务报告' : s.metrics ? '关节与时间差' : '待分析';
    $('score-origin').textContent = s.source === 'api' ? '服务评分' : s.metrics ? '动作相似度' : '';
    if (!s.metrics) {
      empty(rep, '选择双视频对照并开始分析后，可查看分段建议。');
      empty(scores, '等待动作比对结果。');
      return;
    }
    const grid = node('div', null, 'scoregrid'),
      o = node('div', null, 'overall');
    o.style.setProperty('--score', s.metrics.scores.total + '%');
    o.setAttribute('aria-label', '总分 ' + s.metrics.scores.total + ' 分，满分 100 分');
    o.append(node('strong', s.metrics.scores.total), node('small', '分'));
    grid.append(o);
    for (const [k, label] of [['pose', '姿态'], ['amplitude', '幅度'], ['rhythm', '节奏']]) {
      const m = node('div', null, 'measure'),
        track = node('div', null, 'track'),
        bar = node('i');
      bar.style.width = s.metrics.scores[k] + '%';
      track.append(bar);
      m.append(node('span', label), node('b', s.metrics.scores[k]), track);
      grid.append(m);
    }
    scores.append(grid);
    if (Number.isFinite(s.metrics.coverage)) scores.append(node('p', '有效对照覆盖 ' + (s.metrics.coverage * 100).toFixed(1) + '% · 缺失片段不计分', 'coverage'));
    if (!s.report?.cards?.length) {
      empty(rep, s.metrics.intervals.length ? '服务未返回教练建议，可从误差红区定位。' : '本次对照没有标记重点误差区间。');
      return;
    }
    for (const card of s.report.cards) {
      const i = s.metrics.intervals.find(x => x.id === card.interval_id);
      if (!i) continue;
      const b = button('', () => selectInterval(i.id), 'diagnosis'),
        body = node('div'),
        stamp = node('span', short(i.start_ms) + ' – ' + short(i.end_ms), 'stamp');
      body.append(stamp, node('h3', card.title), node('p', card.observation), node('p', card.cue, 'cue'));
      b.append(body);
      b.insertAdjacentHTML('beforeend', icon('arrow'));
      b.dataset.focusId = i.id;
      b.setAttribute('aria-pressed', 'false');
      rep.append(b);
      if (s.source === 'browser' && Number.isFinite(i.peak_ms)) {
        rep.append(button('查看关键帧', () => {
          pause();
          KpopKeyframe.show(s, i, card);
        }, 'keyframe-link'));
      }
    }
  }
  function setupExports() {
    const list = $('export-links');
    for (const u of s.exports || []) URL.revokeObjectURL(u);
    s.exports = [];
    list.replaceChildren();
    const add = (title, name, data) => {
      const link = node('a', title);
      if (typeof data === 'string') link.href = data;else {
        link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], {
          type: 'application/json'
        }));
        s.exports.push(link.href);
      }
      link.download = name;
      link.onclick = () => $('exports').open = false;
      list.append(link);
    };
    if (s.tracked) {
      add(s.single ? '动作 JSON' : '练习动作 JSON', 'stage4_motion.json', s.motion.user);
      if (!s.single) add('参考动作 JSON', 'reference_stage4_motion.json', s.motion.reference);
      if (s.source === 'extracted') {
        add('练习标准化视频', 'normalized.mp4', s.user_url);
        if (!s.single) add('参考标准化视频', 'reference_normalized.mp4', s.reference_url);
      }
    }
    if (s.metrics) add('比对报告 JSON', 'comparison.json', {
      duration_ms: s.duration_ms,
      alignment: s.alignment,
      metrics: s.metrics,
      report: s.report
    });
    $('exports').hidden = !list.childElementCount;
  }
  document.addEventListener('coach-update', () => {
    if (s?.metrics) setupExports();
  });
  $('clear-session').onclick = () => {
    pause();
    ++loadSeq;
    mediaAbort?.abort();
    stage.suspend?.(true);
    if (deck !== KpopFallbackStage) stage.destroy?.();else stage.update({
      motionData: null,
      currentTimeMs: 0,
      layout: 'side'
    });
    s?.exports?.forEach(u => URL.revokeObjectURL(u));
    s?.owned?.forEach(u => URL.revokeObjectURL(u));
    s = null;
    ready = false;
    KpopExtract.clear();
    for (const v of videos) {
      v.removeAttribute('src');
      v.load();
    }
    $('upload-form').reset();
    for (const f of dialog.querySelectorAll('input[type=file],input[type=checkbox]')) f.onchange?.();
    for (const id of ['scores', 'reports', 'motion-cues', 'motion-stats', 'frame-readout', 'chart', 'intervals', 'export-links', 'session-title', 'session-meta']) $(id).replaceChildren();
    taskState = '尚未提交';
    location.hash = 'home';
    board();
    notice('本页练习已清空');
  };
  function board() {
    const b = $('board-status');
    b.replaceChildren();
    const rows = [['单视频 · SAM3D', samStatus], ['双视频', engines[engine]], ['数据来源', s ? sources[s.source] : '尚未选择视频'], ['视频状态', ready ? '已就绪' : s ? '未就绪' : '等待导入'], ['3D 组件', s?.motion ? stageFault || $('stage').dataset.engine || '等待渲染' : '等待动作数据'], ['动作比对', s?.metrics ? s.metrics.intervals.length + ' 个标记区间' : '暂无评分'], ['分析任务', taskState], ['双视频连接', engine === 'browser' ? '本机处理' : engine === 'sam3d' ? samStatus : lastProbe]];
    for (const [k, v] of rows) {
      const row = node('div');
      row.append(node('dt', k), node('dd', v));
      b.append(row);
    }
  }
  $('refresh-status').onclick = () => {
    board();
    notice('已刷新会话状态');
  };
  $('api-form').onsubmit = async e => {
    e.preventDefault();
    const selection = $('engine').value;
    if (selection === 'browser') {
      probeSeq++;
      engine = selection;
      $('api-status').textContent = '已启用双视频本机分析。单视频设置保持不变。';
      $('privacy').textContent = '单视频 · SAM3D 或导入结果　双视频 · 本机分析';
      board();
      return;
    }
    let base;
    try {
      base = KpopAPI.baseURL($('api-base').value);
    } catch {
      $('api-status').textContent = '请填写有效的 HTTP 或 HTTPS 服务地址。';
      return;
    }
    const probeController = new AbortController(),
      probeTimeout = setTimeout(() => probeController.abort(), 5000);
    const seq = ++probeSeq;
    lastProbe = '检测中';
    $('api-status').textContent = '正在连接…';
    board();
    try {
      // The handoff specifies job endpoints, but no mandatory health endpoint.
      let health;
      try {
        health = await KpopAPI.health(base, probeController.signal);
      } catch (err) {
        if (selection !== 'sam3d' || ![404, 405].includes(err.status)) throw err;
      }
      if (seq !== probeSeq) return;
      if (health && (health.status !== 'ok' || selection === 'sam3d' && (health.motion_jobs === false || health.mode && health.mode !== 'sam3d') || selection === 'team' && health.service === 'kpop')) {
        $('api-status').textContent = selection === 'sam3d' ? '该地址未启用 SAM3D。请填写组员的提取服务地址，或返回首页导入结果。' : '该地址未提供所选服务。当前设置没有改变。';
        lastProbe = '服务不匹配';
        board();
        return;
      }
      apiBase = base;
      engine = selection;
      lastProbe = health ? engines[selection] + ' 已连接' : '已保存地址，服务未提供健康检查，提交时验证';
      if (selection === 'sam3d') {
        samBase = base;
        samStatus = (health ? '已连接 · ' : '待验证 · ') + base;
      }
      $('api-status').textContent = lastProbe + ' · ' + base;
      $('privacy').textContent = (selection === 'team' ? '双视频 · 团队服务' : 'SAM3D') + ' · ' + base;
    } catch {
      if (seq !== probeSeq) return;
      lastProbe = '连接失败';
      $('api-status').textContent = '连接失败，请检查服务地址、跨域设置及 /api/health。';
    } finally {
      clearTimeout(probeTimeout);
    }
    board();
  };
  $('play').onclick = () => playing ? pause() : start();
  $('scrub').oninput = e => {
    pause();
    clearSelection();
    seek(+e.target.value);
  };
  $('speed').onchange = () => {
    user.playbackRate = level();
    if (playing) alignRef(t);
  };
  $('repeat').onclick = () => {
    repeat = !repeat;
    $('repeat').setAttribute('aria-pressed', String(repeat));
  };
  $('sound').onclick = () => {
    sound = s.single ? sound === 2 ? 0 : 2 : (sound + 1) % 3;
    ref.muted = sound !== 1;
    user.muted = sound !== 2;
    $('sound').textContent = s.single && sound === 2 ? '原声' : ['静音', '参考声', '练习声'][sound];
  };
  $('mirror').onchange = () => {
    document.querySelector('.check').classList.toggle('active', $('mirror').checked);
    videos.forEach(v => v.classList.toggle('mirrored', $('mirror').checked !== !!(v === user && s.renderMotion && s.metrics?.mirrored)));
    renderTime(t);
  };
  $('stage-mode').onclick = () => {
    layout = layout === 'side' ? 'overlay' : 'side';
    stage.setLayout?.(layout);
    $('stage-mode').textContent = layout === 'side' ? '叠加' : '并排';
    renderTime(t);
  };
  $('stage-style').onclick = () => {
    const skeleton = $('stage-style').textContent === '骨架';
    $('stage-style').textContent = skeleton ? '人体' : '骨架';
    stage.setStyle?.(skeleton ? 'skeleton' : 'mannequin');
    stageLabels();
  };
  $('camera').onchange = () => stage.setCamera?.($('camera').value);
  $('stage-reset').onclick = () => {
    $('camera').value = 'front';
    stage.reset?.();
  };
  $('fullscreen').onclick = async () => {
    try {
      const panel = document.querySelector('.player');
      if (document.fullscreenElement) await document.exitFullscreen();else if (typeof panel.requestFullscreen === 'function') await panel.requestFullscreen();else panel.classList.toggle('expanded-player');
    } catch {
      document.querySelector('.player').classList.toggle('expanded-player');
    }
  };
  document.addEventListener('keydown', e => {
    if (e.code === 'Space' && !e.repeat && ready && !$('review').hidden && !document.querySelector('dialog[open]') && !e.target.closest('input,select,button,a,textarea,summary')) {
      e.preventDefault();
      playing ? pause() : start();
    }
  });
  window.addEventListener('hashchange', route);
  for (const [id, label] of [['ref-file', 'ref-name'], ['user-file', 'user-name']]) $(id).onchange = () => {
    const file = $(id).files[0];
    $(label).textContent = file?.name || '选择文件';
    $(id).closest('label').classList.toggle('chosen', !!file);
  };
  function stepFrame(offset) {
    if (!s?.single || !s.tracked || !ready) return;
    pause();
    const track = s.motion.user;
    const i = track.frames.indexOf(M.at(track, t / 1000));
    const f = track.frames[clamp(i + offset, 0, track.frames.length - 1)];
    seek(Math.ceil(1000 * f.timestamp));
  }
  $('step-back').onclick = () => stepFrame(-1);
  $('step-next').onclick = () => stepFrame(1);
  document.addEventListener('keydown', e => {
    if (!ready || !s?.single || $('review').hidden || document.querySelector('dialog[open]') || e.altKey || e.ctrlKey || e.metaKey || e.target.closest('select,textarea,input:not(#scrub)')) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      stepFrame(e.key === 'ArrowLeft' ? -1 : 1);
    }
  });
  user.addEventListener('seeked', () => {
    if (s?.single && ready && !playing) renderTime(user.currentTime * 1000);
  });
  const dialog = $('upload-dialog');
  const tabs = [...document.querySelectorAll('[data-input]')];
  for (const id of ['track-clip', 'track-data', 'standard-clip', 'standard-data', 'solo-file']) {
    $(id).onchange = () => {
      const file = $(id).files[0];
      $(id + '-name').textContent = file?.name || '选择文件';
      $(id).closest('label').classList.toggle('chosen', !!file);
    };
  }
  $('use-reference').onchange = () => $('add-reference').hidden = !$('use-reference').checked;
  function mode(value) {
    inputMode = value;
    for (const tab of tabs) {
      $(tab.dataset.input + '-input').hidden = tab.dataset.input !== value;
      tab.setAttribute('aria-pressed', String(tab.dataset.input === value));
    }
    $('preview').hidden = value !== 'pair';
    $('goal').hidden = $('goal-label').hidden = engine !== 'team';
    const source = KpopAPI.routeInput(value, engine, samBase);
    const missing = source === 'configure';
    $('solo-picker').hidden = missing;
    $('solo-info').textContent = missing ? '尚未连接 SAM3D。上传新视频需要组员提供提取服务地址。' : '由 SAM3D 提取动作，完成后播放标准化视频与 3D 人体。';
    $('use-results').hidden = !missing;
    $('submit-task').textContent = missing ? '前往分析设置' : {
      files: '打开动作',
      pair: '开始分析',
      extract: '上传并提取'
    }[value];
    const msg = missing ? value === 'pair' ? '当前未连接分析服务。可以先预览视频，或在设置中选择双视频处理方式。' : '有标准化视频和动作 JSON 时，可以直接导入。' : source === 'files' ? '文件仅在本机读取。加入参考组后将自动对齐评分。' : source === 'browser' ? '双视频使用本机 MediaPipe · 每段最长 2 分钟。' : '提交后将发送视频至 ' + (source === 'sam3d' ? samBase : apiBase) + '。' + (value === 'pair' ? '本地预览无需上传。' : '');
    $('cancel-task').textContent = ['files', 'browser'].includes(source) ? '停止分析' : '停止等待';
    taskDisplay(msg, null);
  }
  function soloImport() {
    $('use-reference').checked = false;
    $('use-reference').onchange();
    mode('files');
  }
  $('use-results').onclick = soloImport;
  for (const tab of tabs) tab.onclick = () => mode(tab.dataset.input);
  function showDialog(target) {
    if (typeof target.showModal === 'function') target.showModal();else {
      target.setAttribute('open', '');
      target.classList.add('fallback-dialog');
      target.querySelector('button').focus();
    }
  }
  function closeDialog(target = dialog) {
    if (typeof target.close === 'function') target.close();else {
      target.removeAttribute('open');
      target.classList.remove('fallback-dialog');
      target.dispatchEvent(new Event('close'));
    }
  }
  function taskDisplay(msg, percent) {
    $('task-note').textContent = msg;
    const p = $('task-progress');
    p.hidden = !task;
    if (percent == null) p.removeAttribute('value');else p.value = percent;
  }
  function taskLock(on) {
    for (const el of dialog.querySelectorAll('input,select,[data-input],#submit-task,#preview')) el.disabled = on;
    $('cancel-task').hidden = !on;
    $('task-progress').hidden = !on;
  }
  function stopTask() {
    task?.abort();
    task = null;
    taskLock(false);
  }
  $('open-upload').onclick = () => {
    pause();
    if (!task) mode('pair');
    showDialog(dialog);
  };
  $('review-upload').onclick = $('open-upload').onclick;
  $('open-solo').onclick = () => {
    if (samBase) mode('extract');else soloImport();
    showDialog(dialog);
  };
  $('open-import').onclick = () => {
    mode('files');
    showDialog(dialog);
  };
  $('help').onclick = () => {
    pause();
    showDialog($('help-dialog'));
  };
  $('close-help').onclick = () => closeDialog($('help-dialog'));
  document.addEventListener('click', e => {
    if (!e.target.closest('#exports')) $('exports').open = false;
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      $('exports').open = false;
      document.querySelector('.player').classList.remove('expanded-player');
      document.querySelectorAll('.fallback-dialog').forEach(d => closeDialog(d));
    }
  });
  $('close-upload').onclick = () => closeDialog();
  dialog.addEventListener('close', () => {
    if (task) {
      stopTask();
      taskState = '已停止等待';
      board();
    }
  });
  $('cancel-task').onclick = () => {
    stopTask();
    taskState = '已停止等待';
    taskDisplay($('cancel-task').textContent === '停止分析' ? '已停止本机分析。' : '已停止等待。服务端任务可能仍在运行。', null);
    board();
  };
  function chosenFiles() {
    const pair = [$('ref-file').files[0], $('user-file').files[0]];
    if (pair.some(f => !f || !f.size)) {
      taskDisplay('请分别选择有效的参考视频和练习视频。', null);
      return null;
    }
    return pair;
  }
  $('preview').onclick = async () => {
    const f = chosenFiles();
    if (!f) return;
    const urls = f.map(file => URL.createObjectURL(file));
    closeDialog();
    location.hash = 'review';
    await loadSession({
      title: f[1].name,
      source: 'local',
      duration_ms: 0,
      reference_url: urls[0],
      user_url: urls[1],
      owned: urls
    });
  };
  $('upload-form').onsubmit = async e => {
    e.preventDefault();
    if (task) return;
    const source = KpopAPI.routeInput(inputMode, engine, samBase);
    if (source === 'configure') {
      closeDialog();
      $('engine').value = 'sam3d';
      engineInfo();
      location.hash = 'integration';
      return;
    }
    let f;
    if (inputMode === 'pair') {
      f = chosenFiles();
      if (!f) return;
    } else if (inputMode === 'extract' && !$('solo-file').files[0]?.size) {
      taskDisplay('请选择一个舞蹈视频。');
      return;
    }
    const controller = new AbortController();
    task = controller;
    taskState = '进行中';
    taskLock(true);
    board();
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 900000);
    try {
      let result;
      if (source === 'files') {
        taskDisplay('正在验证动作和时间戳…');
        const pairs = await Promise.all(($('use-reference').checked ? ['track', 'standard'] : ['track']).map(key => M.localPair($(key + '-clip').files[0], $(key + '-data').files[0])));
        if (task !== controller) return;
        if (controller.signal.aborted) throw Error('读取文件超时。');
        result = M.localSession(pairs);
      } else if (source === 'browser') {
        result = await KpopExtract.run(f, controller.signal, taskDisplay);
      } else if (source === 'sam3d') {
        if (!f) result = await KpopAPI.extract(samBase, $('solo-file').files[0], controller.signal, taskDisplay);else {
          const [refClip, userClip] = await Promise.all(f.map((file, i) => KpopAPI.extract(samBase, file, controller.signal, msg => taskDisplay((i ? '练习' : '参考') + ' · ' + msg))));
          result = M.session({
            url: userClip.user_url,
            data: userClip.motion.user
          }, {
            url: refClip.user_url,
            data: refClip.motion.user
          }, 'extracted');
        }
      } else result = await KpopAPI.analyze(apiBase, f, $('goal').value, controller.signal, taskDisplay);
      if (task !== controller) {
        result.owned?.forEach(u => URL.revokeObjectURL(u));
        return;
      }
      task = null;
      taskLock(false);
      taskState = '结果已返回';
      closeDialog();
      location.hash = 'review';
      if (!(await loadSession(result))) taskState = '媒体与动作未就绪';
    } catch (e) {
      if (task !== controller) return;
      controller.abort();
      taskState = timedOut ? '等待超时' : '提交或分析失败';
      taskDisplay(timedOut ? '等待超时，可重试或先本地预览。' : e instanceof TypeError && ['sam3d', 'team'].includes(source) ? '无法连接分析服务，请检查分析设置。' : e.message, null);
    } finally {
      clearTimeout(timeout);
      if (task === controller) {
        task = null;
        taskLock(false);
      }
      board();
    }
  };
  for (const v of videos) v.addEventListener('error', () => {
    if (ready) {
      pause();
      ready = false;
      controls(false);
      $('player-status').textContent = '媒体读取中断，请重新选择视频。';
      board();
    }
  });
  user.addEventListener('ended', () => {
    if (playing) tick();
  });
  window.addEventListener('pagehide', () => {
    pause();
    stopTask();
  });
  route();
  if (localHost) {
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 4000);
    KpopAPI.health(defaultBase, ctrl.signal).then(h => {
      if (probeSeq || h.service !== 'kpop' || h.mode !== 'sam3d' || !h.motion_jobs || h.status !== 'ok') return;
      samBase = defaultBase;
      samStatus = '已连接 · ' + samBase;
      $('privacy').textContent = 'SAM3D · ' + samBase;
      if (dialog.open && !task) mode(inputMode);
      board();
    }).catch(() => {}).finally(() => clearTimeout(timeout));
  }
})();
