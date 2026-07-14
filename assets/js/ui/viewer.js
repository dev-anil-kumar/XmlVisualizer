// viewer.js — the loaded-document workspace: sticky toolbar with the segmented
// view switcher, the five view surfaces sharing one parsed model, and the
// collapsible inspector.

import { el, clear } from '../core/utils.js';
import { iconSVG } from '../core/icons.js';
import { toast } from './toast.js';
import { copyToClipboard, downloadText } from '../core/utils.js';
import { Inspector } from './inspector.js';
import { SourceView } from '../views/source.js';
import { TreeView } from '../views/tree.js';
import { GraphView } from '../views/graph.js';
import { TableView } from '../views/table.js';
import { ConvertView } from '../views/convert.js';

const VIEWS = [
  { key: 'source', label: 'Source', icon: 'code', Cls: SourceView },
  { key: 'tree', label: 'Tree', icon: 'tree', Cls: TreeView },
  { key: 'graph', label: 'Graph', icon: 'graph', Cls: GraphView },
  { key: 'table', label: 'Table', icon: 'table', Cls: TableView },
  { key: 'convert', label: 'JSON / YAML', icon: 'convert', Cls: ConvertView },
];

export class Viewer {
  constructor(stage, app) {
    this.app = app;
    this.stage = stage;
    this.inspectorOpen = true;
    this._build();
  }

  _build() {
    clear(this.stage);
    this.el = el('div', { class: 'viewer' });

    // Toolbar
    this.toolbar = el('div', { class: 'toolbar' });
    this.seg = el('div', { class: 'segmented' });
    for (const v of VIEWS) {
      const b = el('button', { class: 'segmented__btn', dataset: { view: v.key }, html: `${iconSVG(v.icon)}<span class="lbl">${v.label}</span>` });
      b.onclick = () => this.switchTo(v.key);
      this.seg.appendChild(b);
    }
    this.extras = el('div', { class: 'toolbar__group' });
    const spacer = el('div', { class: 'toolbar__spacer' });
    const right = el('div', { class: 'toolbar__group' });

    this.inspectorBtn = el('button', { class: 'btn btn--icon', title: 'Toggle inspector', html: iconSVG('eye') });
    this.inspectorBtn.onclick = () => { this.inspectorOpen = !this.inspectorOpen; this._syncInspector(); };
    const copyBtn = el('button', { class: 'btn btn--sm', title: 'Copy current view', html: `${iconSVG('copy')} Copy` });
    const dlBtn = el('button', { class: 'btn btn--sm', title: 'Download current view', html: `${iconSVG('download')} Export` });
    copyBtn.onclick = () => this._copy();
    dlBtn.onclick = () => this._download();
    right.append(this.inspectorBtn, copyBtn, dlBtn);

    this.toolbar.append(this.seg, this.extras, spacer, right);

    // Content
    this.content = el('div', { class: 'content' });
    this.viewHost = el('div', { class: 'view-host' });
    this.inspectorEl = el('aside', { class: 'inspector' });
    this.content.append(this.viewHost, this.inspectorEl);

    this.el.append(this.toolbar, this.content);
    this.stage.appendChild(this.el);

    // Instantiate views + inspector.
    this.inspector = new Inspector(this.inspectorEl, this.app);
    this.views = {};
    for (const v of VIEWS) this.views[v.key] = new v.Cls(this.viewHost, this.app);

    requestAnimationFrame(() => this.el.classList.add('is-active'));
  }

  updateCounts() {
    const stats = this.app.model.stats;
    const set = (key, txt) => {
      const btn = this.seg.querySelector(`[data-view="${key}"]`);
      let c = btn.querySelector('.count');
      if (!c) { c = el('span', { class: 'count' }); btn.appendChild(c); }
      c.textContent = txt;
    };
    set('tree', compactCount(stats.elementCount));
    set('graph', compactCount(stats.elementCount));
  }

  async switchTo(key) {
    if (this.current === key) return;
    const prev = this.current;
    this.current = key;
    this.app.state.view = key;

    this.seg.querySelectorAll('.segmented__btn').forEach((b) => b.classList.toggle('is-active', b.dataset.view === key));
    for (const v of VIEWS) this.views[v.key].el.classList.toggle('is-active', v.key === key);
    // convert view uses display none/block via .is-active + inline; ensure display
    for (const v of VIEWS) {
      const vw = this.views[v.key];
      vw.el.style.display = v.key === key ? 'block' : 'none';
    }

    clear(this.extras);
    const view = this.views[key];
    view.mountToolbar(this.extras);
    this._syncInspector();
    try {
      await view.activate();
    } catch (err) {
      toast('Failed to render view: ' + err.message, 'err');
    }
    view.selectionChanged && view.selectionChanged();
  }

  get activeView() { return this.views[this.current]; }

  _syncInspector() {
    const wants = this.activeView && this.activeView.wantsInspector;
    const show = wants && this.inspectorOpen;
    this.content.classList.toggle('with-inspector', !!show);
    this.inspectorEl.style.display = show ? '' : 'none';
    this.inspectorBtn.style.display = wants ? '' : 'none';
    this.inspectorBtn.classList.toggle('is-active', !!show);
  }

  onSelect(id) {
    this.inspector.setNode(id);
    if (this.activeView && this.activeView.wantsInspector && !this.inspectorOpen) { this.inspectorOpen = true; this._syncInspector(); }
    this.activeView && this.activeView.selectionChanged && this.activeView.selectionChanged();
  }

  revealInActive(id) {
    if (this.activeView && this.activeView.revealNode) this.activeView.revealNode(id);
  }

  async _copy() {
    const { text } = this.activeView.getText();
    const ok = await copyToClipboard(text);
    toast(ok ? 'Copied to clipboard' : 'Copy failed', ok ? 'ok' : 'err');
  }
  _download() {
    const { text, filename, mime } = this.activeView.getText();
    downloadText(filename, text, mime);
    toast('Downloaded ' + filename);
  }

  destroy() {
    for (const k in this.views) this.views[k].destroy();
    this.el.remove();
  }
}

function compactCount(n) {
  if (n < 10000) return n.toLocaleString();
  if (n < 1000000) return Math.round(n / 1000) + 'k';
  return (n / 1000000).toFixed(1) + 'M';
}

export { VIEWS };
