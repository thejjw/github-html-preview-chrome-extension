// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(() => {
  'use strict';
  const el = id => document.getElementById(id), t = preferences.message;
  /** Change the viewport without reparenting or reloading sandbox frames. */
  globalThis.createViewport = function (prefs, context, changed) {
    const paneRoot = el('panes');
    let views = [], dual = false, front = 1;
    let width = context?.width ?? prefs.width, height = context?.height ?? prefs.height;
    let secondary = 1280, previous;
    el('layout').value = context?.layout || prefs.layout;
    el('zoom').value = String(prefs.zoom);
    el('height').placeholder = t('auto');
    prefs.presets.forEach((item, i) => el('width').add(new Option(item.name, 'size-' + i)));
    function update() {
      const compare = views.length === 2 && !dual;
      const layout = compare ? el('layout').value : 'split';
      const stacked = layout !== 'split';
      const fraction = layout === 'overlay' ? Number(el('opacity').value) / 100 : front;
      el('dual').hidden = compare;
      el('dual').textContent = t(dual ? 'single' : 'dual');
      el('second').hidden = !dual;
      el('second').value = secondary;
      el('layout').hidden = !compare;
      el('swap').hidden = !stacked;
      el('swap').textContent = t(front ? 'before' : 'after');
      el('opacity').hidden = layout !== 'overlay';
      paneRoot.classList.toggle('stack', stacked);
      el('custom').hidden = [0,390,768,1280].includes(width);
      el('width').value = el('custom').hidden ? String(width) : 'custom';
      if (width) el('custom').value = width;
      el('height').value = height || '';
      for (const [i, view] of views.entries()) {
        const amount = stacked && i === 1 ? fraction : 1;
        view.section.style.opacity = amount;
        view.section.classList.toggle('top', i === 1);
        view.section.onscroll = stacked ? () => {
          const other = views[1 - i].section;
          if (other.scrollTop !== view.section.scrollTop) other.scrollTop = view.section.scrollTop;
          if (other.scrollLeft !== view.section.scrollLeft) other.scrollLeft = view.section.scrollLeft;
        } : null;
        view.section.style.zIndex = stacked ? String(i) : '';
        view.section.inert = stacked && (i === 1 ? amount === 0 : fraction > 0);
        view.section.style.visibility = stacked && (i === 1 ? fraction === 0 : fraction === 1) ? 'hidden' : '';
        view.band.classList.toggle('selected', stacked && !view.section.inert);
      }
      resize();
      if (stacked) {
        const reference = views.find(v => v.section.scrollTop || v.section.scrollLeft) || views[front];
        reference.section.onscroll();
      }
    }
    function resize() {
      for (const [i, v] of views.entries()) {
        const w = dual && i === 1 ? secondary : width;
        const room = v.section.clientWidth, tall = v.section.clientHeight;
        if (!room || !tall) continue;
        const scale = Number(el('zoom').value) / 100 || Math.min(1, w ? room / w : 1, height ? tall / height : 1);
        v.scale = scale;
        v.grip.tabIndex = 0;
        v.grip.setAttribute('role', 'slider');
        v.grip.setAttribute('aria-label', t('resize') + ' · ' + t(v.side));
        v.grip.setAttribute('aria-valuemin', '240');
        v.grip.setAttribute('aria-valuemax', '3840');
        v.grip.onkeydown = event => {
          if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
          event.preventDefault();
          const step = event.shiftKey ? 50 : 1;
          const next = event.key === 'Home' ? 240 : event.key === 'End' ? 3840 : v.width + (event.key === 'ArrowLeft' ? -step : step);
          if (dual && i === 1) secondary = review.clamp(next, 240, 3840);
          else width = review.clamp(next, 240, 3840);
          update();
        };
        v.width = w || Math.floor(room / scale);
        v.grip.setAttribute('aria-valuenow', review.clamp(v.width, 240, 3840));
        v.height = height || Math.floor(tall / scale);
        Object.assign(v.canvas.style, { width: v.width + 'px', height: v.height + 'px', transform: 'scale(' + scale + ')' });
        Object.assign(v.sheet.style, { width: Math.floor(v.width * scale) + 'px', height: Math.floor(v.height * scale) + 'px' });
        v.band.querySelector('code').textContent = v.width + ' × ' + v.height;
      }
      changed();
    }
    const observer = new ResizeObserver(resize);
    function show(next, isDual) {
      observer.disconnect();
      if (isDual && !dual) {
        previous = { width, height, zoom: el('zoom').value };
        width = 390;
        secondary = 1280;
        el('zoom').value = '0';
      } else if (dual && !isDual) {
        ({ width, height } = previous);
        el('zoom').value = previous.zoom;
      }
      dual = isDual;
      views = next;
      for (const [i, v] of views.entries()) {
        observer.observe(v.section);
        v.grip.onpointerdown = event => {
          const start = event.clientX, initial = v.width, scale = v.scale;
          v.grip.setPointerCapture(event.pointerId);
          v.grip.onpointermove = move => {
            const size = review.clamp(initial + 2 * (move.clientX - start) / scale, 240, 3840);
            if (dual && i === 1) secondary = size; else width = size;
            update();
          };
          v.grip.onlostpointercapture = () => { v.grip.onpointermove = null; };
        };
      }
      el('sizing').hidden = false;
      update();
    }
    el('layout').onchange = update;
    el('zoom').onchange = update;
    el('opacity').oninput = () => { front = Number(el('opacity').value) ? 1 : 0; update(); };
    el('swap').onclick = () => { front = 1 - front; el('opacity').value = front * 100; update(); };
    el('rotate').onclick = () => {
      const first = views[0];
      width = review.clamp(first.height, 240, 3840);
      height = review.clamp(first.width, 200, 3840);
      update();
    };
    el('width').onchange = event => {
      const value = event.target.value;
      if (value.startsWith('size-')) ({ width, height } = prefs.presets[Number(value.slice(5))]);
      else if (value === 'custom') {
        el('custom').hidden = false;
        el('custom').focus();
        el('custom').select();
        return;
      } else width = Number(value);
      update();
    };
    el('custom').onchange = event => { width = review.clamp(event.target.value, 240, 3840); update(); };
    el('second').onchange = event => { secondary = review.clamp(event.target.value, 240, 3840); update(); };
    el('height').onchange = event => { height = event.target.value ? review.clamp(event.target.value, 200, 3840) : 0; update(); };
    function setWidth(px, second) {
      width = review.clamp(px, 240, 3840);
      if (dual && second) secondary = review.clamp(second, 240, 3840);
      update();
    }
    el('actual').onclick = () => { el('zoom').value = '100'; update(); };
    return { show, setWidth, dimensions: () => ({ width, height }), layout: () => views.length === 2 && !dual ? el('layout').value : 'split' };
  };
})();
