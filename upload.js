// Shared picker for Pages and the full app. Only local video analysis may auto-start.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  window.KpopUpload = function bindPicker(resolve, report) {
    const tabs = [...document.querySelectorAll('[data-input]')];
    const submit = $('submit-task');
    const solo = $('solo-file');
    let input, source, base;
    function updateSubmit() {
      const localSolo = input === 'extract' && source === 'browser';
      submit.hidden = (localSolo && !solo.files.length) || (input === 'pair' && location.protocol === 'file:');
      if (source === 'configure') submit.textContent = '前往分析设置';
      else if (input === 'files') submit.textContent = $('use-reference').checked ? '打开对照' : '打开动作';
      else if (input === 'pair') submit.textContent = source === 'browser' ? '开始对照' : '上传并分析';
      else submit.textContent = localSolo ? '生成 3D 动作' : '上传并提取';
    }
    function select(value) {
      // Freeze the displayed destination. A late health check must not turn a
      // local selection into a remote upload while the dialog is already open.
      input = value;
      ({source, base} = resolve(input));
      for (const tab of tabs) {
        const active = tab.dataset.input === input;
        $(tab.dataset.input + '-input').hidden = !active;
        tab.setAttribute('aria-pressed', String(active));
      }
      const single = input === 'extract';
      const local = source === 'browser';
      $('preview').hidden = input !== 'pair';
      $('upload-title').textContent = {extract:'单人练习', pair:'双视频对照', files:'导入已有动作'}[input];
      $('solo-info').textContent = local
        ? '选好视频后自动生成 3D 动作。多人同框时优先跟踪开头靠近画面中央的舞者。'
        : '由组员的 SAM3D 服务提取，完成后显示标准化视频和 3D 人偶。';
      $('cancel-task').textContent = local ? '停止分析' : source === 'files' ? '停止导入' : '停止等待';
      let note;
      if (source === 'files') note = '文件仅在本机读取。双人对照需要两组配套文件。';
      else if (source === 'configure') note = '请先连接分析服务，或直接预览两段视频。';
      else if (local) note = '本机 MediaPipe 估算 · 视频不上传。' + (single ? '建议单人全身入镜，最长 2 分钟。' : '每段最长 2 分钟。');
      else note = '确认后将视频发送到 ' + base + '。';
      if (location.protocol === 'file:' && local) {
        note = '请通过网站使用自动识别。离线时可直接导入已有结果或预览两段视频。';
      }
      report(note, null);
      updateSubmit();
    }
    for (const field of document.querySelectorAll('#upload-dialog input[type=file]')) {
      const label = $(({ 'ref-file': 'ref-name', 'user-file': 'user-name' })[field.id] || field.id + '-name');
      const empty = label.textContent;
      field.onchange = () => {
        const file = field.files[0];
        label.textContent = file?.name || empty;
        field.closest('label').classList.toggle('chosen', !!file);
        if (field !== solo || input !== 'extract') return;
        updateSubmit();
        // The click also leaves an explicit retry button after a cancellation or error.
        if (file && source === 'browser' && $('upload-dialog').open && !submit.disabled) submit.click();
      };
    }
    $('use-reference').onchange = () => {
      $('add-reference').hidden = !$('use-reference').checked;
      updateSubmit();
    };
    for (const tab of tabs) tab.onclick = () => select(tab.dataset.input);
    return {select, get input() {return input;}, get source() {return source;}, get base() {return base;}};
  };
})();
