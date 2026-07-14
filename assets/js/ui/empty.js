// empty.js — the first-run empty state: paste box, drag-and-drop, file upload,
// sample loader, and the privacy promise.

import { el, clear } from '../core/utils.js';
import { iconSVG } from '../core/icons.js';
import { SAMPLES, generateLarge } from '../core/samples.js';

export function renderEmpty(stage, app) {
  clear(stage);
  const wrap = el('div', { class: 'empty' });

  const sampleChips = Object.entries(SAMPLES).map(([key, s]) =>
    `<button class="chip-btn" data-sample="${key}">${iconSVG('file')}<span>${s.label}</span></button>`
  ).join('');

  wrap.innerHTML = `
    <div class="empty__card">
      <div class="empty__hero">
        <div class="empty__glyph">${iconSVG('logo')}</div>
        <h1>See your XML <span>five ways</span></h1>
        <p class="empty__sub">Paste or drop a document to explore it as formatted source, an interactive tree, a node graph, a table, or converted to JSON&nbsp;/&nbsp;YAML — with per-value type detection.</p>
      </div>

      <div class="dropzone" id="dropzone">
        <div class="dropzone__editor">
          <textarea class="dropzone__ta" id="pasteArea" spellcheck="false" autocomplete="off"
            placeholder="Paste XML here — or drag a .xml file anywhere onto this panel…"></textarea>
        </div>
        <div class="dropzone__bar">
          <span class="dropzone__hint">${iconSVG('upload')} Drop a file, paste, or upload</span>
          <span class="spacer"></span>
          <button class="btn btn--sm" id="uploadBtn">${iconSVG('file')} Upload file</button>
          <button class="btn btn--primary btn--sm" id="visualizeBtn">${iconSVG('cursor')} Visualize</button>
          <input type="file" id="fileInput" accept=".xml,.svg,.rss,.atom,.xhtml,.xsd,.wsdl,.pom,.plist,text/xml,application/xml" hidden />
        </div>
      </div>

      <div class="samples">
        <div class="samples__label">Try a sample</div>
        <div class="samples__row">
          ${sampleChips}
          <button class="chip-btn" data-sample="__large">${iconSVG('graph')}<span>Large (20k records)</span></button>
        </div>
      </div>

      <div class="privacy">${iconSVG('shield')} Everything runs in your browser. Your XML is never uploaded anywhere.</div>
    </div>`;

  stage.appendChild(wrap);

  const ta = wrap.querySelector('#pasteArea');
  const dz = wrap.querySelector('#dropzone');
  const fileInput = wrap.querySelector('#fileInput');

  const visualize = () => {
    const text = ta.value.trim();
    if (!text) { ta.focus(); dz.classList.add('is-drag'); setTimeout(() => dz.classList.remove('is-drag'), 400); return; }
    app.ingestText(text, { name: 'pasted.xml' });
  };

  wrap.querySelector('#visualizeBtn').onclick = visualize;
  wrap.querySelector('#uploadBtn').onclick = () => fileInput.click();
  fileInput.onchange = () => { if (fileInput.files[0]) app.ingestFile(fileInput.files[0]); };

  ta.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); visualize(); }
  });
  // Auto-visualize a large paste immediately (common flow).
  ta.addEventListener('paste', () => {
    setTimeout(() => { if (ta.value.trim().length > 40) visualize(); }, 0);
  });

  // Sample chips.
  wrap.querySelectorAll('[data-sample]').forEach((btn) => {
    btn.onclick = () => {
      const key = btn.dataset.sample;
      if (key === '__large') app.ingestText(generateLarge(20000), { name: 'catalog-20k.xml', sample: true });
      else app.ingestText(SAMPLES[key].xml, { name: `${key}.xml`, sample: true });
    };
  });

  // Drag & drop on the whole stage.
  const onDragOver = (e) => { e.preventDefault(); dz.classList.add('is-drag'); };
  const onDragLeave = (e) => { if (e.target === stage || e.target === dz) dz.classList.remove('is-drag'); };
  const onDrop = (e) => {
    e.preventDefault(); dz.classList.remove('is-drag');
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) app.ingestFile(file);
    else {
      const text = e.dataTransfer.getData('text');
      if (text) app.ingestText(text, { name: 'dropped.xml' });
    }
  };
  stage.addEventListener('dragover', onDragOver);
  stage.addEventListener('dragleave', onDragLeave);
  stage.addEventListener('drop', onDrop);

  setTimeout(() => ta.focus(), 50);
}
