// tree.js — interactive, virtualized element tree.
//
// The visible rows are a flattened projection of the parsed model that respects
// the current expand/collapse state. Attributes render as first-class inline
// key/value pairs (never as pseudo-children). Leaf values get a detected type
// chip; embedded JSON/HTML is surfaced in the inspector. Windowed so even a
// multi-million-node tree scrolls smoothly.

import { VirtualList } from '../ui/virtual-list.js';
import { NodeKind, getTextContent } from '../core/parser.js';
import { detectType, TYPE_FAMILY, colorSwatch } from '../core/detect.js';
import { el, debounce } from '../core/utils.js';
import { iconSVG } from '../core/icons.js';

const ROW_H = 28;
const INDENT = 18;

export class TreeView {
  constructor(host, app) {
    this.app = app;
    this.host = host;
    this.el = el('div', { class: 'view', id: 'view-tree' });
    this.scroll = el('div', { class: 'tree' });
    this.el.appendChild(this.scroll);
    host.appendChild(this.el);

    this.expanded = new Set();
    this.rows = [];
    this.valueCache = new Map();
    this.matches = [];
    this.activeMatch = -1;
    this.query = '';
    this.built = false;
  }

  get wantsInspector() { return true; }
  get nodes() { return this.app.model.nodes; }

