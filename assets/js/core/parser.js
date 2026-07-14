// parser.js — resilient, single-pass XML tokenizer.
//
// Works in both the main thread and a Web Worker (no DOMParser dependency,
// which is unavailable in workers). Produces a FLAT array of nodes in
// document (pre-order) order — ideal for virtualized rendering — where every
// node also carries `children` ids so the tree can be walked structurally.
//
// Design goals:
//   * Fast: single linear scan, minimal allocation, no regex in hot paths.
//   * Resilient: malformed input is recorded as an error but never throws;
//     the parser recovers and keeps going so users always see *something*.
//   * Informative: every node records line/column + byte offsets so other
//     views (source, inspector) can map back to the original text.

export const NodeKind = Object.freeze({
  ELEMENT: 'element',
  TEXT: 'text',
  CDATA: 'cdata',
  COMMENT: 'comment',
  PI: 'pi',
  DOCTYPE: 'doctype',
  DECLARATION: 'declaration',
});

// Named XML entities (the five predefined) + a few common HTML ones people
// paste in by accident. Numeric entities are handled dynamically.
const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  nbsp: ' ', copy: '©', reg: '®', trade: '™',
  hellip: '…', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
};

/**
 * Decode XML/HTML entity references inside a text/attribute value.
 * Unknown entities are left verbatim (lenient) so we never lose data.
 */
export function decodeEntities(str) {
  if (str.indexOf('&') === -1) return str;
  // Hex (#x…) and decimal (#…) branches are kept separate so a malformed
  // decimal like &#12a; doesn't match and get parseInt-truncated to a wrong
  // codepoint — it's left verbatim instead.
  return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, body) => {
    if (body[0] === '#') {
      const isHex = body[1] === 'x' || body[1] === 'X';
      const code = parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch { return m; }
      }
      return m;
    }
    const rep = NAMED_ENTITIES[body];
    return rep === undefined ? m : rep;
  });
}

const isWhitespace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r';
// XML name chars — deliberately permissive (accepts namespaced `prefix:local`).
const isNameStart = (c) => /[A-Za-z_:]/.test(c);
const isNameChar = (c) => /[A-Za-z0-9_:.\-]/.test(c);

/**
 * Parse an XML string.
 * @param {string} text
 * @param {object} [opts]
 * @param {boolean} [opts.trimTextWhitespace=true] drop whitespace-only text nodes
 * @returns {{nodes:Node[], rootIds:number[], errors:ParseError[], declaration:object|null, stats:object}}
 */
