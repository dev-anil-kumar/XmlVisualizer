// source.js — pretty-printed, syntax-highlighted XML source.
//
// Virtualized over lines; only visible lines are highlighted (with correct
// comment/CDATA continuation state precomputed cheaply up front). Supports
// indentation choice, minify, indentation-based folding, and line search.

import { VirtualList } from '../ui/virtual-list.js';
import { highlightXML } from '../core/highlight.js';
import { el } from '../core/utils.js';
import { iconSVG } from '../core/icons.js';
import { debounce } from '../core/utils.js';

const ROW_H = 21;

export class SourceView {
  constructor(host, app) {
    this.app = app;
    this.host = host;
    this.el = el('div', { class: 'view', id: 'view-source' });
    this.scroll = el('div', { class: 'code' });
    this.el.appendChild(this.scroll);
    host.appendChild(this.el);

    this.indent = 2;
    this.minified = false;
    this.wrap = false;
    this.lines = [];
    this.indents = [];
    this.startStates = [];
    this.htmlCache = new Map();
    this.folds = new Set();      // fold-start line numbers (collapsed)
    this.visible = [];           // visible line numbers
    this.matches = [];
    this.activeMatch = -1;
    this.query = '';
    this.built = false;
  }

  get wantsInspector() { return false; }

  mountToolbar(slot) {
    const search = el('div', { class: 'search' });
    search.innerHTML = `${iconSVG('search')}<input type="text" placeholder="Find in source…" spellcheck="false"/><span class="search__count"></span>`;
    const input = search.querySelector('input');
    this._searchInput = input;
    this._searchCount = search.querySelector('.search__count');
    input.value = this.query;
    input.oninput = debounce(() => this.search(input.value), 200);
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); this.gotoMatch(e.shiftKey ? -1 : 1); } };

    const nav = el('div', { class: 'search__nav' });
    const prev = el('button', { class: 'btn btn--icon btn--sm', title: 'Previous (Shift+Enter)', html: iconSVG('chevron') });
    prev.querySelector('svg').style.transform = 'rotate(-90deg)';
    const next = el('button', { class: 'btn btn--icon btn--sm', title: 'Next (Enter)', html: iconSVG('chevron') });
    next.querySelector('svg').style.transform = 'rotate(90deg)';
    prev.onclick = () => this.gotoMatch(-1);
    next.onclick = () => this.gotoMatch(1);
    nav.append(prev, next);

    const sep = el('div', { class: 'toolbar__sep' });

    const indentSel = el('select', { class: 'select', title: 'Indentation' });
    [['2', '2 spaces'], ['3', '3 spaces'], ['4', '4 spaces'], ['tab', 'Tabs']].forEach(([v, l]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = l; indentSel.appendChild(o);
    });
    indentSel.value = String(this.indent);
    indentSel.onchange = () => { this.indent = indentSel.value === 'tab' ? 'tab' : Number(indentSel.value); this.minified = false; this.rebuild(); };

    const minifyBtn = el('button', { class: 'btn btn--sm' + (this.minified ? ' is-active' : ''), html: `${iconSVG('minus')} Minify` });
    minifyBtn.onclick = () => { this.minified = !this.minified; minifyBtn.classList.toggle('is-active', this.minified); this.rebuild(); };

    const wrapBtn = el('button', { class: 'btn btn--icon btn--sm' + (this.wrap ? ' is-active' : ''), title: 'Toggle word wrap', html: iconSVG('wrap') });
    wrapBtn.onclick = () => { this.wrap = !this.wrap; wrapBtn.classList.toggle('is-active', this.wrap); this.scroll.classList.toggle('nowrap', !this.wrap); this._applyWrap(); };

    slot.append(search, nav, sep, indentSel, minifyBtn, wrapBtn);
  }

  async activate() {
    if (!this.built) await this.rebuild();
  }

  async rebuild() {
    const kind = this.minified ? 'minify' : 'format';
    const text = await this.app.request({ type: 'convert', kind, options: { indent: this.indent } });
    this.text = text;
    this.lines = text.split('\n');
    this.htmlCache.clear();
    this._computeMeta();
    this.folds.clear();
    this._computeVisible();
    this._gutterW = Math.max(44, String(this.lines.length).length * 9 + 26);
    this.scroll.style.setProperty('--gutter-w', this._gutterW + 'px');

    if (!this.vlist) {
      this.vlist = new VirtualList(this.scroll, {
        rowHeight: ROW_H,
        renderRow: (i) => this._renderLine(i),
      });
    }
    this.vlist.setTotal(this.visible.length);
    this.built = true;
    if (this.query) this.search(this.query);
    this._applyWrap();
  }

  _applyWrap() {
    // Word-wrap disabled by default for perf; when on, rows may exceed ROW_H,
    // so we simply toggle white-space and accept minor misalignment on wrapped
    // lines (kept optional).
    this.scroll.querySelectorAll('.code__text').forEach((t) => {
      t.style.whiteSpace = this.wrap ? 'pre-wrap' : 'pre';
    });
  }

  _computeMeta() {
    const n = this.lines.length;
    this.indents = new Array(n);
    this.startStates = new Array(n + 1);
    this.startStates[0] = 'normal';
    for (let i = 0; i < n; i++) {
      const line = this.lines[i];
      let ind = 0;
      while (ind < line.length && (line[ind] === ' ' || line[ind] === '\t')) ind++;
      this.indents[i] = ind;
      this.startStates[i + 1] = nextXMLState(line, this.startStates[i]);
    }
  }

  _computeVisible() {
    this.visible = [];
    const n = this.lines.length;
    let i = 0;
    while (i < n) {
      this.visible.push(i);
      if (this.folds.has(i)) {
        const baseIndent = this.indents[i];
        let j = i + 1;
        while (j < n && this.indents[j] > baseIndent) j++;
        i = j;
      } else {
        i++;
      }
    }
  }

  _foldable(lineNo) {
    const next = lineNo + 1;
    return next < this.lines.length && this.indents[next] > this.indents[lineNo]
      && this.lines[lineNo].trimEnd().endsWith('>')
      && !this.lines[lineNo].trimEnd().endsWith('/>');
  }

  _renderLine(vi) {
    const lineNo = this.visible[vi];
    if (lineNo === undefined) return null;
    const row = el('div', { class: 'code__line' });
    if (this.folds.has(lineNo)) row.classList.add('folded');
    if (this.matches.includes(lineNo)) row.classList.add(vi === this._activeVi() ? 'is-hit-active' : 'is-hit');

    const gutter = el('div', { class: 'code__gutter', text: String(lineNo + 1) });
    row.appendChild(gutter);

    if (this._foldable(lineNo)) {
      const fold = el('button', { class: 'code__fold', html: iconSVG(this.folds.has(lineNo) ? 'chevron' : 'chevron-down') });
      fold.onclick = (e) => { e.stopPropagation(); this._toggleFold(lineNo); };
      row.appendChild(fold);
    }

    const textEl = el('div', { class: 'code__text' });
    let html = this.htmlCache.get(lineNo);
    if (html === undefined) {
      html = highlightXML(this.lines[lineNo], this.startStates[lineNo]).html;
      this.htmlCache.set(lineNo, html);
    }
    textEl.innerHTML = html;
    if (this.wrap) textEl.style.whiteSpace = 'pre-wrap';
    row.appendChild(textEl);
    return row;
  }

  _activeVi() {
    if (this.activeMatch < 0) return -1;
    return this.visible.indexOf(this.matches[this.activeMatch]);
  }

  _toggleFold(lineNo) {
    if (this.folds.has(lineNo)) this.folds.delete(lineNo); else this.folds.add(lineNo);
    this._computeVisible();
    this.vlist.setTotal(this.visible.length);
  }

  foldAll() {
    this.folds.clear();
    for (let i = 0; i < this.lines.length; i++) if (this.indents[i] === this.indents[0] && this._foldable(i)) this.folds.add(i);
    // fold every foldable top-level+ block:
    for (let i = 0; i < this.lines.length; i++) if (this._foldable(i)) this.folds.add(i);
    this._computeVisible(); this.vlist.setTotal(this.visible.length);
  }
  unfoldAll() { this.folds.clear(); this._computeVisible(); this.vlist.setTotal(this.visible.length); }

  search(query) {
    this.query = query;
    this.matches = [];
    this.activeMatch = -1;
    if (query && query.length >= 1) {
      const q = query.toLowerCase();
      for (let i = 0; i < this.lines.length; i++) {
        if (this.lines[i].toLowerCase().includes(q)) this.matches.push(i);
      }
      if (this.matches.length) { this.activeMatch = 0; this._revealActive(); }
    }
    if (this._searchCount) this._searchCount.textContent = this.matches.length ? `${this.activeMatch + 1}/${this.matches.length}` : (query ? '0' : '');
    this.vlist && this.vlist.refresh();
  }

  gotoMatch(dir) {
    if (!this.matches.length) return;
    this.activeMatch = (this.activeMatch + dir + this.matches.length) % this.matches.length;
    if (this._searchCount) this._searchCount.textContent = `${this.activeMatch + 1}/${this.matches.length}`;
    this._revealActive();
    this.vlist.refresh();
  }

  _revealActive() {
    const lineNo = this.matches[this.activeMatch];
    // Unfold ancestors so the line is visible.
    let vi = this.visible.indexOf(lineNo);
    if (vi === -1) { this.unfoldAll(); vi = this.visible.indexOf(lineNo); }
    this.vlist.scrollToIndex(vi, 'center');
  }

  getText() {
    return { text: this.text || '', filename: this.app.baseName + (this.minified ? '.min.xml' : '.formatted.xml'), mime: 'application/xml' };
  }

  destroy() { this.vlist && this.vlist.destroy(); this.el.remove(); }
}

// Cheap comment/CDATA continuation-state scanner (no HTML generation).
function nextXMLState(line, state) {
  let i = 0;
  const n = line.length;
  while (i < n) {
    if (state === 'comment') {
      const e = line.indexOf('-->', i); if (e === -1) return 'comment'; i = e + 3; state = 'normal'; continue;
    }
    if (state === 'cdata') {
      const e = line.indexOf(']]>', i); if (e === -1) return 'cdata'; i = e + 3; state = 'normal'; continue;
    }
    const lt = line.indexOf('<', i);
    if (lt === -1) return 'normal';
    if (line.startsWith('<!--', lt)) { const e = line.indexOf('-->', lt + 4); if (e === -1) return 'comment'; i = e + 3; continue; }
    if (line.startsWith('<![CDATA[', lt)) { const e = line.indexOf(']]>', lt + 9); if (e === -1) return 'cdata'; i = e + 3; continue; }
    i = lt + 1;
  }
  return 'normal';
}
