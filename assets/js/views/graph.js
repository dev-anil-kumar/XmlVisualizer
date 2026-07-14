// graph.js — jsoncrack-style node-link overview.
//
// Elements become boxes; nesting becomes edges. Pan (drag), zoom (wheel /
// buttons), fit-to-screen, node search-and-center, and PNG/SVG export. Gated
// behind an element-count check with a "render anyway" escape hatch so huge
// documents don't lock up the tab.

import { layoutGraph } from '../core/graph-layout.js';
import { NodeKind } from '../core/parser.js';
import { el } from '../core/utils.js';
import { iconSVG } from '../core/icons.js';
import { downloadText, downloadBlob } from '../core/utils.js';
import { toast } from '../ui/toast.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const GATE_LIMIT = 2500;
const HARD_CAP = 6000;

export class GraphView {
  constructor(host, app) {
    this.app = app;
    this.host = host;
    this.el = el('div', { class: 'view', id: 'view-graph' });
    this.wrap = el('div', { class: 'graphwrap' });
    this.el.appendChild(this.wrap);
    host.appendChild(this.el);
    this.t = { x: 40, y: 40, k: 1 };
    this.forced = false;
    this.built = false;
  }

  get wantsInspector() { return true; }
  get nodes() { return this.app.model.nodes; }

  mountToolbar(slot) {
    const search = el('div', { class: 'search' });
    search.innerHTML = `${iconSVG('search')}<input type="text" placeholder="Find & center a node…" spellcheck="false"/><span class="search__count"></span>`;
    this._searchInput = search.querySelector('input');
    this._searchCount = search.querySelector('.search__count');
    this._searchInput.oninput = () => this.search(this._searchInput.value);
    this._searchInput.onkeydown = (e) => { if (e.key === 'Enter') this.gotoMatch(e.shiftKey ? -1 : 1); };
    const sep = el('div', { class: 'toolbar__sep' });
    const pngBtn = el('button', { class: 'btn btn--sm', title: 'Export PNG', html: `${iconSVG('download')} PNG` });
    const svgBtn = el('button', { class: 'btn btn--sm', title: 'Export SVG', html: `${iconSVG('download')} SVG` });
    pngBtn.onclick = () => this.exportPNG();
    svgBtn.onclick = () => this.exportSVG();
    slot.append(search, sep, pngBtn, svgBtn);
  }

  async activate() {
    if (this.built) return;
    const elementCount = this.app.model.stats.elementCount;
    if (elementCount > GATE_LIMIT && !this.forced) return this._renderGate(elementCount);
    this._renderGraph();
    this.built = true;
  }

  _elementCount() { return this.app.model.stats.elementCount; }

  _renderGate(count) {
    this.wrap.replaceChildren();
    const gate = el('div', { class: 'gate' });
    gate.innerHTML = `<div class="gate__card">${iconSVG('alert')}
      <h3>Large document</h3>
      <p>This file has <b>${count.toLocaleString()}</b> elements. Rendering them all as a graph may be slow. We'll draw the first ${HARD_CAP.toLocaleString()} nodes.</p>
      <button class="btn btn--primary" id="renderAnyway">${iconSVG('graph')} Render graph anyway</button></div>`;
    gate.querySelector('#renderAnyway').onclick = () => { this.forced = true; this._renderGraph(); this.built = true; };
    this.wrap.appendChild(gate);
  }