  mountToolbar(slot) {
    const search = el('div', { class: 'search' });
    search.innerHTML = `${iconSVG('search')}<input type="text" placeholder="Find names, values, attributes…" spellcheck="false"/><span class="search__count"></span>`;
    const input = search.querySelector('input');
    this._searchInput = input; this._searchCount = search.querySelector('.search__count');
    input.value = this.query;
    input.oninput = debounce(() => this.search(input.value), 220);
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); this.gotoMatch(e.shiftKey ? -1 : 1); } };
    const nav = el('div', { class: 'search__nav' });
    const prev = el('button', { class: 'btn btn--icon btn--sm', title: 'Previous', html: iconSVG('chevron') });
    prev.querySelector('svg').style.transform = 'rotate(-90deg)';
    const next = el('button', { class: 'btn btn--icon btn--sm', title: 'Next', html: iconSVG('chevron') });
    next.querySelector('svg').style.transform = 'rotate(90deg)';
    prev.onclick = () => this.gotoMatch(-1); next.onclick = () => this.gotoMatch(1);
    nav.append(prev, next);

    const sep = el('div', { class: 'toolbar__sep' });
    const expandBtn = el('button', { class: 'btn btn--icon btn--sm', title: 'Expand all', html: iconSVG('expand') });
    const collapseBtn = el('button', { class: 'btn btn--icon btn--sm', title: 'Collapse all', html: iconSVG('collapse') });
    expandBtn.onclick = () => this.expandAll();
    collapseBtn.onclick = () => this.collapseAll();

    const depthSel = el('select', { class: 'select', title: 'Expand to depth' });
    depthSel.innerHTML = `<option value="">Depth…</option>` + [1, 2, 3, 4, 5].map((d) => `<option value="${d}">Depth ${d}</option>`).join('');
    depthSel.onchange = () => { if (depthSel.value) this.expandToDepth(Number(depthSel.value)); depthSel.value = ''; };

    slot.append(search, nav, sep, expandBtn, collapseBtn, depthSel);
  }

  async activate() {
    if (!this.built) {
      this._defaultExpand();
      this._buildList();
      this.built = true;
    }
  }

  _defaultExpand() {
    this.expanded.clear();
    const total = this.nodes.length;
    if (total <= 400) { // expand everything for small docs
      for (const n of this.nodes) if (n.kind === NodeKind.ELEMENT && this._isBranch(n)) this.expanded.add(n.id);
    } else {
      this._expandDepth(2);
    }
  }

  _expandDepth(maxDepth) {
    for (const n of this.nodes) {
      if (n.kind === NodeKind.ELEMENT && this._isBranch(n) && n.depth < maxDepth) this.expanded.add(n.id);
    }
  }

  _isBranch(node) {
    return node.children.some((cid) => this.nodes[cid].kind === NodeKind.ELEMENT);
  }

  _renderableChildren(node) {
    return node.children.filter((cid) => {
      const k = this.nodes[cid].kind;
      return k === NodeKind.ELEMENT || k === NodeKind.COMMENT || k === NodeKind.CDATA || k === NodeKind.PI || k === NodeKind.TEXT;
    });
  }

  _buildList() {
    const rows = [];
    const roots = this.app.model.rootIds;
    const stack = [];
    for (let i = roots.length - 1; i >= 0; i--) stack.push({ id: roots[i], depth: 0 });
    while (stack.length) {
      const { id, depth } = stack.pop();
      const n = this.nodes[id];
      if (n.kind === NodeKind.DECLARATION || n.kind === NodeKind.DOCTYPE) { rows.push({ id, depth }); continue; }
      rows.push({ id, depth });
      if (n.kind === NodeKind.ELEMENT && this._isBranch(n) && this.expanded.has(id)) {
        const kids = this._renderableChildren(n);
        for (let i = kids.length - 1; i >= 0; i--) stack.push({ id: kids[i], depth: depth + 1 });
      }
    }
    this.rows = rows;
    if (!this.vlist) {
      this.vlist = new VirtualList(this.scroll, { rowHeight: ROW_H, renderRow: (i) => this._renderRow(i) });
      this._bindKeys();
    }
    this.vlist.setTotal(rows.length);
  }

  _renderRow(i) {
    const desc = this.rows[i];
    if (!desc) return null;
    const n = this.nodes[desc.id];
    const row = el('div', { class: 'row', dataset: { id: String(desc.id) } });
    row.style.paddingLeft = (10 + desc.depth * INDENT) + 'px';
    if (desc.id === this.app.selectedId) row.classList.add('is-selected');
    if (this.matches.includes(desc.id)) {
      if (this.activeMatch >= 0 && this.matches[this.activeMatch] === desc.id) row.style.background = 'var(--accent-soft)';
    }

    const isBranch = n.kind === NodeKind.ELEMENT && this._isBranch(n);
    const twist = el('button', { class: 'row__twist' + (isBranch ? (this.expanded.has(desc.id) ? ' open' : '') : ' leaf'), html: iconSVG('chevron') });
    if (isBranch) twist.onclick = (e) => { e.stopPropagation(); this.toggle(desc.id); };
    row.appendChild(twist);

    if (n.kind === NodeKind.ELEMENT) this._renderElement(row, n, isBranch);
    else if (n.kind === NodeKind.TEXT) this._renderText(row, n);
    else if (n.kind === NodeKind.COMMENT) row.appendChild(el('span', { class: 'row__comment', text: `<!-- ${trunc(n.value.trim(), 80)} -->` }));
    else if (n.kind === NodeKind.CDATA) this._renderCData(row, n);
    else if (n.kind === NodeKind.PI) row.appendChild(el('span', { class: 'row__pi-label', text: `<?${n.name} ${trunc(n.value, 60)}?>` }));
    else if (n.kind === NodeKind.DECLARATION) row.appendChild(el('span', { class: 'row__pi-label', text: `<?xml ${n.value}?>` }));
    else if (n.kind === NodeKind.DOCTYPE) row.appendChild(el('span', { class: 'row__comment', text: `<!DOCTYPE ${trunc(n.value, 70)}>` }));

    row.onclick = () => this.app.selectNode(desc.id);
    return row;
  }

  _renderElement(row, n, isBranch) {
    const tag = el('span', { class: 'row__tag' });
    if (n.prefix) { tag.appendChild(el('span', { class: 'ns', text: n.prefix + ':' })); tag.appendChild(document.createTextNode(n.local)); }
    else tag.textContent = n.name;
    row.append(el('span', { class: 'row__punct', text: '<' }), tag);

    // Inline attributes (first-class).
    if (n.attributes && n.attributes.length) {
      const attrs = el('span', { class: 'row__attrs' });
      const shown = n.attributes.slice(0, 6);
      for (const a of shown) {
        const at = el('span', { class: 'row__attr' });
        at.append(el('b', { text: a.name }), el('span', { class: 'row__eq', text: '=' }), el('i', { text: `"${trunc(a.value, 32)}"` }));
        attrs.appendChild(at);
      }
      if (n.attributes.length > 6) attrs.appendChild(el('span', { class: 'row__punct', text: `+${n.attributes.length - 6}` }));
      row.appendChild(attrs);
    }

    if (isBranch) {
      row.appendChild(el('span', { class: 'row__punct', text: '>' }));
      if (!this.expanded.has(n.id)) {
        const badges = el('span', { class: 'row__badges' });
        const childCount = n.children.filter((c) => this.nodes[c].kind === NodeKind.ELEMENT).length;
        badges.appendChild(el('span', { class: 'count-badge', text: `${childCount} ${childCount === 1 ? 'child' : 'children'}` }));
        row.appendChild(badges);
      }
    } else {
      const value = this._elementValue(n.id);
      if (value === '') {
        row.appendChild(el('span', { class: 'row__punct', text: '/>' }));
      } else {
        row.appendChild(el('span', { class: 'row__punct', text: '>' }));
        const det = detectType(value);
        const valEl = el('span', { class: 'row__value' + (det.type === 'string' || det.type === 'text-long' ? ' str' : ''), text: trunc(value, 60) });
        row.appendChild(valEl);
        row.appendChild(el('span', { class: 'row__punct', text: `</${n.name}>` }));
        this._appendChip(row, det, value);
      }
    }
  }

  _renderText(row, n) {
    const det = detectType(n.value);
    row.appendChild(el('span', { class: 'row__value str', text: `"${trunc(n.value.trim(), 80)}"` }));
    this._appendChip(row, det, n.value);
  }

  _renderCData(row, n) {
    row.appendChild(el('span', { class: 'row__cdata-label', text: 'CDATA' }));
    const det = detectType(n.value);
    row.appendChild(el('span', { class: 'row__value', text: trunc(n.value.trim(), 70) }));
    this._appendChip(row, det, n.value);
  }

  _appendChip(row, det, value) {
    if (det.type === 'string' || det.type === 'empty') return;
    const family = TYPE_FAMILY[det.type] || 'muted';
    const chip = el('span', { class: `chip chip--${family}`, text: det.label });
    const sw = colorSwatch(value);
    if (sw) { const s = el('span', { class: 'swatch' }); s.style.background = sw; chip.prepend(s); }
    const badges = row.querySelector('.row__badges') || row.appendChild(el('span', { class: 'row__badges' }));
    badges.appendChild(chip);
  }

  _elementValue(id) {
    if (this.valueCache.has(id)) return this.valueCache.get(id);
    const v = getTextContent(this.nodes, this.nodes[id]).trim();
    this.valueCache.set(id, v);
    return v;
  }

  toggle(id) {
    if (this.expanded.has(id)) this.expanded.delete(id); else this.expanded.add(id);
    this._buildList();
  }

  expandAll() {
    for (const n of this.nodes) if (n.kind === NodeKind.ELEMENT && this._isBranch(n)) this.expanded.add(n.id);
    this._buildList();
  }
  collapseAll() { this.expanded.clear(); this._buildList(); }
  expandToDepth(d) {
    this.expanded.clear(); this._expandDepth(d); this._buildList();
  }

  selectionChanged() { this.vlist && this.vlist.refresh(); }

  revealNode(id) {
    // Expand all ancestors then scroll to it.
    let cur = this.nodes[id].parent;
    while (cur !== -1) { this.expanded.add(cur); cur = this.nodes[cur].parent; }
    this._buildList();
    const vi = this.rows.findIndex((r) => r.id === id);
    if (vi >= 0) this.vlist.scrollToIndex(vi, 'center');
  }

  search(query) {
    this.query = query; this.matches = []; this.activeMatch = -1;
    if (query && query.length >= 1) {
      const q = query.toLowerCase();
      const seen = new Set();
      const push = (id) => { if (id != null && id >= 0 && !seen.has(id)) { seen.add(id); this.matches.push(id); } };
      for (const n of this.nodes) {
        if (n.kind === NodeKind.ELEMENT) {
          let hit = false;
          if (n.name.toLowerCase().includes(q)) hit = true;
          else if (n.attributes && n.attributes.some((a) => a.name.toLowerCase().includes(q) || a.value.toLowerCase().includes(q))) hit = true;
          else if (!this._isBranch(n) && this._elementValue(n.id).toLowerCase().includes(q)) hit = true;
          if (hit) push(n.id);
        } else if ((n.kind === NodeKind.TEXT || n.kind === NodeKind.CDATA || n.kind === NodeKind.COMMENT || n.kind === NodeKind.PI) && n.value && n.value.toLowerCase().includes(q)) {
          // These get their own row only when the parent is a branch; on a leaf
          // element the content shows inline, so map the match to the parent —
          // which IS a rendered row — keeping the count and navigation honest.
          const parent = n.parent !== -1 ? this.nodes[n.parent] : null;
          if (parent && this._isBranch(parent)) push(n.id);
          else if (parent) push(parent.id);
        }
      }
      if (this.matches.length) { this.activeMatch = 0; this.revealNode(this.matches[0]); }
    }
    if (this._searchCount) this._searchCount.textContent = this.matches.length ? `${this.activeMatch + 1}/${this.matches.length}` : (query ? '0' : '');
    this.vlist && this.vlist.refresh();
  }

  gotoMatch(dir) {
    if (!this.matches.length) return;
    this.activeMatch = (this.activeMatch + dir + this.matches.length) % this.matches.length;
    if (this._searchCount) this._searchCount.textContent = `${this.activeMatch + 1}/${this.matches.length}`;
    this.revealNode(this.matches[this.activeMatch]);
    this.app.selectNode(this.matches[this.activeMatch]);
  }

  _bindKeys() {
    this.scroll.tabIndex = 0;
    this.scroll.addEventListener('keydown', (e) => {
      if (this.app.selectedId == null) return;
      const idx = this.rows.findIndex((r) => r.id === this.app.selectedId);
      if (idx === -1) return;
      const n = this.nodes[this.app.selectedId];
      if (e.key === 'ArrowDown') { e.preventDefault(); const nx = this.rows[idx + 1]; if (nx) { this.app.selectNode(nx.id); this.vlist.scrollToIndex(idx + 1); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); const pv = this.rows[idx - 1]; if (pv) { this.app.selectNode(pv.id); this.vlist.scrollToIndex(idx - 1); } }
      else if (e.key === 'ArrowRight') { if (this._isBranch(n) && !this.expanded.has(n.id)) this.toggle(n.id); }
      else if (e.key === 'ArrowLeft') { if (this._isBranch(n) && this.expanded.has(n.id)) this.toggle(n.id); else if (n.parent !== -1) this.app.selectNode(n.parent); }
    });
  }

  getText() {
    return { text: this.app.source, filename: this.app.baseName + '.xml', mime: 'application/xml' };
  }

  destroy() { this.vlist && this.vlist.destroy(); this.el.remove(); }
}

function trunc(s, n) {
  s = (s || '').replace(/\s+/g, ' ');
  return s.length > n ? s.slice(0, n) + '…' : s;
}
