// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  let normalize = true;
  const t = preferences.message;
  function add(parent, tag, text) {
    const item = document.createElement(tag);
    item.textContent = text;
    parent.append(item);
    return item;
  }

  // At most 500 records per document across all groups. Align unchanged blocks before listing edits.
  function difference(old, next) {
    const key = item => item.kind + ':' + (normalize ? item.text.replace(/\s+/g, ' ').trim() : item.text);
    const a = old.map(key), b = next.map(key), width = b.length + 1;
    const grid = new Uint16Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        const k = i * width + j;
        grid[k] = a[i] === b[j] ? 1 + grid[k + width + 1] : Math.max(grid[k + width], grid[k + 1]);
      }
    }
    const result = [];
    let i = 0, j = 0;
    while (i < a.length || j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      const k = i * width + j;
      if (j === b.length || (i < a.length && grid[k + width] >= grid[k + 1])) result.push([0, old[i++]]);
      else result.push([1, next[j++]]);
    }
    return result;
  }

  // DOMParser has no source offsets. Never guess positions from repeated text or serialized markup.
  function openSource(file, literal) {
    let target = file.pinned;
    if (literal && !file.gist) {
      const pos = file.html.indexOf(literal);
      const prefix = file.html.slice(0, pos).replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|template|textarea|title|noscript|iframe|xmp)\b[\s\S]*?(<\/\1\s*>|$)/gi,
        (match, tag, end) => tag ? (end ? ' ' : '<script>') : (match.endsWith('-->') ? ' ' : '<!--'));
      // Any alternate spelling, embedded markup or non-standalone paragraph gets a file link.
      if (pos !== -1 && file.html.indexOf(literal, pos + 1) === -1 &&
          /^\s*$/.test(prefix.slice(prefix.lastIndexOf('\n') + 1)) &&
          prefix.lastIndexOf('<!--') <= prefix.lastIndexOf('-->') &&
          !/<(?:script|style|template|textarea|title|noscript|iframe|xmp)\b/i.test(prefix) &&
          prefix.lastIndexOf('<') <= prefix.lastIndexOf('>')) {
        let line = 1;
        for (let i = 0; i < pos; i++) if (file.html[i] === '\n') line++;
        target += '#L' + line;
      }
    }
    window.open(target, '_blank', 'noopener,noreferrer');
  }
  function assets(target, panes) {
    add(target, 'h2', t('assetBytes'));
    if (panes.some(v => v.mode !== 'repo')) { add(target, 'small', t('byteHint')); return; }
    const [a,b] = panes.map(v => v.fingerprints);
    const partial = panes.some(v => v.count || v.denied || [...v.entries.values()].some(f => f.state === 'blocked'));
    const paths = new Set([...a.keys(), ...b.keys()]);
    for (const view of panes) for (const entry of view.entries.values()) {
      if (!['scriptsOff','blocked','loaded'].includes(entry.state)) paths.add(entry.name);
    }
    if (partial) add(target, 'small', t('incompleteAssets'));
    for (const path of paths) {
      const state = a.has(path) && b.has(path) ? (a.get(path) === b.get(path) ? 'equalBytes' : 'differentBytes') :
        partial ? 'notCompared' : a.has(path) ? 'onlyBefore' : 'onlyAfter';
      add(target, 'p', path + ' · ' + t(state));
    }
    if (!paths.size) add(target, 'small', t('none'));
  }
  /** Build only text and trusted controls from sandbox metadata. */
  globalThis.compareDocuments = function (target, panes, pairs, jump, refresh) {
    assets(target, panes);
    add(target, 'h2', t('sectionChanges'));
    add(target, 'small', t('staticScope'));
    const label = add(target, 'label', t('ignoreSpace'));
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.checked = normalize;
    toggle.onchange = () => { normalize = toggle.checked; refresh(); target.querySelector('input').focus(); };
    label.prepend(toggle);
    const [a,b] = panes.map(v => v.metadata);
    if (a.truncated || b.truncated) add(target, 'p', t('partialText'));
    let any = false;
    for (const pair of [null, ...pairs]) {
      const left = a.groups[pair ? pair.before?.group : 0] || [];
      const right = b.groups[pair ? pair.after?.group : 0] || [];
      const edits = difference(left, right);
      if (pair?.before && pair.after && pair.before.text !== pair.after.text) {
        edits.unshift([0, { kind: 'heading', text: pair.before.text }], [1, { kind: 'heading', text: pair.after.text }]);
      }
      if (!edits.length) continue;
      any = true;
      if (pair) {
        const button = add(target, 'button', (pair.after || pair.before).text);
        button.disabled = !(pair.before && panes[0].mode !== 'active' || pair.after && panes[1].mode !== 'active');
        button.onclick = () => jump(pair);
      } else add(target, 'h3', t('intro'));
      for (const [side, item] of edits) {
        const row = add(target, 'div', '');
        row.className = side ? 'inserted' : 'removed';
        const text = item.display ?? item.text;
        add(row, 'span', (side ? '+ ' : '− ') + t('block_' + item.kind) + ': ' + text);
        add(row, 'button', t('source')).onclick = () => openSource(panes[side].file, item.literal);
      }
    }
    if (!any) add(target, 'p', t('none'));
  };
})();
