// virtual-list.js — fixed-row-height windowed renderer.
//
// Renders only the rows visible in the scroll viewport (plus overscan), so a
// document with millions of rows still scrolls at 60fps. Rows are rebuilt on
// each scroll frame from a `renderRow(index)` callback — cheap because the
// window is only a few dozen rows.

import { rafThrottle } from '../core/utils.js';

export class VirtualList {
  /**
   * @param {HTMLElement} scrollEl the scrolling container
   * @param {object} opts { rowHeight, overscan, renderRow(index)->HTMLElement }
   */
  constructor(scrollEl, opts) {
    this.scrollEl = scrollEl;
    this.rowHeight = opts.rowHeight;
    this.overscan = opts.overscan ?? 8;
    this.renderRow = opts.renderRow;
    this.total = 0;

    this.scrollEl.classList.add('vlist');
    this.inner = document.createElement('div');
    this.inner.className = 'vlist__inner';
    this.inner.style.position = 'relative';
    this.viewport = document.createElement('div');
    this.viewport.style.position = 'absolute';
    this.viewport.style.top = '0';
    this.viewport.style.left = '0';
    this.viewport.style.right = '0';
    this.viewport.style.willChange = 'transform';
    this.inner.appendChild(this.viewport);
    this.scrollEl.appendChild(this.inner);

    this._onScroll = rafThrottle(() => this._render());
    this.scrollEl.addEventListener('scroll', this._onScroll, { passive: true });
  }

  setTotal(total) {
    this.total = total;
    // Browsers silently clamp element height above a cap (~17.9M px Firefox,
    // ~33.5M px Chrome). Past that a 1:1 scrollTop↔row mapping can't reach the
    // tail. When the true height exceeds a safe ceiling we compress the spacer
    // and switch _render/scrollToIndex to a proportional mapping. Below the
    // ceiling (the overwhelmingly common case) scale === 1 and behaviour is
    // exactly the simple linear mapping.
    const MAX = 10000000;
    const trueH = total * this.rowHeight;
    this._scale = trueH > MAX ? trueH / MAX : 1;
    this.inner.style.height = `${Math.min(trueH, MAX)}px`;
    this._render();
  }

  refresh() { this._render(true); }

  scrollToIndex(index, align = 'nearest') {
    if (this._scale > 1) {
      const clampedH = (this.total * this.rowHeight) / this._scale;
      const maxScroll = Math.max(1, clampedH - this.scrollEl.clientHeight);
      const frac = this.total > 1 ? index / (this.total - 1) : 0;
      this.scrollEl.scrollTop = frac * maxScroll;
      this._render();
      return;
    }
    const top = index * this.rowHeight;
    const h = this.scrollEl.clientHeight;
    const cur = this.scrollEl.scrollTop;
    if (align === 'center') {
      this.scrollEl.scrollTop = top - h / 2 + this.rowHeight / 2;
    } else if (top < cur) {
      this.scrollEl.scrollTop = top - 8;
    } else if (top + this.rowHeight > cur + h) {
      this.scrollEl.scrollTop = top - h + this.rowHeight + 8;
    }
    this._render();
  }

  _render() {
    const { scrollTop, clientHeight } = this.scrollEl;
    const visible = Math.ceil(clientHeight / this.rowHeight);
    let start, translateY;
    if (this._scale > 1) {
      // Proportional mapping: render a screenful (+overscan) at natural heights
      // positioned at the current scroll offset in the compressed spacer.
      const clampedH = (this.total * this.rowHeight) / this._scale;
      const maxScroll = Math.max(1, clampedH - clientHeight);
      const frac = Math.min(1, Math.max(0, scrollTop / maxScroll));
      start = Math.max(0, Math.round(frac * (this.total - visible)) - this.overscan);
      translateY = Math.max(0, scrollTop - this.overscan * this.rowHeight);
    } else {
      start = Math.max(0, Math.floor(scrollTop / this.rowHeight) - this.overscan);
      translateY = start * this.rowHeight;
    }
    const end = Math.min(this.total, start + visible + this.overscan * 2);

    const frag = document.createDocumentFragment();
    for (let i = start; i < end; i++) {
      const row = this.renderRow(i);
      if (!row) continue;
      row.style.position = 'absolute';
      row.style.top = `${(i - start) * this.rowHeight}px`;
      row.style.left = '0';
      row.style.right = '0';
      row.style.height = `${this.rowHeight}px`;
      frag.appendChild(row);
    }
    this.viewport.style.transform = `translateY(${translateY}px)`;
    this.viewport.replaceChildren(frag);
    this._start = start;
    this._end = end;
  }

  destroy() {
    this.scrollEl.removeEventListener('scroll', this._onScroll);
    this.scrollEl.replaceChildren();
  }
}
