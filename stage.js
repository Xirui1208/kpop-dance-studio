// Canonical coordinates: x right, y up, z toward viewer. Times are media milliseconds.
(() => {
  const bones = [['head', 'neck'], ['neck', 'chest'], ['chest', 'pelvis']];
  for (const s of ['left', 'right']) bones.push(['chest', s + 'Shoulder'], [s + 'Shoulder', s + 'Elbow'], [s + 'Elbow', s + 'Wrist'], ['pelvis', s + 'Hip'], [s + 'Hip', s + 'Knee'], [s + 'Knee', s + 'Ankle']);
  function sample(track, ms) {
    if (!track?.frames?.length) return {};
    if (track.joint_names) {
      const frame = KpopMotion.at(track, ms / 1000);
      if (frame.valid === false) return {};
      return Object.fromEntries(Object.entries(frame.joints_3d).map(([k, v]) => [KpopMotion.toOld(k), v]));
    }
    const frames = track.frames,
      idx = Math.min(Math.max(0, ms * track.fps / 1000), frames.length - 1);
    const a = frames[Math.floor(idx)],
      b = frames[Math.ceil(idx)],
      fraction = idx % 1;
    const points = {};
    track.joints.forEach((name, i) => {
      const k = 3 * i;
      if (a && b && a.slice(k, k + 3).every(Number.isFinite) && b.slice(k, k + 3).every(Number.isFinite)) points[name] = [0, 1, 2].map(n => a[k + n] + (b[k + n] - a[k + n]) * fraction);
    });
    return points;
  }
  function mount(el) {
    const canvas = document.createElement('canvas');
    el.replaceChildren(canvas);
    const ctx = canvas.getContext('2d');
    let yaw = -.23,
      tilt = .12,
      drag,
      last,
      layout = 'side';
    function draw(state = last) {
      if (!state) return;
      last = state;
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#141526');
      bg.addColorStop(1, '#252139');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      const scale = Math.min(h * .40, w * (layout === 'side' ? .248 : .46));
      const originY = (h + scale * 1.8) * .5;
      const cos = Math.cos(yaw),
        sin = Math.sin(yaw);
      const project = (x, y, z, offset = 0) => [w / 2 + ((x * cos + z * sin) * (state.mirror ? -1 : 1) + offset) * scale, originY - (y * Math.cos(tilt) - (z * cos - x * sin) * Math.sin(tilt)) * scale];
      const line = (a, b, color, width) => {
        ctx.beginPath();
        ctx.moveTo(...a);
        ctx.lineTo(...b);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
      };
      for (let i = -12; i <= 12; i++) {
        const n = i * .38;
        line(project(n, 0, -4.56), project(n, 0, 4.56), '#3a374e', .7);
        line(project(-4.56, 0, n), project(4.56, 0, n), '#3a374e', .7);
      }
      if (!state.motionData) {
        ctx.fillStyle = '#bdb8d5';
        ctx.textAlign = 'center';
        ctx.font = '13px sans-serif';
        ctx.fillText('等待动作数据', w / 2, h / 2);
        return;
      }
      const pose = (track, ms, ref) => {
        const pts = sample(track, ms),
          dots = {};
        const offset = state.motionData.reference && layout === 'side' ? ref ? -.85 : .85 : 0;
        const c = ref ? '#7bbaff' : '#fa96d4';
        for (const [name, v] of Object.entries(pts)) dots[name] = project(!ref && state.normalizedMirror ? -v[0] : v[0], v[1], v[2], offset);
        ctx.save();
        ctx.shadowBlur = 4;
        ctx.shadowColor = c + '3a';
        ctx.globalAlpha = ref && layout === 'overlay' ? .52 : 1;
        ctx.lineCap = 'round';
        for (const [a, b] of bones) if (dots[a] && dots[b]) {
          const hot = !ref && state.jointErrors.map(KpopMotion.toOld).includes(b);
          line(dots[a], dots[b], hot ? '#ff625c' : c, Math.max(2, scale * .042));
        }
        for (const [name, p] of Object.entries(dots)) {
          const hot = !ref && state.jointErrors.map(KpopMotion.toOld).includes(name);
          if (hot) {
            ctx.beginPath();
            ctx.arc(...p, Math.max(8, scale * .09), 0, 2 * Math.PI);
            ctx.strokeStyle = '#ff6b6590';
            ctx.lineWidth = 1.5;
            ctx.fillStyle = '#ff625c38';
            ctx.fill();
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.arc(...p, name === 'head' ? scale * .082 : Math.max(2.2, scale * .032), 0, 2 * Math.PI);
          ctx.fillStyle = hot ? '#ff625c' : '#19192c';
          ctx.strokeStyle = hot ? '#ffa09a' : c;
          ctx.lineWidth = 1.8;
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      };
      if (state.motionData.reference) pose(state.motionData.reference, state.referenceTimeMs, true);
      pose(state.motionData.user, state.currentTimeMs, false);
    }
    canvas.onpointerdown = e => {
      drag = [e.clientX, e.clientY];
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = e => {
      if (!drag) return;
      yaw += (e.clientX - drag[0]) * .012;
      tilt = Math.max(-.15, Math.min(.8, tilt + (e.clientY - drag[1]) * .007));
      drag = [e.clientX, e.clientY];
      draw();
    };
    canvas.onpointerup = canvas.onpointercancel = () => drag = null;
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => draw()) : null;
    const onResize = () => draw();
    if (resize) resize.observe(el);else window.addEventListener('resize', onResize);
    return {
      update: draw,
      setLayout(mode) {
        layout = mode;
        draw();
      },
      reset() {
        yaw = -.23;
        tilt = .12;
        draw();
      },
      destroy() {
        resize?.disconnect();
        window.removeEventListener('resize', onResize);
        canvas.remove();
      }
    };
  }
  window.KpopFallbackStage = {
    mount,
    sample
  };
})();
