// Decode the two matched instants separately without moving the main transport.
(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const dialog = $('keyframe-dialog'),
    canvas = $('stills'),
    ctx = canvas.getContext('2d');
  const download = $('download-keyframe'),
    ask = $('ask-coach'),
    note = $('key-observation'),
    advice = $('coach-text');
  let active;
  function draw(url, track, ms, user, metrics, joints, signal) {
    return new Promise((resolve, reject) => {
      const video = document.createElement('video');
      const frame = KpopMotion.at(track, ms / 1000);
      const points = track.metadata.image_landmarks[frame.frame_idx];
      const timer = setTimeout(() => finish(Error('读取关键帧超时。')), 15000);
      function finish(err) {
        clearTimeout(timer);
        video.onloadeddata = video.onseeked = video.onerror = null;
        signal.removeEventListener('abort', abort);
        video.removeAttribute('src');
        video.load();
        err ? reject(err) : resolve();
      }
      const abort = () => finish(Error('已关闭'));
      signal.addEventListener('abort', abort);
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.onloadeddata = () => {
        video.onloadeddata = null;
        if (frame.timestamp === 0) paint();else {
          video.onseeked = paint;
          video.currentTime = frame.timestamp;
        }
      };
      video.onerror = () => finish(Error('当前视频无法解码。'));
      function paint() {
        const flip = user && metrics.mirrored;
        const scale = Math.min(512 / video.videoWidth, 512 / video.videoHeight);
        const w = video.videoWidth * scale,
          h = video.videoHeight * scale;
        const origin = user ? 524 : 4,
          x = origin + (512 - w) / 2,
          y = 62 + (512 - h) / 2;
        ctx.save();
        ctx.font = '600 23px sans-serif';
        ctx.fillStyle = user ? '#efb2dc' : '#92e4fd';
        ctx.fillText((user ? '练习' : '参考') + '   ' + frame.timestamp.toFixed(2) + ' s', origin + 15, 40);
        if (flip) {
          ctx.translate(2 * x + w, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(video, x, y, w, h);
        for (const joint of joints) {
          const key = user && metrics.swapped ? joint.replace(/^(left|right)_/, s => s === 'left_' ? 'right_' : 'left_') : joint;
          const pos = points?.[key];
          if (!pos) continue;
          ctx.beginPath();
          ctx.arc(x + w * pos[0], y + h * pos[1], 13, 0, 2 * Math.PI);
          ctx.lineWidth = 4;
          ctx.strokeStyle = user ? '#ff544b' : '#47d4fc';
          ctx.stroke();
        }
        ctx.restore();
        finish();
      }
      video.src = url;
      video.load();
    });
  }
  function close() {
    active?.abort();
    active = null;
    download.removeAttribute('href');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ask.onclick = null;
    advice.textContent = note.textContent = '';
  }
  $('close-keyframe').onclick = () => dialog.close();
  dialog.addEventListener('close', close);
  async function show(session, i, card) {
    close();
    const controller = new AbortController(),
      {
        signal
      } = controller;
    active = controller;
    dialog.showModal();
    canvas.hidden = ask.hidden = download.hidden = true;
    note.textContent = '正在定位两段视频的对应帧…';
    ctx.fillStyle = '#101017';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    try {
      await Promise.all([draw(session.reference_url, session.motion.reference, i.reference_ms, false, session.metrics, i.joints, signal), draw(session.user_url, session.motion.user, i.peak_ms, true, session.metrics, i.joints, signal)]);
      if (signal.aborted) return;
      const image = canvas.toDataURL('image/jpeg', .92);
      download.href = image;
      download.download = 'kpop-' + i.peak_ms + 'ms.jpg';
      canvas.hidden = download.hidden = false;
      note.textContent = card.observation;
      if (card.coach) advice.textContent = card.coach.model + ' · ' + card.coach.observation + ' ' + card.coach.cue;
      if (!['127.0.0.1', 'localhost'].includes(location.hostname)) return;
      const health = await KpopAPI.health(location.origin, signal).catch(() => null);
      if (signal.aborted || !health?.coach_model || health.service !== 'kpop') return;
      ask.hidden = ask.disabled = false;
      ask.textContent = '用本机模型分析此图';
      ask.title = health.coach_model;
      ask.onclick = async () => {
        ask.disabled = true;
        advice.textContent = '本机模型正在分析…';
        try {
          const response = await fetch('/api/coach', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              image: image.split(',')[1],
              measurement: card.observation
            }),
            signal
          });
          const data = await response.json();
          if (signal.aborted) return;
          if (!response.ok || !data.cue || !data.observation) throw Error(data.error?.message || '模型未返回有效结果。');
          card.coach = data;
          advice.textContent = data.model + ' · ' + data.observation + ' ' + data.cue;
          document.dispatchEvent(new CustomEvent('coach-update'));
        } catch (e) {
          if (!signal.aborted) advice.textContent = e.message;
        } finally {
          if (!signal.aborted) ask.disabled = false;
        }
      };
    } catch (e) {
      if (!signal.aborted) note.textContent = e.message;
    }
  }
  window.KpopKeyframe = {
    show
  };
})();