  _renderGraph() {
    this.wrap.replaceChildren();
    const layout = layoutGraph(this.nodes, this.app.model.rootIds, { maxNodes: HARD_CAP });
    this.layout = layout;
    this.nodeById = new Map(layout.nodes.map((g) => [g.id, g]));

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    this.svg = svg;
    const g = document.createElementNS(SVG_NS, 'g');
    this.gRoot = g;
    svg.appendChild(g);

    // Edges.
    const edgeG = document.createElementNS(SVG_NS, 'g');
    for (const e of layout.edges) {
      const a = this.nodeById.get(e.from), b = this.nodeById.get(e.to);
      if (!a || !b) continue;
      const p = document.createElementNS(SVG_NS, 'path');
      const x1 = a.x + a.w, y1 = a.y, x2 = b.x, y2 = b.y;
      const dx = Math.max(24, (x2 - x1) / 2);
      p.setAttribute('d', `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`);
      p.setAttribute('class', 'gedge');
      edgeG.appendChild(p);
    }
    g.appendChild(edgeG);

    // Nodes.
    const nodeG = document.createElementNS(SVG_NS, 'g');
    this.nodeEls = new Map();
    const frag = document.createDocumentFragment();
    for (const node of layout.nodes) {
      const ng = document.createElementNS(SVG_NS, 'g');
      ng.setAttribute('class', 'gnode');
      ng.setAttribute('transform', `translate(${node.x},${node.y - node.h / 2})`);
      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('width', node.w); rect.setAttribute('height', node.h);
      rect.setAttribute('rx', '9'); rect.setAttribute('class', 'gnode-box');
      ng.appendChild(rect);
      const label = document.createElementNS(SVG_NS, 'text');
      label.setAttribute('x', 12); label.setAttribute('y', node.sub ? 18 : 27);
      label.setAttribute('class', 'gnode-label'); label.textContent = node.label;
      ng.appendChild(label);
      if (node.sub) {
        const sub = document.createElementNS(SVG_NS, 'text');
        sub.setAttribute('x', 12); sub.setAttribute('y', 33);
        sub.setAttribute('class', 'gnode-sub'); sub.textContent = node.sub;
        ng.appendChild(sub);
      }
      if (node.attrCount) {
        const badge = document.createElementNS(SVG_NS, 'text');
        badge.setAttribute('x', node.w - 10); badge.setAttribute('y', 15);
        badge.setAttribute('text-anchor', 'end'); badge.setAttribute('class', 'gnode-badge');
        badge.textContent = `@${node.attrCount}`;
        ng.appendChild(badge);
      }
      ng.addEventListener('click', (ev) => { ev.stopPropagation(); this.app.selectNode(node.id); this.centerNode(node.id); });
      this.nodeEls.set(node.id, ng);
      frag.appendChild(ng);
    }
    nodeG.appendChild(frag);
    g.appendChild(nodeG);

    this.wrap.appendChild(svg);

    if (layout.truncated) {
      const note = el('div', { class: 'graph-zoom', style: { left: 'auto', right: '16px', top: '16px', bottom: 'auto' } });
      note.textContent = `Showing first ${layout.total.toLocaleString()} nodes`;
      this.wrap.appendChild(note);
    }

    this._buildControls();
    this._bindPanZoom();
    requestAnimationFrame(() => this.fit());
  }

  _buildControls() {
    const controls = el('div', { class: 'graph-controls' });
    const zin = el('button', { class: 'btn btn--icon btn--sm', title: 'Zoom in', html: iconSVG('plus') });
    const zout = el('button', { class: 'btn btn--icon btn--sm', title: 'Zoom out', html: iconSVG('minus') });
    const fit = el('button', { class: 'btn btn--icon btn--sm', title: 'Fit to screen', html: iconSVG('fit') });
    zin.onclick = () => this.zoomBy(1.25); zout.onclick = () => this.zoomBy(0.8); fit.onclick = () => this.fit();
    controls.append(zin, zout, fit);
    this.wrap.appendChild(controls);
    this.zoomLabel = el('div', { class: 'graph-zoom' });
    this.wrap.appendChild(this.zoomLabel);
  }

  _apply() {
    this.gRoot.setAttribute('transform', `translate(${this.t.x},${this.t.y}) scale(${this.t.k})`);
    if (this.zoomLabel) this.zoomLabel.textContent = `${Math.round(this.t.k * 100)}%`;
  }

