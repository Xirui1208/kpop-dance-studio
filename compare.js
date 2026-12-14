// All time axes in this file are in milliseconds. No video or pose leaves this process.
(() => {
  'use strict';

  const M = window.KpopMotion;
  const bones = [['hips', 'neck', '躯干'], ['neck', 'head', '头部']];
  for (const [side, label] of [['left_', '左'], ['right_', '右']]) {
    for (const [a, b, k] of [['shoulder', 'elbow', '肘'], ['elbow', 'wrist', '腕'], ['hip', 'knee', '膝'], ['knee', 'ankle', '踝']]) {
      bones.push([side + a, side + b, label + k]);
    }
  }
  const clamp = x => Math.max(0, Math.min(1, x));
  const avg = a => a.reduce((sum, n) => sum + n, 0) / a.length;
  const diff = (a, b) => a.map((v, k) => v - b[k]);
  const norm = v => Math.hypot(...v);
  const swap = k => k.replace(/^(left|right)_/, s => s === 'left_' ? 'right_' : 'left_');
  const duration = track => Math.round(1000 * (track.duration + 1 / track.fps));

  // Some exporters reflect coordinates only. Anatomical pose estimators may also
  // exchange the left and right labels. Test both hypotheses when appropriate.
  function reflect(points, exchange) {
    return Object.fromEntries(Object.entries(points).map(([k, [x, y, z]]) => [exchange ? swap(k) : k, [-x, y, z]]));
  }
  function features(f, mode) {
    if (f.valid === false) return null;
    const p = mode ? reflect(f.joints_3d, mode === 2) : f.joints_3d;
    const length = (a, b) => norm(diff(p[a], p[b]));
    const scale = avg(['left_', 'right_'].map(s => length(s + 'ankle', s + 'knee') + length(s + 'knee', s + 'hip')));
    if (!(scale > 1e-6)) return null;
    const out = [];
    for (const [a, b] of bones) {
      const n = length(b, a);
      if (!(n > 1e-6)) return null;
      const v = diff(p[b], p[a]).map(x => x / n);
      const end = diff(p[b], p.hips).map(x => x / scale);
      out.push({
        v,
        end,
        r: norm(end)
      });
    }
    return out;
  }
  function distance(a, b) {
    if (!a || !b) return .23;
    let sum = 0;
    for (let k = 0; k < bones.length; k++) {
      const u = a[k].v,
        v = b[k].v;
      sum += Math.sqrt((u[0] - v[0]) ** 2 + (u[1] - v[1]) ** 2 + (u[2] - v[2]) ** 2);
    }
    return sum / bones.length;
  }

  // Banded DTW on equal-duration, equal-count samples. Penalise repeated
  // indices and off-diagonal steps so a still pose does not create a time lag.
  function align(u, r, band) {
    const n = u.length;
    const previous = Array.from({
      length: n
    }, () => new Uint8Array(band * 2 + 1));
    let cost = new Float64Array(n + 1).fill(Infinity);
    cost[0] = 0;
    for (let i = 0; i < n; i++) {
      const next = new Float64Array(n + 1).fill(Infinity);
      for (let j = Math.max(0, i - band); j <= Math.min(n - 1, i + band); j++) {
        const diag = cost[j],
          up = cost[j + 1] + .055,
          left = next[j] + .055;
        const step = Math.min(diag, up, left);
        previous[i][j - i + band] = step === diag ? 0 : step === up ? 1 : 2;
        next[j + 1] = step + distance(u[i], r[j]) + .025 * Math.abs(i - j) / band;
      }
      cost = next;
    }
    const paths = Array.from({
      length: n
    }, () => []);
    for (let i = n - 1, j = n - 1; i >= 0 && j >= 0;) {
      paths[i].push(j);
      const d = previous[i][j - i + band];
      if (d !== 2) i--;
      if (d !== 1) j--;
    }
    const index = paths.map(avg);
    // Smooth for the video transport. End points remain anchored.
    const map = index.map((_, i) => {
      const w = Math.min(i, n - 1 - i, 2);
      return .04 * i + .96 * avg(index.slice(i - w, i + w + 1));
    });
    map[0] = 0;
    map[n - 1] = n - 1;
    return {
      cost: cost[n] / n,
      map
    };
  }
  function measure(u, r, lag) {
    let pose = 0,
      amplitude = 0;
    const errors = {};
    for (let i = 0; i < bones.length; i++) {
      const a = u[i],
        b = r[i];
      const angle = Math.acos(Math.max(-1, Math.min(1, a.v.reduce((s, v, k) => s + v * b.v[k], 0))));
      const shape = clamp(angle / (Math.PI / 2));
      const reach = clamp(Math.abs(a.r - b.r) / .55);
      const delta = clamp(norm(diff(a.end, b.end)) / .8);
      pose += shape;
      amplitude += reach;
      errors[bones[i][1]] = .6 * shape + .2 * reach + .2 * delta;
    }
    pose /= bones.length;
    amplitude /= bones.length;
    const rhythm = clamp(Math.abs(lag) / 650);
    const total = .55 * pose + .20 * amplitude + .25 * rhythm;
    return {
      pose,
      amplitude,
      rhythm,
      total,
      lag,
      errors
    };
  }
  function highlights(rows, ms) {
    const intervals = [],
      cards = [];
    const width = Math.min(700, ms / 6);
    const peaks = rows.filter(Boolean).map(row => {
      const [key, max] = Object.entries(row.errors).sort((a, b) => b[1] - a[1])[0];
      const priority = Math.max(row.total, max * .64, row.rhythm * .47);
      return {
        ...row,
        key,
        max,
        priority
      };
    }).filter(p => p.priority >= .14).sort((a, b) => b.priority - a.priority);
    const chosen = [];
    for (const p of peaks) {
      if (chosen.some(x => Math.abs(p.t - x.t) < 2 * width)) continue;
      chosen.push(p);
      if (chosen.length >= 5) break;
    }
    for (const p of chosen.sort((a, b) => a.t - b.t)) {
      const id = 'segment-' + (intervals.length + 1);
      const timing = p.rhythm * .47 > p.max * .64;
      const joints = timing ? [] : Object.keys(p.errors).filter(k => p.errors[k] >= p.max * .8);
      intervals.push({
        id,
        peak_ms: p.t,
        reference_ms: p.t - p.lag,
        start_ms: Math.max(0, Math.round(p.t - width)),
        end_ms: Math.min(ms, Math.round(p.t + width)),
        joints
      });
      const when = (p.t / 1000).toFixed(2) + ' 秒';
      if (timing) {
        const late = p.lag > 0;
        cards.push({
          interval_id: id,
          title: late ? '动作落后于参考' : '动作早于参考',
          observation: when + '附近，匹配动作比参考' + (late ? '晚' : '早') + '约 ' + (Math.abs(p.lag) / 1000).toFixed(2) + ' 秒。',
          cue: late ? '从上一拍开始慢放，提前启动这个动作。' : '先稳住上一拍，对照参考动作再发力。'
        });
      } else {
        const index = bones.findIndex(b => b[1] === p.key);
        const label = bones[index][2],
          delta = diff(p.u[index].end, p.r[index].end);
        const axis = Math.abs(delta[1]) > Math.abs(delta[0]) ? 1 : 0;
        const direction = axis ? delta[1] > 0 ? '偏高' : '偏低' : delta[0] > 0 ? '偏画面右侧' : '偏画面左侧';
        const degrees = Math.round(Math.acos(Math.max(-1, Math.min(1, p.u[index].v.reduce((s, x, k) => s + x * p.r[index].v[k], 0)))) * 180 / Math.PI);
        cards.push({
          interval_id: id,
          title: label + '的动作方向',
          observation: when + '附近，' + label + '所在骨段与参考相差约 ' + degrees + '°。' + (Math.abs(delta[axis]) > .07 ? '以髋部为中心看，' + label + direction + '。' : ''),
          cue: '切换到叠加视图，用半速对照' + label + '的运动轨迹。'
        });
      }
    }
    return {
      intervals,
      cards
    };
  }
  function compare(reference, user) {
    const ms = duration(user),
      refMs = duration(reference);
    if (ms < 600 || refMs < 600 || Math.max(ms / refMs, refMs / ms) > 1.8) {
      throw Error('两段视频需至少 0.6 秒且时长接近，请裁剪到同一段编舞。');
    }
    const count = Math.min(1500, Math.ceil(Math.min(ms, refMs) / 65));
    const band = Math.max(1, Math.min(Math.round(count * .22), Math.ceil(1050 * count / ms)));
    const times = Array.from({
      length: count
    }, (_, i) => Math.round(ms * i / count));
    const input = (track, i) => M.at(track, Math.min(track.duration, Math.round(duration(track) * i / count) / 1000));
    const r = times.map((_, i) => features(input(reference, i), 0));
    const modes = user.metadata?.unmirror_applied ? [0] : [0, 1, 2];
    const options = modes.map(mode => {
      const u = times.map((_, i) => features(input(user, i), mode));
      return {
        mode,
        u,
        ...align(u, r, band)
      };
    });
    // Ambiguous, nearly symmetric motions keep their original orientation.
    const best = options.reduce((a, b) => b.cost + .012 < a.cost * .93 ? b : a);
    const mirrored = !!best.mode;
    const alignment = times.map((t, i) => [t, Math.round(best.map[i] * refMs / count)]);
    alignment.push([ms, refMs]);
    const rows = times.map((t, i) => {
      const u = best.u[i],
        b = features(M.at(reference, alignment[i][1] / 1000), 0);
      if (!u || !b) return null;
      return {
        t,
        u,
        r: b,
        ...measure(u, b, t - alignment[i][1])
      };
    });
    const valid = rows.filter(Boolean);
    if (valid.length < 8 || valid.length < count * .45) throw Error('两段动作共同有效的时间不足，暂不评分。请检查取景或裁剪片段。');
    const scores = Object.fromEntries(['total', 'pose', 'amplitude', 'rhythm'].map(k => [k, Math.round(100 * (1 - avg(valid.map(x => x[k]))))]));
    const {
      intervals,
      cards
    } = highlights(rows, ms);
    const joint_errors = user.frames.map(f => f.valid === false ? {} : rows[Math.min(count - 1, Math.round(f.timestamp * 1000 * count / ms))]?.errors || {});
    const metrics = {
      scores,
      mirrored,
      swapped: best.mode === 2,
      intervals,
      joint_errors,
      coverage: valid.length / count,
      curve: rows.map((row, i) => [times[i], row ? Math.round(row.total * 1000) / 10 : null])
    };
    const corrected = mirrored ? {
      ...user,
      frames: user.frames.map(f => ({
        ...f,
        joints_3d: reflect(f.joints_3d, best.mode === 2)
      }))
    } : user;
    return {
      duration_ms: ms,
      alignment,
      metrics,
      report: {
        cards
      },
      renderMotion: {
        user: corrected,
        reference
      }
    };
  }
  window.KpopCompare = {
    compare
  };
})();
