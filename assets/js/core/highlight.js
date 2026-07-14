// highlight.js — incremental, line-oriented syntax highlighters.
//
// Each highlighter is a pure function `(line, state) -> {html, state}` that
// carries continuation `state` between physical lines (à la highlight.js), so
// multi-line comments / CDATA / strings colour correctly while we only ever
// highlight the lines currently on screen. `html` is safe to inject (all text
// is HTML-escaped; only our own <span class> wrappers are added).

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHTML(s) {
  return s.replace(/[&<>"']/g, (c) => ESC[c]);
}

const span = (cls, text) => `<span class="tok-${cls}">${escapeHTML(text)}</span>`;

// ---- XML -----------------------------------------------------------------
// state: 'normal' | 'comment' | 'cdata'
export function highlightXML(line, state = 'normal') {
  let out = '';
  let i = 0;
  const n = line.length;

  while (i < n) {
    if (state === 'comment') {
      const end = line.indexOf('-->', i);
      if (end === -1) { out += span('comment', line.slice(i)); i = n; }
      else { out += span('comment', line.slice(i, end + 3)); i = end + 3; state = 'normal'; }
      continue;
    }
    if (state === 'cdata') {
      const end = line.indexOf(']]>', i);
      if (end === -1) { out += span('cdata', line.slice(i)); i = n; }
      else { out += span('cdata', line.slice(i, end + 3)); i = end + 3; state = 'normal'; }
      continue;
    }
    // normal
    const lt = line.indexOf('<', i);
    if (lt === -1) { out += highlightXMLText(line.slice(i)); i = n; continue; }
    if (lt > i) out += highlightXMLText(line.slice(i, lt));

    if (line.startsWith('<!--', lt)) {
      const end = line.indexOf('-->', lt + 4);
      if (end === -1) { out += span('comment', line.slice(lt)); i = n; state = 'comment'; }
      else { out += span('comment', line.slice(lt, end + 3)); i = end + 3; }
      continue;
    }
    if (line.startsWith('<![CDATA[', lt)) {
      const end = line.indexOf(']]>', lt + 9);
      if (end === -1) { out += span('cdata', line.slice(lt)); i = n; state = 'cdata'; }
      else { out += span('cdata', line.slice(lt, end + 3)); i = end + 3; }
      continue;
    }
    // A tag: <name ...>, </name>, <?pi?>, <!doctype>
    const gt = findTagEnd(line, lt);
    const tag = line.slice(lt, gt === -1 ? n : gt + 1);
    out += highlightTag(tag);
    if (gt === -1) { i = n; } else { i = gt + 1; }
  }
  return { html: out || '&#8203;', state };
}

function findTagEnd(line, from) {
  let q = '';
  for (let j = from + 1; j < line.length; j++) {
    const c = line[j];
    if (q) { if (c === q) q = ''; }
    else if (c === '"' || c === "'") q = c;
    else if (c === '>') return j;
  }
  return -1;
}

function highlightTag(tag) {
  // PI / declaration
  if (tag.startsWith('<?')) return span('pi', tag);
  if (tag.startsWith('<!')) return span('doctype', tag);

  const closing = tag.startsWith('</');
  const m = tag.match(/^<\/?\s*([^\s/>]+)([\s\S]*?)\/?>$/);
  if (!m) return span('text', tag);
  const name = m[1];
  const rest = m[2] || '';
  const selfClose = /\/>$/.test(tag);

  let html = span('punct', closing ? '</' : '<');
  html += highlightName(name);
  html += highlightAttrs(rest);
  html += span('punct', selfClose ? '/>' : '>');
  return html;
}

function highlightName(name) {
  const colon = name.indexOf(':');
  if (colon > 0) return span('ns', name.slice(0, colon + 1)) + span('tag', name.slice(colon + 1));
  return span('tag', name);
}

function highlightAttrs(rest) {
  let out = '';
  const re = /(\s+)([^\s=/>]+)(\s*=\s*)?("(?:[^"]*)"|'(?:[^']*)')?/g;
  let m;
  let last = 0;
  while ((m = re.exec(rest)) !== null) {
    if (m.index > last) out += escapeHTML(rest.slice(last, m.index));
    out += escapeHTML(m[1]); // whitespace
    if (m[2]) {
      const colon = m[2].indexOf(':');
      if (colon > 0) out += span('ns', m[2].slice(0, colon + 1)) + span('attr', m[2].slice(colon + 1));
      else out += span('attr', m[2]);
    }
    if (m[3]) out += span('punct', m[3]);
    if (m[4]) out += span('string', m[4]);
    last = re.lastIndex;
    if (re.lastIndex === m.index) re.lastIndex++;
  }
  if (last < rest.length) out += escapeHTML(rest.slice(last));
  return out;
}

function highlightXMLText(text) {
  if (text.trim() === '') return escapeHTML(text);
  // Colour entity references distinctly.
  let out = '';
  const re = /&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g;
  let last = 0, m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out += span('text', text.slice(last, m.index));
    out += span('entity', m[0]);
    last = re.lastIndex;
  }
  if (last < text.length) out += span('text', text.slice(last));
  return out;
}

