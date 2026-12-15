// React owns only the viewport. Its render loop samples the player's two media clocks.
(() => {
  const M = window.KpopMotion;
  function mount(el) {
    const runtime = window.KpopStageRuntime;
    let root,
      state,
      tracks,
      lastMotion,
      signature,
      message,
      suspended = false;
    let style = 'mannequin',
      camera = 'front',
      generation = 0,
      ready = false,
      readTime = null;
    const announce = message => {
      el.dataset.engine = message;
      el.dispatchEvent(new CustomEvent('stagechange', {
        detail: message
      }));
    };
    function teardown() {
      generation++;
      root?.unmount();
      root = null;
      message = null;
      el.replaceChildren();
      ready = false;
      sampledMs = null;
      signature = null;
    }
    function showMessage(failed) {
      const label = failed ? '3D 组件不可用' : '等待动作数据';
      if (message === label) return;
      teardown();
      message = label;
      const note = document.createElement('p');
      note.className = 'empty';
      note.style.cssText = 'display:grid;place-items:center;height:100%;padding:24px;text-align:center';
      note.textContent = failed ? '无法显示组员的 3D 人体。请检查浏览器的 WebGL 支持并重新打开页面。' : '导入动作后可查看 3D 人体。';
      el.append(note);
      announce(label);
    }
    function fail(err) {
      console.warn('Stage4:', err.message);
      unsupported = true;
      showMessage(true);
    }
    let unsupported = false, sampledMs = null;
    function draw() {
      if (!state || suspended) return;
      try {
        renderStage();
      } catch (err) {
        fail(err);
      }
    }
    function renderStage() {
      if (!state.motionData || unsupported || !runtime) return showMessage(!!state.motionData);
      if (state.motionData !== lastMotion) {
        sampledMs = null;
        tracks = {
          refMotion: M.fromTrack(state.motionData.reference),
          userMotion: M.fromTrack(state.motionData.user, state.normalizedMirror)
        };
        lastMotion = state.motionData;
        signature = null;
      }
      if (!root) {
        teardown();
        const host = document.createElement('div');
        host.className = 'stage-react';
        el.append(host);
        root = runtime.createRoot(host);
        announce('正在加载人体');
      }
      const issue = state.jointErrors.map(M.name);
      const next = [style, camera, state.layout, state.mirror, ...issue].join('|');
      if (next === signature) return;
      signature = next;
      const instance = generation;
      const onError = err => {
        if (instance !== generation) return;
        queueMicrotask(() => {
          if (instance !== generation) return;
          fail(err);
        });
      };
      const motionForProps = state.motionData;
      const getTime = () => {
        const clock = readTime?.() || {
          userTime: state.currentTimeMs / 1000,
          refTime: state.referenceTimeMs / 1000
        };
        if (instance === generation && motionForProps === state.motionData) sampledMs = clock.userTime * 1000;
        return {
          ...clock,
          jointErrors: M.heat(state)
        };
      };
      const props = {
        ...tracks,
        userTime: state.currentTimeMs / 1000,
        refTime: state.referenceTimeMs / 1000,
        layoutMode: state.layout === 'overlay' ? 'overlay' : 'side-by-side',
        renderStyle: style,
        follow: false,
        normalizeBodyScale: false,
        tintReference: true,
        mirror: state.mirror,
        activeIssue: issue.length ? {
          issueId: 1,
          affectedJoints: issue
        } : null,
        cameraPreset: camera,
        getTime,
        onError,
        onReady: () => {
          if (instance === generation) {
            ready = true;
            announce('DanceStage3D 1.3.0');
          }
        }
      };
      root.render(runtime.element(runtime.DanceStage3D, props));
    }
    return {
      update(next) {
        state = next;
        draw();
      },
      setClock(fn) {
        readTime = fn;
      },
      setStyle(value) {
        style = value;
        draw();
      },
      setCamera(value) {
        camera = value;
        draw();
      },
      reset() {
        camera = 'front';
        draw();
      },
      setLayout(mode) {
        if (state) state.layout = mode;
        draw();
      },
      suspend(on) {
        if (suspended === on) return;
        suspended = on;
        if (on) teardown();else draw();
      },
      sampledTime() {return sampledMs;},
      isReady() {
        return ready;
      },
      destroy() {
        teardown();
        state = null;
        lastMotion = null;
        tracks = null;
      }
    };
  }
  window.KpopStageAdapter = {
    mount
  };
})();
