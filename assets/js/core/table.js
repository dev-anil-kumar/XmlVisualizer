// table.js — turn record-like XML into rows and columns.
//
// Strategy: find element names that occur as repeated siblings (>=2 under a
// common parent). Each such name is a candidate "record". For the chosen
// record name, every occurrence becomes a row; columns are the union of its
// attributes (keyed "@name") and its direct child elements (leaf children
// contribute their text; complex children contribute a compact summary).

import { NodeKind, getTextContent } from './parser.js';

/**
 * Rank candidate record element names.
 * @returns {{name:string, count:number, columns:number, score:number}[]}
 */
export function detectRecordCandidates(nodes, rootIds) {
  // Group siblings by (parentId, childName) and count.
  const groups = new Map(); // name -> {count, parents:Set, colnames:Set}
  const byParent = new Map(); // parentId -> Map(name -> count)

  for (const n of nodes) {
    if (n.kind !== NodeKind.ELEMENT) continue;
    const pid = n.parent;
    if (!byParent.has(pid)) byParent.set(pid, new Map());
    const pm = byParent.get(pid);
    pm.set(n.name, (pm.get(n.name) || 0) + 1);
  }

  for (const [pid, pm] of byParent) {
    for (const [name, count] of pm) {
      if (count < 2) continue;
      if (!groups.has(name)) groups.set(name, { name, count: 0, parents: new Set(), fields: new Set() });
      const g = groups.get(name);
      g.count += count;
      g.parents.add(pid);
    }
  }

  // Compute column richness per candidate by sampling occurrences.
  const occByName = new Map();
  for (const n of nodes) {
    if (n.kind !== NodeKind.ELEMENT || !groups.has(n.name)) continue;
    if (!occByName.has(n.name)) occByName.set(n.name, []);
    occByName.get(n.name).push(n);
  }

  const out = [];
  for (const [name, g] of groups) {
    const occ = occByName.get(name) || [];
    const cols = new Set();
    for (const node of occ.slice(0, 50)) {
      for (const a of node.attributes || []) cols.add('@' + a.name);
      for (const cid of node.children) {
        const c = nodes[cid];
        if (c.kind === NodeKind.ELEMENT) cols.add(c.name);
      }
    }
    const columns = cols.size;
    // Prefer many records with several columns; penalise single-column groups.
    const score = g.count * (1 + Math.min(columns, 12)) * (columns >= 1 ? 1 : 0.2);
    out.push({ name, count: g.count, columns, score });
  }

  out.sort((a, b) => b.score - a.score);
  return out;
}

/**
 * Build a table for a given record element name.
 * @returns {{columns:{key:string,label:string,kind:string}[], rows:{nodeId:number, cells:Object}[], recordName:string}}
 */
export function buildTable(nodes, rootIds, recordName) {
  const occ = [];
  for (const n of nodes) {
    if (n.kind === NodeKind.ELEMENT && n.name === recordName) occ.push(n);
  }

  const colOrder = [];
  const colSeen = new Set();
  const colKind = new Map(); // key -> 'attr' | 'leaf' | 'complex'

  function addCol(key, kind) {
    if (!colSeen.has(key)) { colSeen.add(key); colOrder.push(key); colKind.set(key, kind); }
    else if (kind === 'complex') colKind.set(key, 'complex');
  }

  const rows = [];
  for (const node of occ) {
    const cells = {};
    for (const a of node.attributes || []) {
      const key = '@' + a.name;
      addCol(key, 'attr');
      cells[key] = { value: a.value, kind: 'attr' };
    }
    // Group child elements by name.
    const childrenByName = new Map();
    for (const cid of node.children) {
      const c = nodes[cid];
      if (c.kind !== NodeKind.ELEMENT) continue;
      if (!childrenByName.has(c.name)) childrenByName.set(c.name, []);
      childrenByName.get(c.name).push(c);
    }
    for (const [name, list] of childrenByName) {
      if (list.length === 1) {
        const c = list[0];
        const complex = c.children.some((gid) => nodes[gid].kind === NodeKind.ELEMENT);
        if (complex) {
          addCol(name, 'complex');
          cells[name] = { value: `{${countChildElements(nodes, c)} fields}`, kind: 'complex', nodeId: c.id };
        } else {
          addCol(name, 'leaf');
          cells[name] = { value: getTextContent(nodes, c).trim(), kind: 'leaf', nodeId: c.id };
        }
      } else {
        addCol(name, 'complex');
        cells[name] = { value: `[${list.length}]`, kind: 'array', nodeId: list[0].id };
      }
    }
    rows.push({ nodeId: node.id, cells });
  }

  const columns = colOrder.map((key) => ({
    key,
    label: key,
    kind: colKind.get(key),
  }));

  return { columns, rows, recordName };
}

function countChildElements(nodes, node) {
  let c = 0;
  for (const cid of node.children) if (nodes[cid].kind === NodeKind.ELEMENT) c++;
  return c;
}

/**
 * Serialize a built table to CSV or TSV.
 */
export function tableToDelimited(table, sep = ',') {
  const q = (s) => {
    s = s == null ? '' : String(s);
    // Neutralize spreadsheet formula injection: a cell starting with = + - @
    // (or tab/CR) is evaluated as a formula by Excel/Sheets. Prefix with '.
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    if (sep === ',') {
      // Quote on comma, quote, or ANY line break (a lone \r would otherwise be
      // treated as a record terminator by RFC-4180 readers, splitting the row).
      if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
      return s;
    }
    // TSV: strip tabs and every kind of line break so nothing splits a cell/row.
    return s.replace(/\t/g, ' ').replace(/[\r\n]/g, ' ');
  };
  const header = table.columns.map((c) => q(c.label)).join(sep);
  const lines = table.rows.map((r) =>
    table.columns.map((c) => q(r.cells[c.key] ? r.cells[c.key].value : '')).join(sep)
  );
  return [header, ...lines].join('\n');
}
