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
  globalThis.createInspector = function (copy, size) {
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
      compareDocuments(target, panes, pairs, jump, changes);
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
    function health() {
      const target = el('health');
      target.replaceChildren(node('small', t('healthHint')));
      const old = !dual && panes.length === 2 ? panes[0].metadata.health : null;
      const now = panes.at(-1).metadata.health;
      const keys = new Set([...Object.keys(now), ...Object.keys(old || {})]);
      if (!keys.size) target.append(node('p', t('noIssues')));
      for (const key of keys) {
        const prior = old?.[key]?.count || 0, count = now[key]?.count || 0;
        target.append(node('h2', t(key) + ' · ' + (old ? prior + ' → ' : '') + count));
        if (now[key]?.examples.length) target.append(node('p', now[key].examples.join(', ')));
      }
    }
    function breakpoints() {
      const target = el('breakpoints');
      target.replaceChildren(node('small', t('breakHint')));
      const left = panes[0].metadata.breakpoints, right = panes.at(-1).metadata.breakpoints;
      const points = new Map([...left, ...right]);
      if (!points.size) target.append(node('p', t('none')));
      for (const px of [...points.keys()].sort((a,b) => a - b)) {
        const label = points.get(px).label;
        const side = !left.has(px) ? t('onlyAfter') : !right.has(px) ? t('onlyBefore') : '';
        target.append(node('h2', label + (side && !dual && panes[0].mode === panes.at(-1).mode ? ' · ' + side : '')));
        for (const value of [px - 1, px, px + 1]) {
          if (value < 240 || value > 3840) continue;
          const button = node('button', value + ' px');
          button.onclick = () => size(value);
          target.append(button);
        }
        if (dual || panes.length === 1) {
          const compare = node('button', t('adjacent'));
          compare.disabled = !dual && el('dual').dataset.unavailable === 'true';
          compare.onclick = () => size(Math.max(px - 1, 240), Math.min(px + 1, 3840));
          target.append(compare);
        }
      }
    }
    function resources() {
      const target = el('resourcesList');
      const query = el('resourceFilter').value.toLowerCase();
      target.replaceChildren();
      for (const view of panes) {
        const files = [...view.entries.values()];
        const loaded = files.filter(f => f.state === 'loaded');
        const hits = loaded.filter(f => f.cached).length;
        target.append(node('h2', t(view.side) + ' · ' + view.file.sha.slice(0, 8)));
        if (view.mode === 'repo') target.append(node('b', t('loaded') + ': ' + loaded.length + ' · ' + t('cacheHit') + ': ' + hits + ' · ' + t('transfer') + ': ' + view.transferred + ' B'));
        if (view.mode === 'active') target.append(node('small', t('detailsHint')));
        const visible = files.filter(f => (!el('errorsOnly').checked || !['loaded','scriptsOff','blocked'].includes(f.state)) &&
          (f.name + ' ' + (f.original || '')).toLowerCase().includes(query));
        if (!visible.length) target.append(node('p', t('none')));
        for (const { name, state, size, cached, original } of visible) {
          const detail = state === 'loaded' ? size + ' B' + (cached ? ' · ' + t('cacheHit') : '') : t(state === 'timeout' ? 'assetTimeout' : state);
          const row = node('p', name + ' · ' + detail);
          if (original && original !== name) row.prepend(node('small', original + ' →'));
          target.append(row);
        }
        if (view.count) {
          target.append(node('small', t('resourceHint')));
          const states = new Set(files.map(f => f.state));
          if (states.has('budget') || states.has('assetLarge')) target.append(node('p', t('limitsHint')));
          if (view.mode === 'repo' && (states.has('missing') || states.has('access'))) {
            const source = node('a', t('verifyAccess'));
            source.href = view.file.pinned;
            source.target = '_blank';
            source.rel = 'noopener noreferrer';
            target.append(source);
          }
        }
      }
    }
    function markdown() {
      return review.summary(panes.map(v => ({ file: v.file, side: t(v.side), width: v.width, height: v.height,
        mode: t(v.mode), count: t('failedCount') + ': ' + v.count })), el('notes').value);
    }
    function refresh() {
      if (panel.hidden || !panes.length) return;
      const key = el('tool').value;
      for (const name of ['outline','changes','assets','summary','health','breakpoints']) el(name).hidden = key !== name;
      if (key === 'health') health();
      if (key === 'breakpoints') breakpoints();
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
    el('resourceFilter').placeholder = t('filterResources');
    el('resourceFilter').oninput = resources;
    el('errorsOnly').onchange = resources;
    // A pasteable report without URLs, file names, private identifiers or raw errors.
    el('copyDetails').onclick = () => copy(panes.map(v => {
      const counts = new Map();
      for (const f of v.entries.values()) counts.set(f.state, (counts.get(f.state) || 0) + 1);
      return [t(v.side), t(v.mode), v.width + ' × ' + v.height, v.transferred + ' B',
        ...[...counts].map(([code, total]) => code + ': ' + total)].join(' · ');
    }).join('\n'));
    el('notes').oninput = refresh;
    el('markdown').onclick = () => copy(markdown());
    return { open, refresh, markdown, anchor: () => selected?.after?.anchor || '',
      resized() { if (!panel.hidden && el('tool').value === 'summary') refresh(); },
      set(next, twoWidths, anchor) {
        panes = next;
        dual = twoWidths;
        pairs = review.headings(next.length === 2 && !dual ? next[0].metadata.headings : [], next.at(-1).metadata.headings);
        selected = anchor && pairs.find(p => p.after?.anchor === anchor);
        if (selected) jump(selected);
        else if (anchor) for (const pane of next) {
          if (pane.mode !== 'active') pane.send({ type: 'JUMP', id: anchor });
        }
        refresh();
      }
    };
  };
})();
