// convert.js — XML → JSON with a JSON⇄YAML toggle.
//
// Conversion runs in the worker off the cached model. A settings popover
// exposes attribute prefix, text-node key, and type coercion. A fidelity banner
// warns when the chosen convention drops information (comments, PIs, CDATA
// distinction, node order) that JSON/YAML can't represent.

import { VirtualList } from '../ui/virtual-list.js';
import { highlightJSON, highlightYAML } from '../core/highlight.js';
import { NodeKind } from '../core/parser.js';
import { el, debounce, downloadText } from '../core/utils.js';
import { iconSVG } from '../core/icons.js';

const ROW_H = 21;

export class ConvertView {
  constructor(host, app) {
    this.app = app;
    this.host = host;
    this.el = el('div', { class: 'view', id: 'view-convert' });
    this.el.style.display = 'none';
    this.el.innerHTML = `<div class="tablewrap"><div class="errbar" id="lossy" style="display:none"></div><div style="position:relative;min-height:0" id="codeHost"><div class="code" id="convCode"></div></div></div>`;
    this.el.querySelector('.tablewrap').style.gridTemplateRows = 'auto 1fr';
    host.appendChild(this.el);
    this.scroll = this.el.querySelector('#convCode');
    this.format = 'json';
    this.opts = { attrPrefix: '@', textKey: '#text', coerceTypes: false, indent: 2 };
    this.query = '';
    this.matches = []; this.activeMatch = -1;
    this.built = false;
  }

  get wantsInspector() { return false; }

