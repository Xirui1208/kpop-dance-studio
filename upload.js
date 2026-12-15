// Shared picker for Pages and the full app. Uploads always require explicit confirmation.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  window.KpopUpload = function bindPicker(resolve, report) {
    const tabs = [...document.querySelectorAll('[data-input]')];
    const submit = $('submit-task');
    let input, source, base;
    function updateSubmit() {
      submit.hidden = input === 'pair' && location.protocol === 'file:';
      if (source === 'configure') submit.textContent = '连接 SAM3D';
      else if (input === 'files') submit.textContent = $('use-reference').checked ? '打开对照' : '打开动作';
      else if (input === 'pair') submit.textContent = source === 'team' ? '上传并分析' : '上传并提取';
      else submit.textContent = '上传并提取';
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
      $('preview').hidden = input !== 'pair';
      $('solo-picker').hidden = source === 'configure';
      $('open-results').hidden = !single || source !== 'configure';
      $('upload-title').textContent = {extract:'单人练习', pair:'双视频对照', files:'导入已有动作'}[input];
      $('solo-info').textContent = source === 'configure' ? '还未连接 SAM3D。已有组员提取的动作时，可以直接导入，文件只在本机读取。'
        : '只需选择一段视频。SAM3D 提取完成后会自动打开标准化视频和 3D 人偶。';
      $('cancel-task').textContent = source === 'files' ? '停止导入' : '停止等待';
      let note;
      if (source === 'files') note = '文件仅在本机读取。双人对照需要两组配套文件。';
      else if (source === 'configure') note = single ? '提取新视频需要组员提供的 SAM3D 服务地址。' : '请连接 SAM3D 服务，或仅在本机预览两段视频。';
      else note = '确认后将视频发送到 ' + base + '。';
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
      };
    }
    $('open-results').onclick = () => select('files');
    $('use-reference').onchange = () => {
      $('add-reference').hidden = !$('use-reference').checked;
      updateSubmit();
    };
    for (const tab of tabs) tab.onclick = () => select(tab.dataset.input);
    return {select, get input() {return input;}, get source() {return source;}, get base() {return base;}};
  };
})();