// ---- JSON ----------------------------------------------------------------
// state: 'normal' (we assume pretty-printed JSON, one token region per line)
export function highlightJSON(line, state = 'normal') {
  let out = '';
  const re = /("(?:\\.|[^"\\])*"\s*:?)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(\btrue\b|\bfalse\b)|(\bnull\b)|([{}\[\],:])|(\s+)/g;
  let last = 0, m;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) out += escapeHTML(line.slice(last, m.index));
    if (m[1] !== undefined) {
      // string, possibly a key (ends with :)
      const isKey = /:\s*$/.test(m[1]);
      if (isKey) {
        const q = m[1].replace(/\s*:\s*$/, '');
        out += span('json-key', q) + span('punct', m[1].slice(q.length));
      } else out += span('json-str', m[1]);
    } else if (m[2] !== undefined) out += span('json-num', m[2]);
    else if (m[3] !== undefined) out += span('json-bool', m[3]);
    else if (m[4] !== undefined) out += span('json-null', m[4]);
    else if (m[5] !== undefined) out += span('punct', m[5]);
    else out += escapeHTML(m[6]);
    last = re.lastIndex;
  }
  if (last < line.length) out += escapeHTML(line.slice(last));
  return { html: out || '&#8203;', state };
}

// ---- YAML ----------------------------------------------------------------
export function highlightYAML(line, state = 'normal') {
  // Comment
  const hash = findYamlComment(line);
  let code = hash === -1 ? line : line.slice(0, hash);
  const comment = hash === -1 ? '' : line.slice(hash);

  let out = '';
  const keyMatch = code.match(/^(\s*)(-\s+)?([^\s:#][^:]*?)(:)(\s|$)/);
  if (keyMatch) {
    out += escapeHTML(keyMatch[1]);
    if (keyMatch[2]) out += span('punct', keyMatch[2]);
    out += span('yaml-key', keyMatch[3]) + span('punct', keyMatch[4]);
    const rest = code.slice(keyMatch[0].length);
    out += escapeHTML(keyMatch[5]) + highlightYamlValue(rest);
  } else {
    const dash = code.match(/^(\s*)(-\s+)(.*)$/);
    if (dash) {
      out += escapeHTML(dash[1]) + span('punct', dash[2]) + highlightYamlValue(dash[3]);
    } else {
      out += highlightYamlValue(code);
    }
  }
  if (comment) out += span('comment', comment);
  return { html: out || '&#8203;', state };
}

function findYamlComment(line) {
  let q = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === q) q = ''; }
    else if (c === '"' || c === "'") q = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return i;
  }
  return -1;
}

function highlightYamlValue(v) {
  const t = v.trim();
  if (t === '') return escapeHTML(v);
  // Build via slice + span (which HTML-escapes) — NOT String.replace, whose
  // replacement string interprets $&, $$, etc., which would re-inject the raw
  // (unescaped) value and enable XSS, and would also corrupt literal `$`.
  let cls = 'yaml-val';
  if (/^(".*"|'.*')$/.test(t)) cls = 'yaml-str';
  else if (/^-?\d+(\.\d+)?$/.test(t)) cls = 'json-num';
  else if (/^(true|false|yes|no|on|off|null|~)$/i.test(t)) cls = 'json-bool';
  else if (/^[|>][-+]?$/.test(t)) cls = 'punct';
  if (cls === 'yaml-val') return span('yaml-val', v);
  const i = v.indexOf(t);
  return escapeHTML(v.slice(0, i)) + span(cls, t) + escapeHTML(v.slice(i + t.length));
}
