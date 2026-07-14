// table.js (view) — record-like XML as sortable, filterable rows/columns.
//
// The worker auto-detects the repeating "record" element and builds the table;
// the user can re-pick the row element. Rendering is capped (with an honest
// banner) so a 20k-row document stays snappy; sort/filter/export use the full
// row set.

import { el, debounce, downloadText } from '../core/utils.js';
import { iconSVG } from '../core/icons.js';
import { tableToDelimited } from '../core/table.js';
import { toast } from '../ui/toast.js';

const RENDER_CAP = 1000;

export class TableView {
  constructor(host, app) {
    this.app = app;
    this.host = host;
    this.el = el('div', { class: 'view', id: 'view-table' });
    this.container = el('div', { class: 'tablewrap' });
    this.el.appendChild(this.container);
    host.appendChild(this.el);
    this.sortKey = null; this.sortDir = 1; this.filter = '';
    this.built = false;
  }

  get wantsInspector() { return false; }

  mountToolbar(slot) {
    this._toolbarSlot = slot;
  }

  async activate() {
    if (this.built) return;
    const res = await this.app.request({ type: 'table' });
    this.candidates = res.candidates || [];
    this.table = res.table;
    this.recordName = this.table ? this.table.recordName : null;
    this._buildBar();
    this._renderTable();
    this.built = true;
  }

  _buildBar() {
    const bar = el('div', { class: 'tablebar' });
    if (!this.candidates.length) {
      bar.innerHTML = `<span style="color:var(--fg-muted)">No repeating records detected in this document.</span>`;
      this.container.replaceChildren(bar);
      return;
    }
    const sel = el('select', { class: 'select', title: 'Row element' });
    sel.innerHTML = this.candidates.map((c) =>
      `<option value="${c.name}">${c.name} — ${c.count} rows × ${c.columns} cols</option>`).join('');
    sel.value = this.recordName;
    sel.onchange = async () => {
      this.recordName = sel.value;
      const res = await this.app.request({ type: 'table', recordName: this.recordName });
      this.table = res.table; this.sortKey = null;
      this._renderTable();
    };

    const filter = el('div', { class: 'search', style: { minWidth: '220px' } });
    filter.innerHTML = `${iconSVG('search')}<input type="text" placeholder="Filter rows…" spellcheck="false"/>`;
    filter.querySelector('input').oninput = debounce((e) => { this.filter = e.target.value; this._renderTable(); }, 200);

    this.countLabel = el('span', { style: { color: 'var(--fg-muted)', fontSize: '12px' } });

    const csvBtn = el('button', { class: 'btn btn--sm', html: `${iconSVG('download')} CSV` });
    const tsvBtn = el('button', { class: 'btn btn--sm', html: `${iconSVG('copy')} Copy TSV` });
    csvBtn.onclick = () => { downloadText(this.app.baseName + '.csv', tableToDelimited(this.table, ','), 'text/csv'); toast('Downloaded CSV'); };
    tsvBtn.onclick = async () => { await navigator.clipboard.writeText(tableToDelimited(this.table, '\t')); toast('Copied TSV to clipboard'); };

    bar.append(el('label', { text: 'Rows from' }), sel, filter, this.countLabel, el('span', { style: { flex: '1' } }), tsvBtn, csvBtn);
    this._bar = bar;
    this.container.replaceChildren(bar);
    this._scroll = el('div', { class: 'tablescroll' });
    this.container.appendChild(this._scroll);
  }

  _rows() {
    let rows = this.table.rows;
    if (this.filter) {
      const q = this.filter.toLowerCase();
      rows = rows.filter((r) => this.table.columns.some((c) => {
        const cell = r.cells[c.key];
        return cell && String(cell.value).toLowerCase().includes(q);
      }));
    }
    if (this.sortKey) {
      const k = this.sortKey, dir = this.sortDir;
      rows = rows.slice().sort((a, b) => {
        const va = a.cells[k] ? a.cells[k].value : '';
        const vb = b.cells[k] ? b.cells[k].value : '';
        const na = parseFloat(va), nb = parseFloat(vb);
        const bothNum = !isNaN(na) && !isNaN(nb) && /^[\d.+-]/.test(va) && /^[\d.+-]/.test(vb);
        if (bothNum) return (na - nb) * dir;
        return String(va).localeCompare(String(vb)) * dir;
      });
    }
    return rows;
  }

  _renderTable() {
    if (!this.table) return;
    const rows = this._rows();
    const shown = rows.slice(0, RENDER_CAP);
    if (this.countLabel) this.countLabel.textContent =
      `${rows.length.toLocaleString()} rows · ${this.table.columns.length} cols` +
      (rows.length > RENDER_CAP ? ` (showing first ${RENDER_CAP.toLocaleString()})` : '');

    const table = el('table', { class: 'grid' });
    const thead = el('thead');
    const htr = el('tr');
    htr.appendChild(el('th', { class: 'rownum', text: '#' }));
    for (const col of this.table.columns) {
      const th = el('th', { class: this.sortKey === col.key ? 'sorted' : '' });
      const sortGlyph = this.sortKey === col.key ? (this.sortDir === 1 ? '▲' : '▼') : '↕';
      th.innerHTML = `<span class="th-in"><span>${escapeHTML(col.label)}</span><span class="col-kind">${col.kind === 'attr' ? '@' : ''}</span><span class="sort">${sortGlyph}</span></span>`;
      th.onclick = () => {
        if (this.sortKey === col.key) this.sortDir *= -1; else { this.sortKey = col.key; this.sortDir = 1; }
        this._renderTable();
      };
      htr.appendChild(th);
    }
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = el('tbody');
    const frag = document.createDocumentFragment();
    shown.forEach((r, i) => {
      const tr = el('tr');
      tr.appendChild(el('td', { class: 'rownum', text: String(i + 1) }));
      for (const col of this.table.columns) {
        const cell = r.cells[col.key];
        if (!cell) { tr.appendChild(el('td')); continue; }
        const td = el('td');
        if (cell.kind === 'complex' || cell.kind === 'array') {
          td.className = 'cell--' + cell.kind;
          td.textContent = cell.value;
          td.title = 'Open in tree';
          td.onclick = () => { if (cell.nodeId != null) { this.app.selectNode(cell.nodeId); this.app.switchView('tree'); } };
        } else {
          const num = /^[+-]?\d[\d,]*(\.\d+)?$/.test(String(cell.value).trim());
          if (num) td.className = 'num';
          td.textContent = cell.value;
          td.title = cell.value;
        }
        tr.appendChild(td);
      }
      frag.appendChild(tr);
    });
    tbody.appendChild(frag);
    table.appendChild(tbody);
    this._scroll.replaceChildren(table);
    this._scroll.scrollTop = 0;
  }

  getText() {
    return { text: this.table ? tableToDelimited(this.table, ',') : '', filename: this.app.baseName + '.csv', mime: 'text/csv' };
  }

  destroy() { this.el.remove(); }
}

function escapeHTML(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
