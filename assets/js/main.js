// main.js — application controller.
//
// Owns the worker connection, the shared parsed model, ingest (paste / upload /
// drop with streaming read progress), the status bar, theme, and global
// keyboard shortcuts. Views and the inspector talk to this `app` object.

import { el, clear, formatBytes, formatNumber } from './core/utils.js';
import { iconSVG } from './core/icons.js';
import { renderEmpty } from './ui/empty.js';
import { Viewer } from './ui/viewer.js';
import { toast, confirmDialog } from './ui/toast.js';

const LARGE_WARN = 80 * 1024 * 1024; // 80MB

class App {
  constructor() {
    this.stage = document.getElementById('stage');
    this.statusbar = document.getElementById('statusbar');
    this.topActions = document.getElementById('topActions');
    this.model = null;
    this.source = '';
    this.baseName = 'document';
    this.selectedId = null;
    this.state = { view: 'tree' };
    this.viewer = null;

    this._reqId = 0;
    this._pending = new Map();
    this._initWorker();
    this._buildTopbar();
    this._bindKeys();
    this._initTheme();

    renderEmpty(this.stage, this);
    this._setReadyStatus();
  }

  _initWorker() {
    this.worker = new Worker(new URL('./worker/xml-worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => {
      const m = e.data;
      const p = this._pending.get(m.id);
      if (!p) return;
      this._pending.delete(m.id);
      if (m.type === 'error') p.reject(new Error(m.message));
      else p.resolve(m.text !== undefined ? m.text : m);
    };
    this.worker.onerror = (e) => { console.error('Worker error', e); toast('Worker error: ' + (e.message || 'unknown'), 'err'); };
  }

  request(msg) {
    return new Promise((resolve, reject) => {
      const id = ++this._reqId;
      this._pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...msg, id });
    });
  }

  // ---- Ingest ----------------------------------------------------------
  async ingestFile(file) {
    if (!file) return;
    if (file.size > LARGE_WARN) {
      const ok = await confirmDialog({
        title: 'Large file',
        message: `${file.name} is ${formatBytes(file.size)}. Parsing very large files may use significant memory. Continue?`,
        confirmText: 'Parse anyway',
      });
      if (!ok) return;
    }
    this._showProgress('Reading file…');
    try {
      const text = await readFileText(file, (frac) => this._setProgress(frac, file.size));
      await this._parse(text, { name: file.name });
    } catch (err) {
      this._hideProgress();
      toast('Could not read file: ' + err.message, 'err');
    }
  }

  async ingestText(text, meta = {}) {
    this._showProgress('Parsing…', true);
    await this._parse(text, meta);
  }

  async _parse(text, meta) {
    this.source = text;
    this.baseName = (meta.name || 'document').replace(/\.[^.]+$/, '') || 'document';
    this._setProgressLabel('Parsing XML…');
    try {
      const res = await this.request({ type: 'parse', text, options: { trimTextWhitespace: true } });
      this.model = res.model;
      this.parseMs = res.parseMs;
      this.selectedId = null;
      this._hideProgress();
      this._mountViewer();
      this._updateStatus();
      this._showErrors(res.model.errors);
    } catch (err) {
      this._hideProgress();
      toast('Parse failed: ' + err.message, 'err');
    }
  }

  _mountViewer() {
    if (this.viewer) this.viewer.destroy();
    this.viewer = new Viewer(this.stage, this);
    this.viewer.updateCounts();
    // Choose a sensible default view.
    const stats = this.model.stats;
    const def = stats.elementCount > 6000 ? 'source' : 'tree';
    this.viewer.switchTo(def);
    this._syncTopbar(true);
  }

  // ---- Selection & navigation -----------------------------------------
  selectNode(id) {
    this.selectedId = id;
    if (this.viewer) this.viewer.onSelect(id);
  }

  switchView(key) {
    if (!this.viewer) return;
    this.viewer.switchTo(key).then(() => { if (this.selectedId != null) this.viewer.revealInActive(this.selectedId); });
  }

  reset() {
    if (this.viewer) { this.viewer.destroy(); this.viewer = null; }
    this.model = null; this.source = ''; this.selectedId = null;
    this.worker.postMessage({ type: 'free', id: ++this._reqId });
    renderEmpty(this.stage, this);
    this._setReadyStatus();
    this._syncTopbar(false);
  }

  // ---- Topbar ----------------------------------------------------------
  _buildTopbar() {
    this.newBtn = el('button', { class: 'btn btn--sm', html: `${iconSVG('plus')} New`, title: 'Load another document' });
    this.newBtn.style.display = 'none';
    this.newBtn.onclick = () => this.reset();

    this.themeBtn = el('button', { class: 'btn btn--icon', title: 'Toggle theme' });
    this.themeBtn.onclick = () => this._toggleTheme();

    const gh = el('a', { class: 'btn btn--icon', href: 'https://pages.github.com/', target: '_blank', rel: 'noopener', title: 'Deployable to GitHub Pages', html: iconSVG('github') });

    this.topActions.append(this.newBtn, this.themeBtn, gh);
  }

  _syncTopbar(loaded) { this.newBtn.style.display = loaded ? '' : 'none'; }

  // ---- Theme -----------------------------------------------------------
  _initTheme() {
    const saved = localStorage.getItem('xmlstudio-theme');
    const theme = saved || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    this._setTheme(theme);
  }
  _setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    this.theme = theme;
    this.themeBtn.innerHTML = iconSVG(theme === 'dark' ? 'sun' : 'moon');
  }
  _toggleTheme() {
    const t = this.theme === 'dark' ? 'light' : 'dark';
    this._setTheme(t);
    localStorage.setItem('xmlstudio-theme', t);
  }

  // ---- Status bar ------------------------------------------------------
  _setReadyStatus() {
    this.statusbar.innerHTML = `<span class="stat stat--muted"><span class="status-dot"></span> Ready — paste or drop XML to begin</span>
      <span class="statusbar__spacer"></span>
      <span class="stat stat--muted">Runs entirely in your browser</span>`;
  }
  _updateStatus() {
    const s = this.model.stats;
    const errs = this.model.errors.length;
    this.statusbar.innerHTML = `
      <span class="stat">${iconSVG('file')}<b>${escapeHTML(this.baseName)}.xml</b></span>
      <span class="stat">${formatBytes(s.byteLength)}</span>
      <span class="stat">${iconSVG('tree')}<b>${formatNumber(s.nodeCount)}</b> nodes</span>
      <span class="stat"><b>${formatNumber(s.elementCount)}</b> elements</span>
      <span class="stat"><b>${formatNumber(s.attributeCount)}</b> attrs</span>
      <span class="stat">depth <b>${s.maxDepth}</b></span>
      <span class="stat stat--muted">parsed in ${this.parseMs != null ? this.parseMs.toFixed(0) : '—'} ms</span>
      <span class="statusbar__spacer"></span>
      <span class="stat"><span class="status-dot ${errs ? 'err' : 'ok'}"></span> ${errs ? errs + ' warning' + (errs > 1 ? 's' : '') : 'well-formed'}</span>`;
  }

  _showErrors(errors) {
    if (!errors || !errors.length) return;
    const first = errors[0];
    toast(`${errors.length} parse warning${errors.length > 1 ? 's' : ''} — line ${first.line}: ${first.message}`, 'warn', 4200);
  }

  // ---- Progress overlay ------------------------------------------------
  _showProgress(label, indeterminate = false) {
    let ov = this.stage.querySelector('.progress');
    if (!ov) {
      ov = el('div', { class: 'progress' });
      ov.innerHTML = `<div class="progress__card">
        <svg class="progress__ring" viewBox="0 0 44 44"><circle class="track" cx="22" cy="22" r="18"/><circle class="fill" cx="22" cy="22" r="18" stroke-dasharray="113" stroke-dashoffset="113"/></svg>
        <div class="progress__label"></div>
        <div class="progress__sub"></div>
        <div class="progress__bar"><i style="width:0%"></i></div>
      </div>`;
      this.stage.appendChild(ov);
    }
    ov.querySelector('.progress__label').textContent = label;
    ov.querySelector('.progress__sub').textContent = '';
    ov.querySelector('.progress__bar').style.display = indeterminate ? 'none' : '';
    this._progressEl = ov;
    if (indeterminate) {
      const fill = ov.querySelector('.fill');
      fill.style.strokeDashoffset = '80';
      fill.style.animation = 'spin 1s linear infinite';
      fill.style.transformOrigin = 'center';
    }
  }
  _setProgressLabel(label) { if (this._progressEl) this._progressEl.querySelector('.progress__label').textContent = label; }
  _setProgress(frac, total) {
    if (!this._progressEl) return;
    const pct = Math.round(frac * 100);
    this._progressEl.querySelector('.fill').style.strokeDashoffset = String(113 - 113 * frac);
    this._progressEl.querySelector('.progress__bar i').style.width = pct + '%';
    this._progressEl.querySelector('.progress__sub').textContent = `${formatBytes(frac * total)} / ${formatBytes(total)}`;
  }
  _hideProgress() { if (this._progressEl) { this._progressEl.remove(); this._progressEl = null; } }

  // ---- Keyboard --------------------------------------------------------
  _bindKeys() {
    document.addEventListener('keydown', (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f' && this.viewer) {
        const input = this.viewer.toolbar.querySelector('.search input');
        if (input) { e.preventDefault(); input.focus(); input.select(); }
        return;
      }
      if (typing) return;
      if (this.viewer && e.key >= '1' && e.key <= '5') {
        const keys = ['source', 'tree', 'graph', 'table', 'convert'];
        this.switchView(keys[Number(e.key) - 1]);
      }
    });
  }
}

async function readFileText(file, onProgress) {
  if (file.stream && typeof TextDecoder !== 'undefined') {
    const reader = file.stream().getReader();
    const decoder = new TextDecoder('utf-8');
    let text = '';
    let read = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value.byteLength;
      text += decoder.decode(value, { stream: true });
      onProgress && onProgress(file.size ? read / file.size : 0);
    }
    text += decoder.decode();
    return text;
  }
  return await file.text();
}

function escapeHTML(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

window.__app = new App();
