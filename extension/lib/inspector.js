// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const el = id => document.getElementById(id), t = preferences.message;
  function node(tag, text) {
    const item = document.createElement(tag);
    item.textContent = text;
    return item;
  }
  /** Compare static references, never read the sandboxed document after rendering. */
  globalThis.createInspector = function (copy) {
    const panel = el('inspector');
    let panes = [], pairs = [], selected, dual = false;
    function jump(pair) {
      selected = pair;
      const first = panes[0], last = panes.at(-1);
      for (const [pane, heading] of [[first, pair.before], [last, pair.after]]) {
        if (heading && pane.mode !== 'active') pane.send({ type: 'JUMP', id: heading.id });
      }
      if (dual && pair.after && first.mode !== 'active') first.send({ type: 'JUMP', id: pair.after.id });
    }
    function list() {
      const target = el('headings'), query = el('filter').value.toLowerCase();
      target.replaceChildren();
      if (panes.some(p => p.mode === 'active')) target.append(node('p', t('jumpStatic')));
      for (const pair of pairs) {
        const { before, after } = pair, h = after || before;
        if (!h.text.toLowerCase().includes(query)) continue;
        const only = panes.length > 1 && !dual && !(before && after);
        const row = node('div', '');
        row.style.paddingInlineStart = (h.level - 1) * 8 + 'px';
        const button = node('button', h.text + (only ? ' · ' + t(before ? 'onlyBefore' : 'onlyAfter') : ''));
        button.disabled = !((before && panes[0].mode !== 'active') || (after && panes.at(-1).mode !== 'active'));
        button.classList.toggle('selected', selected === pair);
        button.onclick = () => {
          jump(pair);
          target.querySelector('.selected')?.classList.remove('selected');
          button.classList.add('selected');
        };
        row.append(button);
        const file = (after ? panes.at(-1) : panes[0]).file;
        if (h.anchor && !file.gist) {
          const link = node('button', '#');
          link.title = t('headingLink');
          link.setAttribute('aria-label', link.title + ': ' + h.text);
          link.onclick = () => copy(file.pinned + '#' + encodeURIComponent(h.anchor));
          row.append(link);
        }
        target.append(row);
      }
      if (!target.childElementCount) target.textContent = t('none');
    }
    function changes() {
      const target = el('changes');
      target.replaceChildren();
      if (panes.length < 2 || dual) { target.textContent = t('compareHint'); return; }
      const [left, right] = panes.map(v => v.metadata);
      const added = pairs.filter(pair => !pair.before).map(pair => pair.after.text);
      const removed = pairs.filter(pair => !pair.after).map(pair => pair.before.text);
      for (const key of ['headings','images','styles','scripts','origins']) {
        const a = new Set(left[key]), b = new Set(right[key]);
        const plus = key === 'headings' ? added : [...b].filter(x => !a.has(x));
        const minus = key === 'headings' ? removed : [...a].filter(x => !b.has(x));
        target.append(node('h2', t(key) + '  +' + plus.length + '  −' + minus.length));
        for (const name of plus) target.append(node('p', '+ ' + name));
        for (const name of minus) target.append(node('p', '− ' + name));
      }
      target.append(node('small', t('discovery')));
    }
    function resources() {
      const target = el('assets');
      target.replaceChildren();
      for (const view of panes) {
        const files = [...view.entries.values()];
        const loaded = files.filter(f => f.state === 'loaded');
        const bytes = loaded.reduce((n, f) => n + f.size, 0);
        target.append(node('h2', t(view.side) + ' · ' + view.file.sha.slice(0, 8)));
        if (view.mode === 'repo') target.append(node('b', t('loaded') + ': ' + loaded.length + ' · ' + bytes + ' B'));
        if (view.mode === 'active') target.append(node('small', t('detailsHint')));
        if (!files.length) target.append(node('p', t('none')));
        for (const { name, state, size } of files) {
          const detail = state === 'loaded' ? size + ' B' : t(state === 'timeout' ? 'assetTimeout' : state);
          const row = node('p', name + ' · ' + detail);
          target.append(row);
        }
        if (view.count) target.append(node('small', t('resourceHint')));
      }
    }
    function markdown() {
      return review.summary(panes.map(v => ({ file: v.file, side: t(v.side), width: v.width, height: v.height,
        mode: t(v.mode), count: t('failedCount') + ': ' + v.count })), el('notes').value);
    }
    function refresh() {
      if (panel.hidden || !panes.length) return;
      const key = el('tool').value;
      for (const name of ['outline','changes','assets','summary']) el(name).hidden = key !== name;
      if (key === 'outline') list();
      if (key === 'changes') changes();
      if (key === 'assets') resources();
      if (key === 'summary') el('result').textContent = markdown();
    }
    function open(key, focus = true) {
      panel.hidden = !key;
      el('tools').setAttribute('aria-expanded', String(Boolean(key)));
      if (key) {
        el('tool').value = key;
        refresh();
        if (focus) el(key === 'outline' ? 'filter' : 'tool').focus();
      } else el('tools').focus();
    }
    el('tools').onclick = () => open(panel.hidden ? el('tool').value : '');
    el('close').onclick = () => open('');
    el('tool').onchange = refresh;
    el('filter').placeholder = t('find');
    el('filter').oninput = list;
    el('notes').oninput = refresh;
    el('markdown').onclick = () => copy(markdown());
    return { open, refresh, anchor: () => selected?.after?.anchor || '',
      resized() { if (!panel.hidden && el('tool').value === 'summary') refresh(); },
      set(next, twoWidths, anchor) {
        panes = next;
        dual = twoWidths;
        pairs = review.headings(next.length === 2 && !dual ? next[0].metadata.headings : [], next.at(-1).metadata.headings);
        selected = anchor && pairs.find(p => p.after?.anchor === anchor);
        if (selected) jump(selected);
        refresh();
      }
    };
  };
})();
