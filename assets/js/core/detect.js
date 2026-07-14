// detect.js — infer the semantic type of a string value.
//
// Used to (a) show a type badge in the tree/inspector, and (b) decide how to
// render embedded content (pretty-print JSON, render HTML preview, linkify
// URLs, swatch colors, …). Pure functions, no DOM.

const RE = {
  integer: /^[+-]?\d+$/,
  decimal: /^[+-]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?$/,
  boolean: /^(?:true|false)$/i,
  isoDate: /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/,
  date: /^\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}$/,
  url: /^(?:https?|ftp|ftps|s3|file):\/\/[^\s]+$/i,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  hexColor: /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i,
  ipv4: /^(?:\d{1,3}\.){3}\d{1,3}$/,
  base64: /^[A-Za-z0-9+/]{16,}={0,2}$/,
  phone: /^[+]?[\d\s().-]{7,}$/,
  currency: /^[$€£¥₹]\s?[+-]?\d[\d,]*(?:\.\d+)?$/,
};

/**
 * @typedef {Object} Detection
 * @property {string} type   machine key (e.g. 'json', 'html', 'number')
 * @property {string} label  human label for a badge
 * @property {*} [parsed]     for json: the parsed object; for number: the number
 */

/**
 * Classify a raw string value.
 * @param {string} value
 * @returns {Detection}
 */
export function detectType(value) {
  if (value == null) return { type: 'null', label: 'null' };
  const v = value.trim();
  if (v === '') return { type: 'empty', label: 'empty' };

  // JSON — object or array (cheap first-char gate before the expensive parse).
  const c0 = v[0];
  const cN = v[v.length - 1];
  if ((c0 === '{' && cN === '}') || (c0 === '[' && cN === ']')) {
    try {
      const parsed = JSON.parse(v);
      if (parsed && typeof parsed === 'object') {
        return { type: 'json', label: 'JSON', parsed };
      }
    } catch { /* not json */ }
  }

  // HTML — looks like it contains element markup.
  if (looksLikeHTML(v)) return { type: 'html', label: 'HTML' };

  if (RE.boolean.test(v)) return { type: 'boolean', label: 'boolean' };
  if (RE.integer.test(v)) return { type: 'integer', label: 'integer', parsed: Number(v) };
  if (RE.decimal.test(v)) return { type: 'number', label: 'number', parsed: Number(v) };
  if (RE.isoDate.test(v)) return { type: 'datetime', label: 'date/time' };
  if (RE.uuid.test(v)) return { type: 'uuid', label: 'UUID' };
  if (RE.hexColor.test(v)) return { type: 'color', label: 'color' };
  if (RE.email.test(v)) return { type: 'email', label: 'email' };
  if (RE.url.test(v)) return { type: 'url', label: 'URL' };
  if (RE.ipv4.test(v) && v.split('.').every((n) => +n <= 255)) return { type: 'ip', label: 'IP' };
  if (RE.currency.test(v)) return { type: 'currency', label: 'currency' };
  if (RE.date.test(v)) return { type: 'date', label: 'date' };
  if (v.length > 24 && RE.base64.test(v) && v.length % 4 === 0) return { type: 'base64', label: 'base64' };
  if (RE.phone.test(v) && (v.match(/\d/g) || []).length >= 7) return { type: 'phone', label: 'phone' };

  if (v.length > 120) return { type: 'text-long', label: 'text' };
  return { type: 'string', label: 'string' };
}

/**
 * Heuristic: does this string contain HTML markup worth rendering?
 * Requires a recognizable tag pair or a known void/inline tag.
 */
export function looksLikeHTML(v) {
  if (v.indexOf('<') === -1 || v.indexOf('>') === -1) return false;
  // A start tag followed later by its close, OR common self-contained tags.
  const tagRe = /<([a-zA-Z][a-zA-Z0-9]*)(\s[^<>]*)?\/?>/;
  const m = v.match(tagRe);
  if (!m) return false;
  const KNOWN = new Set([
    'a', 'p', 'div', 'span', 'br', 'b', 'i', 'u', 'em', 'strong', 'ul', 'ol', 'li',
    'table', 'tr', 'td', 'th', 'thead', 'tbody', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'img', 'hr', 'pre', 'code', 'blockquote', 'section', 'article', 'header', 'footer',
    'html', 'body', 'head', 'title', 'meta', 'link', 'style', 'script', 'button', 'input',
    'label', 'form', 'nav', 'small', 'sup', 'sub', 'figure', 'figcaption', 'font', 'center',
  ]);
  const tag = m[1].toLowerCase();
  if (KNOWN.has(tag)) return true;
  // Otherwise require a matching close tag to reduce false positives.
  return new RegExp(`</${m[1]}\\s*>`).test(v);
}

// Icon glyph (emoji-free, drawn via CSS class) mapping is done in the view;
// here we expose a stable color-family key per type for badges.
export const TYPE_FAMILY = {
  json: 'accent', html: 'magenta', number: 'cyan', integer: 'cyan',
  boolean: 'amber', datetime: 'violet', date: 'violet', url: 'blue',
  email: 'blue', uuid: 'slate', color: 'rainbow', ip: 'teal',
  base64: 'slate', currency: 'green', phone: 'teal', string: 'muted',
  'text-long': 'muted', empty: 'muted', null: 'muted',
};

/**
 * Try to parse a color string into a CSS color for a swatch.
 */
export function colorSwatch(value) {
  const v = value.trim();
  return RE.hexColor.test(v) ? v : null;
}
