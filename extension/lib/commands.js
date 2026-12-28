// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
// Command entries invoke the live controls so permission and enabled checks stay in one place.
globalThis.setupCommands = function (inspector, expand) {
  const el = id => document.getElementById(id), t = preferences.message;
  const dialog = el('palette'), search = el('searchCommands'), list = el('commandResults');
  function render() {
    const query = search.value.toLowerCase().trim();
    list.replaceChildren();
    function add(label, run) {
      if (!label.toLowerCase().includes(query)) return;
      const button = document.createElement('button');
      button.textContent = label;
      button.onclick = () => { dialog.close(); run(); };
      list.append(button);
    }
    for (const option of el('tool').options) add(option.text, () => inspector.open(option.value));
    for (const id of ['collapse','compare','dismiss','latest','reload','dual','rotate','actual','site','freshLoad','stopAll',
      'permalink','share','copySha','copyPath','nextPending','prCheck','discover','prev','next','back','forward','fullscreen','options','keys']) {
      const control = el(id);
      if (control.hidden || control.disabled) continue;
      add(control.dataset.label ? control.title : control.textContent, () => {
        if (control.closest('#advanced')) expand(true);
        control.click();
      });
    }
    if (!list.childElementCount) list.textContent = t('none');
  }
  search.oninput = render;
  dialog.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && event.target === search) {
      event.preventDefault();
      list.firstElementChild?.click();
    }
    if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const controls = [search, ...list.children], index = controls.indexOf(event.target);
    controls[(index + (event.key === 'ArrowUp' ? -1 : 1) + controls.length) % controls.length].focus();
  };
  el('closeCommands').onclick = () => dialog.close();
  el('commands').onclick = () => {
    search.value = '';
    render();
    dialog.showModal();
    search.focus();
  };
};