export function parseXML(text, opts = {}) {
  const trimWs = opts.trimTextWhitespace !== false;
  const nodes = [];
  const rootIds = [];
  const errors = [];
  let declaration = null;

  const len = text.length;
  let i = 0;

  // Line/column tracking. We precompute nothing; we advance a cursor and
  // update line/col as we consume characters via helpers.
  let line = 1;
  let col = 1;
  const posLine = () => line;
  const posCol = () => col;

  // Stack of open element node ids.
  const stack = [];
  const parentId = () => (stack.length ? stack[stack.length - 1] : -1);

  function advanceTo(target) {
    // Update line/col while moving the cursor from i to target.
    while (i < target) {
      if (text.charCodeAt(i) === 10 /* \n */) { line++; col = 1; }
      else col++;
      i++;
    }
  }

  function pushNode(node) {
    node.id = nodes.length;
    node.parent = parentId();
    node.depth = stack.length;
    node.children = node.children || [];
    nodes.push(node);
    if (node.parent === -1) rootIds.push(node.id);
    else nodes[node.parent].children.push(node.id);
    return node.id;
  }

  function addError(message, at) {
    errors.push({ message, line: posLine(), col: posCol(), offset: at ?? i });
  }

  let elementCount = 0;
  let attributeCount = 0;
  let maxDepth = 0;

  while (i < len) {
    const lt = text.indexOf('<', i);

    if (lt === -1) {
      // Trailing text after the last tag.
      emitText(i, len);
      break;
    }

    if (lt > i) emitText(i, lt);

    // We're positioned at '<'.
    const startLine = line;
    const startCol = col + (lt - i); // col at the '<'
    const c1 = text[lt + 1];

    if (c1 === '?') {
      handleProcessingInstruction(lt, startLine, startCol);
    } else if (c1 === '!') {
      const c2 = text[lt + 2];
      if (text.startsWith('<!--', lt)) handleComment(lt, startLine, startCol);
      else if (text.startsWith('<![CDATA[', lt)) handleCDATA(lt, startLine, startCol);
      else if (/^<!DOCTYPE/i.test(text.slice(lt, lt + 9))) handleDoctype(lt, startLine, startCol);
      else {
        // Unknown declaration <! ... > — skip to '>'
        const end = text.indexOf('>', lt);
        if (end === -1) { addError('Unterminated markup declaration', lt); advanceTo(len); break; }
        advanceTo(end + 1);
      }
    } else if (c1 === '/') {
      handleCloseTag(lt, startLine, startCol);
    } else if (c1 !== undefined && isNameStart(c1)) {
      handleOpenTag(lt, startLine, startCol);
    } else {
      // A '<' that isn't markup (e.g. stray "<" in text). Treat literally.
      emitText(lt, lt + 1);
    }
  }

  // Close any elements the document forgot to close.
  while (stack.length) {
    const id = stack.pop();
    addError(`Unclosed element <${nodes[id].name}>`, nodes[id].offset);
  }

  function emitText(from, to) {
    const raw = text.slice(from, to);
    const startLine = line; // capture BEFORE advancing (cursor is at `from` here)
    advanceTo(to);
    if (trimWs && raw.trim() === '') return;
    pushNode({
      kind: NodeKind.TEXT,
      name: '#text',
      value: decodeEntities(raw),
      raw,
      offset: from,
      end: to,
      line: startLine,
    });
  }

  function handleComment(lt) {
    const end = text.indexOf('-->', lt + 4);
    const stop = end === -1 ? len : end + 3;
    if (end === -1) addError('Unterminated comment', lt);
    const value = text.slice(lt + 4, end === -1 ? len : end);
    const startLine = line;
    advanceTo(stop);
    pushNode({ kind: NodeKind.COMMENT, name: '#comment', value, offset: lt, end: stop, line: startLine });
  }

  function handleCDATA(lt) {
    const end = text.indexOf(']]>', lt + 9);
    const stop = end === -1 ? len : end + 3;
    if (end === -1) addError('Unterminated CDATA section', lt);
    const value = text.slice(lt + 9, end === -1 ? len : end);
    const startLine = line;
    advanceTo(stop);
    pushNode({ kind: NodeKind.CDATA, name: '#cdata', value, offset: lt, end: stop, line: startLine });
  }

  function handleProcessingInstruction(lt) {
    const end = text.indexOf('?>', lt + 2);
    const stop = end === -1 ? len : end + 2;
    if (end === -1) addError('Unterminated processing instruction', lt);
    const inner = text.slice(lt + 2, end === -1 ? len : end);
    const startLine = line;
    advanceTo(stop);
    // Split target and data.
    const m = inner.match(/^([^\s]+)\s*([\s\S]*)$/);
    const target = m ? m[1] : inner;
    const data = m ? m[2] : '';
    if (target.toLowerCase() === 'xml') {
      // XML declaration.
      declaration = parseAttributes(data).reduce((o, a) => { o[a.name] = a.value; return o; }, {});
      pushNode({ kind: NodeKind.DECLARATION, name: '?xml', value: data, attributes: parseAttributes(data), offset: lt, end: stop, line: startLine });
    } else {
      pushNode({ kind: NodeKind.PI, name: target, value: data, offset: lt, end: stop, line: startLine });
    }
  }

  function handleDoctype(lt) {
    // DOCTYPE can contain nested [] with < > — scan with bracket awareness.
    let j = lt + 9;
    let depth = 0;
    while (j < len) {
      const ch = text[j];
      if (ch === '[') depth++;
      else if (ch === ']') depth--;
      else if (ch === '>' && depth <= 0) break;
      j++;
    }
    const stop = j < len ? j + 1 : len;
    const value = text.slice(lt + 2, j).trim();
    const startLine = line;
    advanceTo(stop);
    pushNode({ kind: NodeKind.DOCTYPE, name: '!doctype', value, offset: lt, end: stop, line: startLine });
  }

  function handleOpenTag(lt) {
    // Find the end of the tag '>' respecting quoted attribute values.
    let j = lt + 1;
    let inQuote = '';
    while (j < len) {
      const ch = text[j];
      if (inQuote) {
        if (ch === inQuote) inQuote = '';
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) { addError('Unterminated start tag', lt); advanceTo(len); return; }

    const selfClosing = text[j - 1] === '/';
    const inner = text.slice(lt + 1, selfClosing ? j - 1 : j);
    // name is up to first whitespace.
    let k = 0;
    while (k < inner.length && isNameChar(inner[k])) k++;
    const name = inner.slice(0, k);
    const attrStr = inner.slice(k);
    const attributes = parseAttributes(attrStr);
    attributeCount += attributes.length;

    const colon = name.indexOf(':');
    const prefix = colon > 0 ? name.slice(0, colon) : '';
    const local = colon > 0 ? name.slice(colon + 1) : name;

    const startLine = line;
    const stop = j + 1;
    advanceTo(stop);

    const id = pushNode({
      kind: NodeKind.ELEMENT,
      name, prefix, local,
      attributes,
      selfClosing,
      offset: lt,
      end: stop,
      openEnd: stop,
      line: startLine,
    });
    elementCount++;
    if (!selfClosing) {
      stack.push(id);
      if (stack.length > maxDepth) maxDepth = stack.length;
    }
  }

  function handleCloseTag(lt) {
    const end = text.indexOf('>', lt);
    const stop = end === -1 ? len : end + 1;
    const name = text.slice(lt + 2, end === -1 ? len : end).trim();
    advanceTo(stop);
    // Pop matching element; tolerate mismatches.
    if (stack.length === 0) {
      addError(`Unexpected closing tag </${name}>`, lt);
      return;
    }
    const topId = stack[stack.length - 1];
    if (nodes[topId].name === name) {
      nodes[topId].closeEnd = stop;
      stack.pop();
    } else {
      // Mismatched close: search stack for a match to recover.
      let found = -1;
      for (let s = stack.length - 1; s >= 0; s--) {
        if (nodes[stack[s]].name === name) { found = s; break; }
      }
      if (found >= 0) {
        for (let s = stack.length - 1; s >= found; s--) {
          if (s !== found) addError(`Auto-closed <${nodes[stack[s]].name}> due to </${name}>`, lt);
          nodes[stack[s]].closeEnd = stop;
        }
        stack.length = found;
      } else {
        addError(`Stray closing tag </${name}> (no matching open)`, lt);
      }
    }
  }

  return {
    nodes,
    rootIds,
    errors,
    declaration,
    stats: {
      nodeCount: nodes.length,
      elementCount,
      attributeCount,
      maxDepth,
      byteLength: len,
    },
  };
}

/**
 * Parse an attribute list fragment (the text after a tag name).
 * Returns [{name, value, quote}] with entity-decoded values.
 */
export function parseAttributes(str) {
  const attrs = [];
  const re = /([^\s=/<>]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/g;
  let m;
  while ((m = re.exec(str)) !== null) {
    if (!m[1]) { if (re.lastIndex === m.index) re.lastIndex++; continue; }
    const rawVal = m[3] ?? m[4] ?? m[5];
    attrs.push({
      name: m[1],
      value: rawVal === undefined ? '' : decodeEntities(rawVal),
      valueless: rawVal === undefined,
      quote: m[3] !== undefined ? '"' : m[4] !== undefined ? "'" : '',
    });
  }
  return attrs;
}

/**
 * Concatenate the direct text/cdata content of an element node.
 */
export function getTextContent(nodes, node) {
  let out = '';
  for (const cid of node.children) {
    const child = nodes[cid];
    if (child.kind === NodeKind.TEXT || child.kind === NodeKind.CDATA) out += child.value;
  }
  return out;
}

/**
 * Compute an XPath-ish path string for a node (used in the inspector).
 */
export function computePath(nodes, id) {
  const parts = [];
  let cur = id;
  while (cur !== -1 && cur !== undefined) {
    const n = nodes[cur];
    if (!n) break;
    if (n.kind === NodeKind.ELEMENT) {
      // sibling index among same-named element siblings
      let idx = 1, count = 0;
      const parent = n.parent === -1 ? { children: nodes.filter((x) => x.parent === -1).map((x) => x.id) } : nodes[n.parent];
      for (const sid of parent.children) {
        const s = nodes[sid];
        if (s.kind === NodeKind.ELEMENT && s.name === n.name) {
          count++;
          if (sid === n.id) idx = count;
        }
      }
      parts.unshift(count > 1 ? `${n.name}[${idx}]` : n.name);
    } else if (n.kind === NodeKind.TEXT) {
      parts.unshift('text()');
    }
    cur = n.parent;
  }
  return '/' + parts.join('/');
}