  _bindPanZoom() {
    const svg = this.svg;
    let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    svg.addEventListener('pointerdown', (e) => {
      dragging = true; sx = e.clientX; sy = e.clientY; ox = this.t.x; oy = this.t.y;
      svg.classList.add('grabbing'); svg.setPointerCapture(e.pointerId);
    });
    svg.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      this.t.x = ox + (e.clientX - sx); this.t.y = oy + (e.clientY - sy); this._apply();
    });
    const stop = (e) => { dragging = false; svg.classList.remove('grabbing'); try { svg.releasePointerCapture(e.pointerId); } catch {} };
    svg.addEventListener('pointerup', stop);
    svg.addEventListener('pointercancel', stop);
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      this._zoomAt(mx, my, factor);
    }, { passive: false });
  }

  _zoomAt(mx, my, factor) {
    const k2 = clamp(this.t.k * factor, 0.05, 3);
    const f = k2 / this.t.k;
    this.t.x = mx - (mx - this.t.x) * f;
    this.t.y = my - (my - this.t.y) * f;
    this.t.k = k2; this._apply();
  }

  zoomBy(factor) {
    const rect = this.svg.getBoundingClientRect();
    this._zoomAt(rect.width / 2, rect.height / 2, factor);
  }

  fit() {
    const rect = this.svg.getBoundingClientRect();
    if (!rect.width) return;
    const pad = 50;
    const k = clamp(Math.min((rect.width - pad) / this.layout.width, (rect.height - pad) / this.layout.height), 0.05, 1.4);
    this.t.k = k;
    this.t.x = (rect.width - this.layout.width * k) / 2;
    this.t.y = (rect.height - this.layout.height * k) / 2;
    this._apply();
  }

  centerNode(id) {
    const node = this.nodeById.get(id);
    if (!node) return;
    const rect = this.svg.getBoundingClientRect();
    const k = Math.max(this.t.k, 0.6);
    this.t.k = k;
    this.t.x = rect.width / 2 - (node.x + node.w / 2) * k;
    this.t.y = rect.height / 2 - node.y * k;
    this._apply();
    this.selectionChanged();
  }

  selectionChanged() {
    if (!this.nodeEls) return;
    this.nodeEls.forEach((elm, id) => elm.classList.toggle('is-active', id === this.app.selectedId));
  }

  search(q) {
    if (!this.nodeEls) return;
    this.matches = [];
    const query = q.trim().toLowerCase();
    this.nodeEls.forEach((elm, id) => {
      const node = this.nodeById.get(id);
      const hit = query && (node.label.toLowerCase().includes(query) || (node.sub && node.sub.toLowerCase().includes(query)));
      elm.classList.toggle('is-hit', !!hit);
      if (hit) this.matches.push(id);
    });
    this.activeMatch = this.matches.length ? 0 : -1;
    if (this._searchCount) this._searchCount.textContent = this.matches.length ? `${1}/${this.matches.length}` : (query ? '0' : '');
    if (this.matches.length) this.centerNode(this.matches[0]);
  }

  gotoMatch(dir) {
    if (!this.matches || !this.matches.length) return;
    this.activeMatch = (this.activeMatch + dir + this.matches.length) % this.matches.length;
    this._searchCount.textContent = `${this.activeMatch + 1}/${this.matches.length}`;
    this.app.selectNode(this.matches[this.activeMatch]);
    this.centerNode(this.matches[this.activeMatch]);
  }

  _serializeSVG() {
    const clone = this.svg.cloneNode(true);
    clone.setAttribute('xmlns', SVG_NS);
    clone.setAttribute('width', this.layout.width);
    clone.setAttribute('height', this.layout.height);
    clone.querySelector('g').setAttribute('transform', 'translate(10,10)');
    // Inline computed colors so the exported file is self-contained.
    const cs = getComputedStyle(document.documentElement);
    const style = document.createElementNS(SVG_NS, 'style');
    style.textContent = `
      .gedge{fill:none;stroke:${cs.getPropertyValue('--border-strong')};stroke-width:1.5}
      .gnode-box{fill:${cs.getPropertyValue('--panel')};stroke:${cs.getPropertyValue('--border-strong')};stroke-width:1.5}
      .gnode-label{fill:${cs.getPropertyValue('--tok-tag')};font-family:monospace;font-size:13px;font-weight:600}
      .gnode-sub{fill:${cs.getPropertyValue('--fg-muted')};font-family:monospace;font-size:11px}
      .gnode-badge{fill:${cs.getPropertyValue('--fg-faint')};font-family:monospace;font-size:10px}`;
    clone.insertBefore(style, clone.firstChild);
    const bg = document.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('width', this.layout.width); bg.setAttribute('height', this.layout.height);
    bg.setAttribute('fill', cs.getPropertyValue('--bg-grid'));
    clone.insertBefore(bg, clone.querySelector('g'));
    return new XMLSerializer().serializeToString(clone);
  }

  exportSVG() {
    downloadText(this.app.baseName + '.graph.svg', this._serializeSVG(), 'image/svg+xml');
    toast('Exported SVG');
  }

  exportPNG() {
    const svgStr = this._serializeSVG();
    const scale = 2;
    const img = new Image();
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgStr);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = this.layout.width * scale; canvas.height = this.layout.height * scale;
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      canvas.toBlob((blob) => { downloadBlob(this.app.baseName + '.graph.png', blob); toast('Exported PNG'); });
    };
    img.onerror = () => toast('PNG export failed', 'err');
    img.src = url;
  }

  getText() { return { text: this._serializeSVG(), filename: this.app.baseName + '.graph.svg', mime: 'image/svg+xml' }; }

  destroy() { this.el.remove(); }
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
