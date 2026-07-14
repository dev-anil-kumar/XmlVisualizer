// convert.js — transform the parsed node tree into other representations:
//   * a plain JS object (fast-xml-parser style) for the JSON view
//   * YAML text
//   * pretty-printed / minified XML source
//
// Attribute convention: attributes are keyed `@name`, element text is `#text`.
// Repeated sibling elements collapse into arrays. An element whose only content
// is text (and no attributes) becomes a bare scalar.

import { NodeKind, getTextContent } from './parser.js';

const ATTR_PREFIX = '@';
const TEXT_KEY = '#text';

/**
 * Convert the parsed tree to a plain object.
 */
export function treeToObject(nodes, rootIds, opts = {}) {
  const attrPrefix = opts.attrPrefix ?? ATTR_PREFIX;
  const textKey = opts.textKey ?? TEXT_KEY;

  function elementValue(node) {
    // Null-prototype so element names like `constructor`, `toString`, or
    // `__proto__` become ordinary own keys instead of hitting Object.prototype
    // (the `name in obj` test below would otherwise be spuriously true, and
    // `obj['__proto__'] = …` would reassign the prototype and drop the element).
    const obj = Object.create(null);
    let hasChildren = false;

    for (const a of node.attributes || []) {
      obj[attrPrefix + a.name] = coerce(a.value, opts);
    }

    // Group element children by name; collect text.
    const childElems = [];
    let textAcc = '';
    for (const cid of node.children) {
      const child = nodes[cid];
      if (child.kind === NodeKind.ELEMENT) childElems.push(child);
      else if (child.kind === NodeKind.TEXT || child.kind === NodeKind.CDATA) textAcc += child.value;
    }

    for (const child of childElems) {
      hasChildren = true;
      const val = elementValue(child);
      if (child.name in obj) {
        if (!Array.isArray(obj[child.name])) obj[child.name] = [obj[child.name]];
        obj[child.name].push(val);
      } else {
        obj[child.name] = val;
      }
    }

    const attrCount = (node.attributes || []).length;
    const text = textAcc.trim();

    if (!hasChildren && attrCount === 0) {
      // Pure scalar element.
      return text === '' ? (opts.emptyAsNull ? null : '') : coerce(text, opts);
    }
    if (text !== '') obj[textKey] = coerce(text, opts);
    return obj;
  }

  const roots = rootIds.map((id) => nodes[id]).filter((n) => n.kind === NodeKind.ELEMENT);
  if (roots.length === 1) {
    return { [roots[0].name]: elementValue(roots[0]) };
  }
  // Multiple / no single root — wrap. Null-prototype for the same reason.
  const out = Object.create(null);
  for (const r of roots) {
    const val = elementValue(r);
    if (r.name in out) {
      if (!Array.isArray(out[r.name])) out[r.name] = [out[r.name]];
      out[r.name].push(val);
    } else out[r.name] = val;
  }
  return out;
}

function coerce(value, opts) {
  if (!opts.coerceTypes) return value;
  const v = value.trim();
  if (/^[+-]?\d+$/.test(v) && Number.isSafeInteger(Number(v))) return Number(v);
  if (/^[+-]?(?:\d+\.\d*|\.\d+|\d+(?:[eE][+-]?\d+))$/.test(v)) return Number(v);
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === 'true';
  return value;
}

export function toJSON(nodes, rootIds, opts = {}) {
  const obj = treeToObject(nodes, rootIds, opts);
  return JSON.stringify(obj, null, opts.indent ?? 2);
}

// ---- YAML ----------------------------------------------------------------

export function toYAML(nodes, rootIds, opts = {}) {
  const obj = treeToObject(nodes, rootIds, opts);
  return yamlStringify(obj).replace(/\n+$/, '') + '\n';
}

function yamlStringify(value, indent = 0) {
  const pad = '  '.repeat(indent);
  if (value === null || value === undefined) return 'null\n';
  if (typeof value === 'number' || typeof value === 'boolean') return `${value}\n`;
  if (typeof value === 'string') return `${yamlScalar(value)}\n`;

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]\n';
    let out = '';
    for (const item of value) {
      if (item !== null && typeof item === 'object') {
        const block = yamlStringify(item, indent + 1);
        const lines = block.split('\n');
        // Put first key on the dash line.
        const firstNonEmpty = lines.findIndex((l) => l.trim() !== '');
        out += `${pad}- ${lines[firstNonEmpty].slice((indent + 1) * 2)}\n`;
        for (let k = firstNonEmpty + 1; k < lines.length; k++) {
          if (lines[k].trim() !== '') out += lines[k] + '\n';
        }
      } else {
        out += `${pad}- ${yamlStringify(item, 0)}`;
      }
    }
    return out;
  }

  // object
  const keys = Object.keys(value);
  if (keys.length === 0) return '{}\n';
  let out = '';
  for (const key of keys) {
    const val = value[key];
    const yKey = yamlKey(key);
    if (val !== null && typeof val === 'object') {
      if (Array.isArray(val) && val.length === 0) out += `${pad}${yKey}: []\n`;
      else if (!Array.isArray(val) && Object.keys(val).length === 0) out += `${pad}${yKey}: {}\n`;
      else {
        out += `${pad}${yKey}:\n`;
        out += yamlStringify(val, indent + 1);
      }
    } else {
      out += `${pad}${yKey}: ${yamlStringify(val, 0)}`;
    }
  }
  return out;
}

