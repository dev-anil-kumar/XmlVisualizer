// xml-worker.js — off-main-thread XML parsing + derived conversions.
//
// The worker parses raw text once, retains the node model, and answers
// follow-up conversion/table requests from that cached model so switching
// views never reparses and never blocks the UI thread.

import { parseXML } from '../core/parser.js';
import { toJSON, toYAML, formatXML, minifyXML } from '../core/convert.js';
import { detectRecordCandidates, buildTable, tableToDelimited } from '../core/table.js';

let model = null; // { nodes, rootIds, errors, declaration, stats }

self.onmessage = (e) => {
  const msg = e.data;
  try {
    switch (msg.type) {
      case 'parse': {
        const t0 = now();
        const parsed = parseXML(msg.text, msg.options || {});
        const parseMs = now() - t0;
        // Report real UTF-8 byte size, not the UTF-16 code-unit count the
        // parser tracks (which under-reports CJK/emoji documents).
        try { parsed.stats.byteLength = new TextEncoder().encode(msg.text).length; } catch { /* keep char count */ }
        model = parsed;
        self.postMessage({
          type: 'parsed',
          id: msg.id,
          model: parsed,
          parseMs,
        });
        break;
      }
      case 'convert': {
        if (!model) return fail(msg.id, 'No document parsed');
        const text = runConvert(msg.kind, msg.options || {});
        self.postMessage({ type: 'convert', id: msg.id, kind: msg.kind, text });
        break;
      }
      case 'table': {
        if (!model) return fail(msg.id, 'No document parsed');
        const candidates = detectRecordCandidates(model.nodes, model.rootIds);
        const recordName = msg.recordName || (candidates[0] && candidates[0].name);
        const table = recordName ? buildTable(model.nodes, model.rootIds, recordName) : null;
        self.postMessage({ type: 'table', id: msg.id, candidates, table });
        break;
      }
      case 'export-table': {
        if (!model) return fail(msg.id, 'No document parsed');
        const table = buildTable(model.nodes, model.rootIds, msg.recordName);
        const text = tableToDelimited(table, msg.sep || ',');
        self.postMessage({ type: 'export-table', id: msg.id, text });
        break;
      }
      case 'free':
        model = null;
        break;
      default:
        fail(msg.id, `Unknown message type: ${msg.type}`);
    }
  } catch (err) {
    fail(msg.id, err && err.message ? err.message : String(err));
  }
};

function runConvert(kind, options) {
  const { nodes, rootIds } = model;
  switch (kind) {
    case 'json': return toJSON(nodes, rootIds, options);
    case 'yaml': return toYAML(nodes, rootIds, options);
    case 'format': return formatXML(nodes, rootIds, options);
    case 'minify': return minifyXML(nodes, rootIds);
    default: throw new Error(`Unknown convert kind: ${kind}`);
  }
}

function fail(id, message) {
  self.postMessage({ type: 'error', id, message });
}

function now() {
  // performance.timeOrigin-based clock is available in workers.
  return (self.performance && self.performance.now) ? self.performance.now() : 0;
}