  mountToolbar(slot) {
    const seg = el('div', { class: 'segmented' });
    const jsonB = el('button', { class: 'segmented__btn' + (this.format === 'json' ? ' is-active' : ''), html: `${iconSVG('braces')}<span class="lbl">JSON</span>` });
    const yamlB = el('button', { class: 'segmented__btn' + (this.format === 'yaml' ? ' is-active' : ''), html: `<span class="lbl">YAML</span>` });
    jsonB.onclick = () => this._setFormat('json', seg);
    yamlB.onclick = () => this._setFormat('yaml', seg);
    seg.append(jsonB, yamlB);

    const search = el('div', { class: 'search' });
    search.innerHTML = `${iconSVG('search')}<input type="text" placeholder="Find…" spellcheck="false"/><span class="search__count"></span>`;
    this._searchInput = search.querySelector('input');
    this._searchCount = search.querySelector('.search__count');
    this._searchInput.oninput = debounce(() => this.search(this._searchInput.value), 200);
    this._searchInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); this.gotoMatch(e.shiftKey ? -1 : 1); } };

    const sep = el('div', { class: 'toolbar__sep' });
    const settingsBtn = el('button', { class: 'btn btn--icon btn--sm', title: 'Conversion settings', html: iconSVG('settings') });
    settingsBtn.onclick = () => this._openSettings();

    slot.append(seg, search, sep, settingsBtn);
  }

  _setFormat(fmt, seg) {
    this.format = fmt;
    seg.querySelectorAll('.segmented__btn').forEach((b, i) => b.classList.toggle('is-active', (i === 0) === (fmt === 'json')));
    this.rebuild();
  }

  async activate() { if (!this.built) await this.rebuild(); }

  async rebuild() {
    const text = await this.app.request({ type: 'convert', kind: this.format, options: this.opts });
    this.text = text;
    this.lines = text.split('\n');
    this.htmlCache = new Map();
    this.scroll.style.setProperty('--gutter-w', Math.max(44, String(this.lines.length).length * 9 + 26) + 'px');
    if (!this.vlist) this.vlist = new VirtualList(this.scroll, { rowHeight: ROW_H, renderRow: (i) => this._renderLine(i) });
    this.vlist.setTotal(this.lines.length);
    this._renderLossy();
    this.built = true;
    if (this.query) this.search(this.query);
  }

  _renderLossy() {
    const banner = this.el.querySelector('#lossy');
    const reasons = [];
    const nodes = this.app.model.nodes;
    if (nodes.some((n) => n.kind === NodeKind.COMMENT)) reasons.push('comments');
    if (nodes.some((n) => n.kind === NodeKind.PI)) reasons.push('processing instructions');
    if (nodes.some((n) => n.kind === NodeKind.CDATA)) reasons.push('CDATA vs text distinction');
    // mixed content (element with both text and element children)
    const mixed = nodes.some((n) => n.kind === NodeKind.ELEMENT &&
      n.children.some((c) => nodes[c].kind === NodeKind.TEXT) &&
      n.children.some((c) => nodes[c].kind === NodeKind.ELEMENT));
    if (mixed) reasons.push('mixed-content order');
    if (reasons.length) {
      banner.style.display = 'flex';
      banner.innerHTML = `${iconSVG('alert')}<span><b>Lossy conversion.</b> ${this.format.toUpperCase()} can't represent ${reasons.join(', ')}. Use the Source view for a faithful copy.</span>`;
    } else {
      banner.style.display = 'none';
    }
  }

  _renderLine(i) {
    const line = this.lines[i];
    if (line === undefined) return null;
    const row = el('div', { class: 'code__line' });
    if (this.matches.includes(i)) row.classList.add(i === this.matches[this.activeMatch] ? 'is-hit-active' : 'is-hit');
    row.appendChild(el('div', { class: 'code__gutter', text: String(i + 1) }));
    const t = el('div', { class: 'code__text' });
    let html = this.htmlCache.get(i);
    if (html === undefined) {
      html = (this.format === 'json' ? highlightJSON(line) : highlightYAML(line)).html;
      this.htmlCache.set(i, html);
    }
    t.innerHTML = html;
    row.appendChild(t);
    return row;
  }

  _openSettings() {
    const overlay = el('div', { class: 'overlay' });
    const modal = el('div', { class: 'modal' });
    const prefixes = ['@', '@_', '$'];
    const textKeys = ['#text', '$text', '_'];
    modal.innerHTML = `
      <div class="modal__head"><h3>Conversion settings</h3><span class="spacer"></span><button class="btn btn--icon" data-close>${iconSVG('close')}</button></div>
      <div class="modal__body">
        <div class="field"><label>Attribute prefix</label><div class="row-opts" id="optPrefix">
          ${prefixes.map((p) => `<button class="opt${this.opts.attrPrefix === p ? ' is-on' : ''}" data-v="${p}">${p}name</button>`).join('')}
        </div></div>
        <div class="field"><label>Text node key</label><div class="row-opts" id="optText">
          ${textKeys.map((k) => `<button class="opt${this.opts.textKey === k ? ' is-on' : ''}" data-v="${k}">${k}</button>`).join('')}
        </div></div>
        <div class="field"><label>Type coercion</label><div class="row-opts" id="optCoerce">
          <button class="opt${this.opts.coerceTypes ? ' is-on' : ''}" data-v="1">Numbers & booleans as typed values</button>
        </div></div>
        <div class="field"><label>Indentation</label><div class="row-opts" id="optIndent">
          ${[2, 3, 4].map((n) => `<button class="opt${this.opts.indent === n ? ' is-on' : ''}" data-v="${n}">${n} spaces</button>`).join('')}
        </div></div>
      </div>
      <div class="modal__foot"><button class="btn btn--primary" data-apply>Apply</button></div>`;
    overlay.appendChild(modal);
    document.getElementById('overlayRoot').appendChild(overlay);
    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    modal.querySelector('[data-close]').onclick = close;

    const single = (sel, apply) => modal.querySelectorAll(`${sel} .opt`).forEach((b) => b.onclick = () => {
      modal.querySelectorAll(`${sel} .opt`).forEach((x) => x.classList.remove('is-on')); b.classList.add('is-on'); apply(b.dataset.v);
    });
    single('#optPrefix', (v) => this.opts.attrPrefix = v);
    single('#optText', (v) => this.opts.textKey = v);
    single('#optIndent', (v) => this.opts.indent = Number(v));
    const coerceBtn = modal.querySelector('#optCoerce .opt');
    coerceBtn.onclick = () => { this.opts.coerceTypes = !this.opts.coerceTypes; coerceBtn.classList.toggle('is-on', this.opts.coerceTypes); };

    modal.querySelector('[data-apply]').onclick = () => { close(); this.htmlCache = new Map(); this.rebuild(); };
  }

  search(query) {
    this.query = query; this.matches = []; this.activeMatch = -1;
    if (query) {
      const q = query.toLowerCase();
      for (let i = 0; i < this.lines.length; i++) if (this.lines[i].toLowerCase().includes(q)) this.matches.push(i);
      if (this.matches.length) { this.activeMatch = 0; this.vlist.scrollToIndex(this.matches[0], 'center'); }
    }
    if (this._searchCount) this._searchCount.textContent = this.matches.length ? `${this.activeMatch + 1}/${this.matches.length}` : (query ? '0' : '');
    this.vlist && this.vlist.refresh();
  }
  gotoMatch(dir) {
    if (!this.matches.length) return;
    this.activeMatch = (this.activeMatch + dir + this.matches.length) % this.matches.length;
    this._searchCount.textContent = `${this.activeMatch + 1}/${this.matches.length}`;
    this.vlist.scrollToIndex(this.matches[this.activeMatch], 'center');
    this.vlist.refresh();
  }

  getText() {
    return { text: this.text || '', filename: this.app.baseName + '.' + this.format, mime: this.format === 'json' ? 'application/json' : 'text/yaml' };
  }

  destroy() { this.vlist && this.vlist.destroy(); this.el.remove(); }
}
