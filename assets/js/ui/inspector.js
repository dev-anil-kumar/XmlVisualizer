// inspector.js — metadata + rich value rendering for the selected node.
//
// Shows XPath (clickable breadcrumb), name/namespace, counts, byte+char size,
// source line, attributes, and the value. When the value is detected as JSON it
// is pretty-printed and highlighted; when it's HTML it renders in a sandboxed
// iframe (scripts disabled) with a source toggle. This is where embedded
// content is decoded safely.

import { el, clear, copyToClipboard } from '../core/utils.js';
import { iconSVG } from '../core/icons.js';
import { NodeKind, getTextContent, computePath } from '../core/parser.js';
import { detectType, TYPE_FAMILY, colorSwatch } from '../core/detect.js';
import { formatBytes } from '../core/utils.js';
import { highlightJSON } from '../core/highlight.js';
import { toast } from './toast.js';

export class Inspector {
  constructor(root, app) {
    this.root = root;
    this.app = app;
    this._renderEmpty();
  }

  get nodes() { return this.app.model.nodes; }

  _renderEmpty() {
    this.root.innerHTML = `
      <div class="inspector__head"><h3>Inspector</h3></div>
      <div class="inspector__empty">${iconSVG('cursor')}<div>Select a node to see its metadata,<br/>type detection and decoded value.</div></div>`;
  }

  setNode(id) {
    if (id == null) return this._renderEmpty();
    const n = this.nodes[id];
    if (!n) return this._renderEmpty();

    clear(this.root);
    const head = el('div', { class: 'inspector__head' });
    head.innerHTML = `<h3>Inspector</h3><span class="spacer"></span>`;
    const copyPath = el('button', { class: 'btn btn--icon btn--sm', title: 'Copy XPath', html: iconSVG('copy') });
    copyPath.onclick = () => { copyToClipboard(computePath(this.nodes, id)); toast('XPath copied'); };
    head.appendChild(copyPath);
    this.root.appendChild(head);

    const body = el('div', { class: 'inspector__body' });

    // Breadcrumb
    const crumbs = el('div', { class: 'insp-section' });
    crumbs.appendChild(this._breadcrumb(id));
    body.appendChild(crumbs);

    if (n.kind === NodeKind.ELEMENT) this._element(body, n, id);
    else this._other(body, n, id);

    this.root.appendChild(body);
  }

  _breadcrumb(id) {
    const wrap = el('div', { class: 'crumbs' });
    const chain = [];
    let cur = id;
    while (cur !== -1 && cur != null) { chain.unshift(cur); cur = this.nodes[cur].parent; }
    chain.forEach((cid, i) => {
      const nd = this.nodes[cid];
      const name = nd.kind === NodeKind.ELEMENT ? nd.name : (nd.name || nd.kind);
      const c = el('span', { class: 'crumb' + (cid === id ? ' active' : ''), text: name });
      c.onclick = () => this.app.selectNode(cid);
      wrap.appendChild(c);
      if (i < chain.length - 1) wrap.appendChild(el('span', { class: 'crumb-sep', text: '/' }));
    });
    return wrap;
  }

  _element(body, n, id) {
    const childElems = n.children.filter((c) => this.nodes[c].kind === NodeKind.ELEMENT).length;
    const value = getTextContent(this.nodes, n).trim();
    const outer = this._outerXML(n);
    const nsURI = this._resolveNS(id, n.prefix);

    const meta = el('div', { class: 'insp-section' });
    meta.innerHTML = `<h4>Element</h4>`;
    const kv = el('dl', { class: 'insp-kv' });
    this._kv(kv, 'Name', n.local || n.name);
    if (n.prefix) this._kv(kv, 'Prefix', n.prefix);
    if (nsURI) this._kv(kv, 'Namespace', nsURI);
    this._kv(kv, 'Children', String(childElems));
    this._kv(kv, 'Attributes', String((n.attributes || []).length));
    this._kv(kv, 'Size', `${formatBytes(byteLen(outer))} · ${outer.length.toLocaleString()} chars`);
    this._kv(kv, 'Line', String(n.line || '—'));
    meta.appendChild(kv);
    body.appendChild(meta);

    if (n.attributes && n.attributes.length) {
      const sec = el('div', { class: 'insp-section' });
      sec.innerHTML = `<h4>Attributes</h4>`;
      for (const a of n.attributes) {
        const det = detectType(a.value);
        const row = el('div', { class: 'insp-attr' });
        row.append(el('span', { class: 'k', text: a.name }), el('span', { class: 'v', text: a.value }));
        if (det.type !== 'string' && det.type !== 'empty') {
          const chip = el('span', { class: `chip chip--${TYPE_FAMILY[det.type] || 'muted'}`, text: det.label });
          const sw = colorSwatch(a.value); if (sw) { const s = el('span', { class: 'swatch' }); s.style.background = sw; chip.prepend(s); }
          row.appendChild(chip);
        }
        sec.appendChild(row);
      }
      body.appendChild(sec);
    }

    if (value !== '') this._valueSection(body, value, id);

    body.appendChild(this._actions(n, id, outer));
  }

  _other(body, n, id) {
    const label = { [NodeKind.TEXT]: 'Text', [NodeKind.CDATA]: 'CDATA', [NodeKind.COMMENT]: 'Comment', [NodeKind.PI]: 'Processing instruction', [NodeKind.DECLARATION]: 'XML declaration', [NodeKind.DOCTYPE]: 'Doctype' }[n.kind] || n.kind;
    const sec = el('div', { class: 'insp-section' });
    sec.innerHTML = `<h4>${label}</h4>`;
    const kv = el('dl', { class: 'insp-kv' });
    this._kv(kv, 'Line', String(n.line || '—'));
    const val = n.value || '';
    this._kv(kv, 'Size', `${formatBytes(byteLen(val))} · ${val.length.toLocaleString()} chars`);
    sec.appendChild(kv);
    body.appendChild(sec);
    if (val.trim()) this._valueSection(body, val, id);
  }

