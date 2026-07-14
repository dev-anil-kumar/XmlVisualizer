// graph-layout.js — compute a horizontal tidy-tree layout for the Graph view.
//
// Only ELEMENT nodes become graph nodes; their leaf text is folded into a
// one-line preview on the node. Layout is a simplified Reingold-Tilford:
// leaves get sequential vertical slots; internal nodes centre over children.
// Iterative (explicit stack) so very deep trees don't blow the call stack.

import { NodeKind, getTextContent } from './parser.js';

const NODE_H = 44;
const V_GAP = 18;
const H_GAP = 64;
const CHAR_W = 7.4;
const NODE_PAD = 28;
const MIN_W = 120;
const MAX_W = 320;

export function layoutGraph(nodes, rootIds, opts = {}) {
  const maxNodes = opts.maxNodes ?? 4000;

  // Collect element children per node.
  const elemChildren = (n) => n.children.filter((cid) => nodes[cid].kind === NodeKind.ELEMENT);

  // BFS/DFS to gather included element nodes up to maxNodes.
  const included = new Set();
  const order = [];
  const roots = rootIds.filter((id) => nodes[id].kind === NodeKind.ELEMENT);
  let truncated = false;

  const stack = [...roots].reverse();
  while (stack.length) {
    const id = stack.pop();
    if (included.has(id)) continue;
    if (included.size >= maxNodes) { truncated = true; break; }
    included.add(id);
    order.push(id);
    const kids = elemChildren(nodes[id]);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }

  const childrenOf = new Map();
  for (const id of order) {
    childrenOf.set(id, elemChildren(nodes[id]).filter((c) => included.has(c)));
  }

  const gnodes = new Map();
  for (const id of order) {
    const n = nodes[id];
    const label = n.name;
    const text = getTextContent(nodes, n).trim().replace(/\s+/g, ' ');
    const attrCount = (n.attributes || []).length;
    const childCount = childrenOf.get(id).length;
    let sub = '';
    if (text) sub = text.length > 40 ? text.slice(0, 40) + '…' : text;
    else if (childCount) sub = `${childCount} child${childCount > 1 ? 'ren' : ''}`;
    const w = Math.max(MIN_W, Math.min(MAX_W,
      Math.max(label.length, sub.length) * CHAR_W + NODE_PAD + (attrCount ? 26 : 0)));
    gnodes.set(id, { id, label, sub, attrCount, childCount, depth: n.depth, w, h: NODE_H, x: 0, y: 0 });
  }

  // Assign y via post-order; x via depth.
  let leafCursor = 0;
  const yById = new Map();

  // Iterative post-order.
  for (const root of roots) {
    if (!included.has(root)) continue;
    const st = [{ id: root, visited: false }];
    while (st.length) {
      const frame = st[st.length - 1];
      const kids = childrenOf.get(frame.id);
      if (!frame.visited) {
        frame.visited = true;
        for (let i = kids.length - 1; i >= 0; i--) st.push({ id: kids[i], visited: false });
      } else {
        st.pop();
        if (kids.length === 0) {
          yById.set(frame.id, leafCursor * (NODE_H + V_GAP) + NODE_H / 2);
          leafCursor++;
        } else {
          const first = yById.get(kids[0]);
          const last = yById.get(kids[kids.length - 1]);
          yById.set(frame.id, (first + last) / 2);
        }
      }
    }
  }

  // depth -> x via cumulative max width per column.
  const colWidth = new Map();
  for (const id of order) {
    const g = gnodes.get(id);
    colWidth.set(g.depth, Math.max(colWidth.get(g.depth) || 0, g.w));
  }
  const colX = new Map();
  let acc = 0;
  const depths = [...colWidth.keys()].sort((a, b) => a - b);
  const minDepth = depths.length ? depths[0] : 0;
  for (const d of depths) {
    colX.set(d, acc);
    acc += colWidth.get(d) + H_GAP;
  }

  let maxX = 0, maxY = 0;
  const outNodes = [];
  for (const id of order) {
    const g = gnodes.get(id);
    g.x = colX.get(g.depth) || 0;
    g.y = yById.get(id) || 0;
    outNodes.push(g);
    maxX = Math.max(maxX, g.x + g.w);
    maxY = Math.max(maxY, g.y + g.h / 2);
  }

  const edges = [];
  for (const id of order) {
    for (const cid of childrenOf.get(id)) {
      edges.push({ from: id, to: cid });
    }
  }

  return {
    nodes: outNodes,
    edges,
    width: maxX + 20,
    height: maxY + 20,
    truncated,
    total: order.length,
  };
}
