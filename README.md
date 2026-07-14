# XML Studio

**See your XML five ways.** A fast, private, zero-server web app that turns any
XML document into five polished views — with per-value type detection, embedded
HTML/JSON decoding, and metadata for every node.

Everything runs **entirely in your browser**. Nothing is uploaded, there is no
build step, and it deploys to GitHub Pages as-is.

![five views: Source · Tree · Graph · Table · JSON/YAML](assets/icons/preview.svg)

## The five formats

| View | What it does |
| --- | --- |
| **Source** | Pretty-printed, syntax-highlighted XML with line numbers, indentation-based folding, a beautify/minify toggle, and selectable indentation. |
| **Tree** | Interactive, virtualized element tree. Attributes are first-class key/value pairs, leaf values get a detected **type chip**, and every node has expand/collapse, count badges, and a metadata inspector. |
| **Graph** | A jsoncrack-style node-link map — pan, zoom, fit-to-screen, search-and-center, and PNG/SVG export. Gated behind a size check for huge files. |
| **Table** | Auto-detects the repeating record element and lays it out as sortable, filterable rows and columns. Re-pick the row element; export CSV / copy TSV. |
| **JSON / YAML** | Converts XML to JSON or YAML with configurable attribute-prefix / text-key conventions and a **lossy-conversion warning** when a convention can't round-trip. |

## Highlights

- **Type detection** on every value: JSON, HTML, numbers, booleans, ISO dates,
  URLs, emails, UUIDs, colors (with swatch), IPs, base64, currency, and more.
- **Embedded content, decoded.** JSON-in-a-string is pretty-printed; HTML blocks
  (including CDATA) render in a **sandboxed iframe** (scripts disabled) with a
  source toggle.
- **Metadata per key** in the inspector: XPath, namespace prefix + resolved URI,
  child/attribute counts, byte + char size, source line, and copy actions
  (value, XPath, outer XML).
- **Built for large files.** Parsing runs in a **Web Worker**; the Source and
  Tree views are **virtualized**; files are read via `File.stream()` with a
  determinate progress bar. Comfortably handles multi-megabyte documents with
  hundreds of thousands of nodes.
- **Resilient parser.** Malformed input is recovered and surfaced as warnings
  with line/column positions — you always see *something*.
- **No XXE / no network.** External entity resolution is never performed; the
  app makes zero network requests with your data.
- **Modern, fluid UI.** Dark/light themes (remembered), keyboard shortcuts
  (`1`–`5` to switch views, `⌘/Ctrl-F` to search), and functional motion.

## Run locally

It's a static site — serve the folder with any HTTP server (ES modules and a
module Web Worker need `http://`, not `file://`):

```bash
# Python
python3 -m http.server 4611
# or Node
npx serve .
```

Then open <http://localhost:4611>.

## Deploy to GitHub Pages

A workflow is included at [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).

1. Push this folder to a GitHub repository.
2. In **Settings → Pages**, set **Source = GitHub Actions**.
3. Push to `main` — the site publishes automatically. (A `.nojekyll` file is
   included so the `assets/` paths are served verbatim.)

No build tooling, bundler, or dependencies are required.

## Project layout

```
index.html                 shell + inline SVG icon sprite
assets/css/                base.css (tokens/reset/layout) · components.css
assets/js/core/            parser · detect · convert · highlight · table · graph-layout · samples · utils · icons
assets/js/worker/          xml-worker.js  (parsing + conversions off the main thread)
assets/js/views/           source · tree · graph · table · convert
assets/js/ui/              viewer · inspector · empty · toast · virtual-list
assets/js/main.js          app controller (ingest, state, worker, shortcuts)
```

## Tech

Vanilla JavaScript (ES modules), no framework, no build step. A single module
Web Worker does the heavy lifting; the parser is a hand-rolled, streaming-style
tokenizer (the browser has no streaming XML parser and `DOMParser` isn't
available in workers).

## License

MIT
