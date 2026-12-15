// Shared picker for the Pages and local players. The destination is fixed before selection.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  window.KpopUpload = function bindPicker(resolve, report) {
    const tabs = [...document.querySelectorAll('[data-input]')];
    const submit = $('submit-task'), solo = $('solo-file'), dialog = $('upload-dialog');
    let input, source, base;
    function updateSubmit() {
      submit.hidden = (input === 'pair' && location.protocol === 'file:') ||
        (source === 'sam3d' && input === 'extract' && !solo.files.length);
      if (source === 'configure') submit.textContent = '重新检测';
      else if (input === 'files') submit.textContent = $('use-reference').checked ? '打开对照' : '打开动作';
      else if (input === 'pair') submit.textContent = source === 'team' ? '上传并分析' : '上传并提取';
      else submit.textContent = '重新上传';
    }
    function select(value) {
      input = value;
      ({source, base} = resolve(input));
      for (const tab of tabs) {
        const active = tab.dataset.input === input;
        $(tab.dataset.input + '-input').hidden = !active;
        tab.setAttribute('aria-pressed', String(active));
      }
      const single = input === 'extract';
      // A previous selection must never be sent to a newly connected service.
      if (single) {
        solo.value = '';
        solo.onchange();
      }
      $('preview').hidden = input !== 'pair';
      $('solo-picker').hidden = source === 'configure';
      $('open-results').hidden = !single || source !== 'configure';
      $('upload-title').textContent = {extract:'单人练习', pair:'双视频对照', files:'导入已有动作'}[input];
      $('solo-info').textContent = source === 'configure'
        ? 'SAM3D 服务暂未连接，当前无法提取新视频。服务上线后，选一个视频就能开始。'
        : '选定后自动上传到 ' + base + '，提取完成后直接打开 3D 回放。';
      $('cancel-task').textContent = source === 'files' ? '停止导入' : '停止等待';
      let note;
      if (source === 'files') note = '文件仅在本机读取。双人对照需要两组配套文件。';
      else if (source === 'configure') note = single ? '已有提取结果可以直接打开。' : '提取服务暂未连接，仍可在本机预览两段视频。';
      else note = single ? '' : '确认后将视频发送到 ' + base + '。';
      report(note, null);
      updateSubmit();
    }
    for (const field of document.querySelectorAll('#upload-dialog input[type=file]')) {
      const label = $(({ 'ref-file': 'ref-name', 'user-file': 'user-name' })[field.id] || field.id + '-name');
      const empty = label.textContent;
      field.onchange = event => {
        const file = field.files[0];
        label.textContent = file?.name || empty;
        field.closest('label').classList.toggle('chosen', !!file);
        if (field !== solo || input !== 'extract') return;
        updateSubmit();
        // Only a fresh native choice from the single-video picker starts an upload.
        if (!event?.isTrusted || !file || !dialog.open || submit.disabled || source !== 'sam3d' || !base) return;
        const dest = resolve('extract');
        if (dest.source !== 'sam3d' || dest.base !== base) {
          select('extract');
          report('服务地址已变化，请重新选择视频。', null);
          return;
        }
        submit.click();
      };
    }
    function quickStart() {
      if (dialog.open && input === 'extract' && source === 'sam3d' && base && !solo.disabled) solo.click();
    }
    function showService(url, detail) {
      const status = $('privacy');
      status.dataset.online = String(!!url);
      status.textContent = url ? '选定后自动上传至 ' + url + ' · SAM3D' : detail;
      $('solo-action').textContent = url ? '上传舞蹈视频' : '单人练习';
      // A pending service check can open an empty picker, never upload a file.
      if (dialog.open && source === 'configure' && url) select(input);
    }
    let pending;
    function cancelCheck() {
      pending?.abort();
      pending = null;
    }
    async function discover(config, apply) {
      cancelCheck();
      const ctrl = pending = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), 8000);
      const update = message => {
        showService('', message);
        if (dialog.open && source === 'configure') report(message, null);
      };
      update('正在检测 SAM3D 提取服务…');
      try {
        const service = await KpopAPI.defaultSAM3D(config, ctrl.signal);
        if (pending !== ctrl) return;
        if (!service) return update('SAM3D 尚未上线 · 暂时无法提取新视频');
        apply(service);
        showService(service.base);
      } catch {
        if (pending === ctrl) update('暂时无法连接 SAM3D · 请稍后重试');
      } finally {
        clearTimeout(timeout);
        if (pending === ctrl) pending = null;
      }
    }
    $('open-results').onclick = () => select('files');
    $('use-reference').onchange = () => {
      $('add-reference').hidden = !$('use-reference').checked;
      updateSubmit();
    };
    for (const tab of tabs) tab.onclick = () => select(tab.dataset.input);
    return {select, quickStart, showService, discover, cancelCheck, get input() {return input;}, get source() {return source;}, get base() {return base;}};
  };
})();