function yamlKey(k) {
  return /^[A-Za-z0-9_@#.\-]+$/.test(k) ? k : JSON.stringify(k);
}

function yamlScalar(s) {
  if (s === '') return '""';
  // Multi-line -> a double-quoted flow scalar with \n escapes. (A literal
  // block scalar `|-` would need indentation relative to its nesting depth;
  // a quoted scalar is valid at any indent, so we sidestep that entirely.)
  if (s.indexOf('\n') !== -1) {
    return JSON.stringify(s);
  }
  // Needs quoting? Includes the YAML 1.1 boolean tokens (yes/no/on/off) so a
  // string like "on" doesn't round-trip into a boolean.
  if (/^[\s]|[\s]$/.test(s) || /[:#\[\]{}&*!|>'"%@`,]/.test(s[0]) || /:\s|\s#/.test(s) ||
      /^(true|false|null|yes|no|on|off|~)$/i.test(s) || /^[+-]?[\d.]/.test(s)) {
    return JSON.stringify(s);
  }
  return s;
}

// ---- XML pretty print / minify ------------------------------------------

const VOID_INLINE = new Set(); // XML has no void tags; kept for symmetry.

/**
 * Re-serialize the tree as nicely indented XML.
 */
export function formatXML(nodes, rootIds, opts = {}) {
  const indentUnit = opts.indent === 'tab' ? '\t' : ' '.repeat(opts.indent ?? 2);
  const parts = [];

  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function escAttr(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  }

  function writeNode(id, depth) {
    const n = nodes[id];
    const pad = indentUnit.repeat(depth);
    switch (n.kind) {
      case NodeKind.DECLARATION: {
        const attrs = (n.attributes || []).map((a) => `${a.name}="${a.value}"`).join(' ');
        parts.push(`<?xml ${attrs}?>`);
        break;
      }
      case NodeKind.DOCTYPE:
        parts.push(`${pad}<!DOCTYPE ${n.value}>`);
        break;
      case NodeKind.PI:
        parts.push(`${pad}<?${n.name} ${n.value}?>`);
        break;
      case NodeKind.COMMENT:
        parts.push(`${pad}<!--${n.value}-->`);
        break;
      case NodeKind.CDATA:
        parts.push(`${pad}<![CDATA[${n.value}]]>`);
        break;
      case NodeKind.TEXT:
        if (n.value.trim() !== '') parts.push(`${pad}${esc(n.value.trim())}`);
        break;
      case NodeKind.ELEMENT: {
        const attrs = (n.attributes || [])
          .map((a) => (a.valueless ? a.name : `${a.name}="${escAttr(a.value)}"`))
          .join(' ');
        const open = attrs ? `<${n.name} ${attrs}` : `<${n.name}`;
        const elemChildren = n.children.map((c) => nodes[c]);
        const nonEmpty = elemChildren.filter(
          (c) => !(c.kind === NodeKind.TEXT && c.value.trim() === '')
        );

        if (nonEmpty.length === 0) {
          parts.push(`${pad}${open}/>`);
          return;
        }
        // Single text child -> inline.
        if (nonEmpty.length === 1 && nonEmpty[0].kind === NodeKind.TEXT) {
          parts.push(`${pad}${open}>${esc(nonEmpty[0].value.trim())}</${n.name}>`);
          return;
        }
        parts.push(`${pad}${open}>`);
        for (const c of n.children) writeNode(c, depth + 1);
        parts.push(`${pad}</${n.name}>`);
        break;
      }
    }
  }

  for (const id of rootIds) writeNode(id, 0);
  return parts.filter((l) => l !== '').join('\n');
}

/**
 * Minify: collapse insignificant whitespace to one line.
 *
 * Serializes the tree directly (rather than round-tripping through the
 * pretty-printer and joining lines), so that in mixed content the significant
 * whitespace separating a text run from an adjacent element sibling is
 * preserved — `<p>Hello <b>x</b> there</p>` stays "Hello x there", not
 * "Helloxthere". Whitespace-only text between elements was already dropped at
 * parse time, so pure element nesting emits with no inter-tag whitespace.
 */
export function minifyXML(nodes, rootIds) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const out = [];

  function write(id) {
    const n = nodes[id];
    switch (n.kind) {
      case NodeKind.DECLARATION: {
        const attrs = (n.attributes || []).map((a) => `${a.name}="${a.value}"`).join(' ');
        out.push(`<?xml ${attrs}?>`);
        break;
      }
      case NodeKind.DOCTYPE: out.push(`<!DOCTYPE ${n.value}>`); break;
      case NodeKind.PI: out.push(`<?${n.name} ${n.value}?>`); break;
      case NodeKind.COMMENT: out.push(`<!--${n.value}-->`); break;
      case NodeKind.CDATA: out.push(`<![CDATA[${n.value}]]>`); break;
      case NodeKind.TEXT: {
        const v = n.value.replace(/\s+/g, ' ');
        if (v !== '') out.push(esc(v));
        break;
      }
      case NodeKind.ELEMENT: {
        const attrs = (n.attributes || [])
          .map((a) => (a.valueless ? a.name : `${a.name}="${escAttr(a.value)}"`))
          .join(' ');
        const open = attrs ? `<${n.name} ${attrs}` : `<${n.name}`;
        const hasContent = n.children.some((c) => {
          const ch = nodes[c];
          return !(ch.kind === NodeKind.TEXT && ch.value.replace(/\s+/g, ' ').trim() === '');
        });
        if (!hasContent) { out.push(`${open}/>`); break; }
        out.push(`${open}>`);
        for (const c of n.children) write(c);
        out.push(`</${n.name}>`);
        break;
      }
    }
  }

  for (const id of rootIds) write(id);
  return out.join('');
}
