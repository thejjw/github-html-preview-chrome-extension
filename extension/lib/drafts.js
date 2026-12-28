// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const t = preferences.message, el = id => document.getElementById(id);
  /** In-memory drafts belong to the primary pinned document, not the comparison partner. */
  globalThis.reviewDrafts = function (dirty, copy, navigate, update) {
    const records = new Map();
    let key, primary, earlier, writeSummary, partner, protectedTab = false;
    const warn = event => { event.preventDefault(); event.returnValue = true; };
    function sync() {
      const protect = records.size > 0;
      if (protect !== protectedTab) {
        protectedTab = protect;
        if (protect) addEventListener('beforeunload', warn);
        else removeEventListener('beforeunload', warn);
        dirty(protect);
      }
      const previous = records.get(key)?.reviewed;
      el('priorReview').hidden = previous == null || previous === partner;
      el('priorReview').textContent = t('priorReview') + ' ' + (previous || t('noComparison'));
      earlier = [...records.values()].reverse().find(r => r.source === primary && r.key !== key && r.notes);
      el('carry').hidden = !earlier;
      if (earlier) el('carry').textContent = t('carry') + ' · ' + earlier.sha.slice(0, 8);
      el('drafts').replaceChildren(new Option(t('drafts') + ' (' + records.size + ')', ''),
        ...[...records.values()].map(r => new Option(r.path + ' @ ' + r.sha.slice(0, 8), r.key)));
      el('copyAll').disabled = records.size === 0;
      update();
    }
    function capture(event) {
      if (!key) return;
      const notes = el('notes').value;
      const reviewed = event.target === el('checked') ? (event.target.checked ? partner : null) : records.get(key)?.reviewed;
      if (!notes && reviewed == null) records.delete(key);
      else records.set(key, { key, notes, reviewed, ...writeSummary(), source: primary });
      sync();
    }
    el('checked').onchange = capture;
    el('notes').addEventListener('input', capture);
    el('drafts').onchange = event => {
      const item = records.get(event.target.value);
      if (item) navigate({ url: item.key, source: item.original, before: item.requested });
      event.target.value = '';
    };
    el('carry').onclick = () => {
      el('notes').value = [el('notes').value, earlier.notes].filter(Boolean).join('\n\n');
      el('notes').dispatchEvent(new Event('input'));
    };
    el('copyAll').onclick = () => {
      const all = [...records.values()].map(record => {
        const item = record.key === key ? { ...record, ...writeSummary() } : record;
        return { ...item, checked: item.reviewed != null && item.reviewed === item.before };
      });
      copy('## ' + t('summary') + '\n\n' + t('snapshot') + '\n\n' + all.map(item => '- [' + (item.checked ? 'x' : ' ') + '] ' +
        t(item.checked ? 'checked' : 'pendingReview') + '\n\n' + item.text).join('\n\n'));
    };
    return {
      checked: (url, before) => records.get(url)?.reviewed === (before || ''),
      noted: url => !!records.get(url)?.notes,
      set(file, comparison, summary) {
        partner = comparison;
        key = file.pinned;
        primary = file.base + '/' + file.path;
        writeSummary = summary;
        el('notes').value = records.get(key)?.notes || '';
        el('checked').disabled = comparison === null;
        el('checked').checked = comparison !== null && this.checked(key, comparison);
        sync();
      },
      clear() {
        records.clear();
        el('notes').value = '';
        el('checked').checked = false;
        sync();
      }
    };
  };
})();