  _valueSection(body, value, id) {
    const det = detectType(value);
    const sec = el('div', { class: 'insp-section' });
    const head = el('h4', { text: 'Value' });
    if (det.type !== 'string' && det.type !== 'empty') {
      const chip = el('span', { class: `chip chip--${TYPE_FAMILY[det.type] || 'muted'}`, text: det.label, style: { marginLeft: '8px' } });
      const sw = colorSwatch(value); if (sw) { const s = el('span', { class: 'swatch' }); s.style.background = sw; chip.prepend(s); }
      head.appendChild(chip);
    }
    sec.appendChild(head);

    if (det.type === 'json') {
      sec.appendChild(this._jsonDecode(det.parsed));
    } else if (det.type === 'html') {
      sec.appendChild(this._htmlDecode(value));
    } else if (det.type === 'url' || det.type === 'email') {
      const a = el('a', { href: det.type === 'email' ? 'mailto:' + value : value, target: '_blank', rel: 'noopener noreferrer', text: value, class: 'insp-value', style: { display: 'block' } });
      sec.appendChild(a);
    } else {
      sec.appendChild(el('div', { class: 'insp-value', text: value }));
    }
    body.appendChild(sec);
  }

  _jsonDecode(parsed) {
    const wrap = el('div', { class: 'decoded' });
    wrap.innerHTML = `<div class="decoded__head">${iconSVG('braces')} Parsed JSON<span class="spacer"></span></div>`;
    const copyBtn = el('button', { class: 'btn btn--icon btn--sm', title: 'Copy JSON', html: iconSVG('copy') });
    const pretty = JSON.stringify(parsed, null, 2);
    copyBtn.onclick = () => { copyToClipboard(pretty); toast('JSON copied'); };
    wrap.querySelector('.decoded__head').appendChild(copyBtn);
    const bodyEl = el('div', { class: 'decoded__body' });
    const pre = el('pre');
    pre.innerHTML = pretty.split('\n').map((l) => highlightJSON(l).html).join('\n');
    bodyEl.appendChild(pre);
    wrap.appendChild(bodyEl);
    return wrap;
  }

  _htmlDecode(value) {
    const wrap = el('div', { class: 'decoded' });
    wrap.innerHTML = `<div class="decoded__head">${iconSVG('eye')} <span class="mode-label">Rendered preview</span><span class="spacer"></span></div>`;
    const toggle = el('button', { class: 'btn btn--sm', text: 'View source' });
    wrap.querySelector('.decoded__head').appendChild(toggle);
    const bodyEl = el('div', { class: 'decoded__body' });
    wrap.appendChild(bodyEl);

    const safe = value.replace(/<script[\s\S]*?<\/script>/gi, '<!-- script removed -->');
    let showingSource = false;
    const render = () => {
      clear(bodyEl);
      if (showingSource) {
        const pre = el('pre'); pre.textContent = value; bodyEl.appendChild(pre);
        toggle.textContent = 'Rendered preview';
        wrap.querySelector('.mode-label').textContent = 'HTML source';
      } else {
        const frame = el('iframe', { class: 'decoded__frame', sandbox: '', referrerpolicy: 'no-referrer' });
        frame.srcdoc = `<!doctype html><meta charset="utf-8"><base target="_blank"><style>body{font:14px system-ui;margin:10px;color:#111}</style>${safe}`;
        bodyEl.appendChild(frame);
        toggle.textContent = 'View source';
        wrap.querySelector('.mode-label').textContent = 'Rendered preview (scripts disabled)';
      }
    };
    toggle.onclick = () => { showingSource = !showingSource; render(); };
    render();
    return wrap;
  }

  _actions(n, id, outer) {
    const sec = el('div', { class: 'insp-section' });
    sec.innerHTML = `<h4>Copy</h4>`;
    const row = el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } });
    const mk = (label, text) => {
      const b = el('button', { class: 'btn btn--sm', html: `${iconSVG('copy')} ${label}` });
      b.onclick = () => { copyToClipboard(text); toast(`${label} copied`); };
      return b;
    };
    const value = getTextContent(this.nodes, n).trim();
    if (value) row.appendChild(mk('Value', value));
    row.appendChild(mk('XPath', computePath(this.nodes, id)));
    row.appendChild(mk('Outer XML', outer));
    sec.appendChild(row);
    return sec;
  }

  _outerXML(n) {
    const src = this.app.source;
    if (src == null) return '';
    const end = n.closeEnd || n.end || n.offset;
    return src.slice(n.offset, end);
  }

  _resolveNS(id, prefix) {
    let cur = id;
    const key = prefix ? 'xmlns:' + prefix : 'xmlns';
    while (cur !== -1 && cur != null) {
      const nd = this.nodes[cur];
      if (nd.attributes) { const a = nd.attributes.find((x) => x.name === key); if (a) return a.value; }
      cur = nd.parent;
    }
    return '';
  }

  _kv(dl, k, v) {
    dl.appendChild(el('dt', { text: k }));
    dl.appendChild(el('dd', { text: v }));
  }
}

function byteLen(s) { try { return new TextEncoder().encode(s).length; } catch { return s.length; } }
