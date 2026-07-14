// samples.js — built-in demo documents (embedded so they load instantly,
// even offline). Each exercises different features of the app.

export const SAMPLES = {
  feed: {
    label: 'RSS feed',
    hint: 'records → Table, CDATA HTML',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>The Frontend Dispatch</title>
    <link>https://example.com/</link>
    <description>Weekly notes on building for the web.</description>
    <lastBuildDate>2026-07-10T09:30:00Z</lastBuildDate>
    <item>
      <guid>a1f2c3d4-e5b6-4789-90ab-cdef01234567</guid>
      <title>Streaming parsers in the browser</title>
      <link>https://example.com/streaming-parsers</link>
      <author>rae@example.com</author>
      <pubDate>2026-07-08T12:00:00Z</pubDate>
      <category>performance</category>
      <description><![CDATA[
        <p>You can parse <strong>hundreds of megabytes</strong> without freezing the tab.</p>
        <ul><li>Use a Web Worker</li><li>Virtualise the DOM</li></ul>
      ]]></description>
    </item>
    <item>
      <guid>b2a3c4d5-f6e7-4890-a1bc-def012345678</guid>
      <title>Type detection for messy data</title>
      <link>https://example.com/type-detection</link>
      <author>lin@example.com</author>
      <pubDate>2026-07-01T12:00:00Z</pubDate>
      <category>data</category>
      <description><![CDATA[<p>Colours like <code>#4f6ef7</code>, dates, URLs and more.</p>]]></description>
    </item>
    <item>
      <guid>c3b4d5e6-a7f8-4901-b2cd-ef0123456789</guid>
      <title>A tour of XML namespaces</title>
      <link>https://example.com/namespaces</link>
      <author>sam@example.com</author>
      <pubDate>2026-06-24T12:00:00Z</pubDate>
      <category>xml</category>
      <description><![CDATA[<p>Prefixes, defaults and resolution.</p>]]></description>
    </item>
  </channel>
</rss>`,
  },

  config: {
    label: 'App config',
    hint: 'JSON-in-string, colors, types',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<!-- Application configuration -->
<application name="Aurora" version="3.14.2">
  <server host="10.0.1.42" port="8443" secure="true" />
  <theme primary="#4f6ef7" accent="#9b6bff" radius="12" />
  <admin email="ops@aurora.dev" phone="+1 415 555 0142" />
  <deployedAt>2026-05-30T18:22:05Z</deployedAt>
  <featureFlags>{"newEditor":true,"maxUploadMB":512,"beta":["graph","table"]}</featureFlags>
  <endpoints>
    <endpoint id="1" url="https://api.aurora.dev/v3/users" method="GET" />
    <endpoint id="2" url="https://api.aurora.dev/v3/orders" method="POST" />
  </endpoints>
  <notice><![CDATA[<b>Heads up:</b> maintenance window on <a href="https://status.aurora.dev">Sunday</a>.]]></notice>
  <token>eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMiLCJuYW1lIjoiQXVyb3JhIn0.4pcPyMD09olPSyXnrXCjTwXyr</token>
</application>`,
  },

  namespaces: {
    label: 'Namespaces (SOAP)',
    hint: 'prefixes & xmlns',
    xml: `<?xml version="1.0"?>
<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"
               xmlns:m="https://example.com/stock">
  <soap:Header>
    <m:trans xmlns:m="https://example.com/tx" soap:mustUnderstand="1">234</m:trans>
  </soap:Header>
  <soap:Body>
    <m:GetStockPrice>
      <m:StockName>ACME</m:StockName>
      <m:Currency>USD</m:Currency>
    </m:GetStockPrice>
  </soap:Body>
</soap:Envelope>`,
  },
};

/**
 * Generate a large document with N records for a performance test.
 */
export function generateLarge(n = 20000) {
  const cities = ['Berlin', 'Osaka', 'Nairobi', 'Lima', 'Oslo', 'Cairo', 'Perth', 'Quito'];
  const parts = ['<?xml version="1.0" encoding="UTF-8"?>', '<catalog generated="2026-07-13" count="' + n + '">'];
  for (let i = 0; i < n; i++) {
    const city = cities[i % cities.length];
    parts.push(
      `  <product sku="SKU-${100000 + i}" inStock="${i % 3 !== 0}">` +
      `<name>Widget ${i}</name>` +
      `<price currency="USD">${(9.99 + (i % 50)).toFixed(2)}</price>` +
      `<rating>${(1 + (i % 5))}.${i % 10}</rating>` +
      `<warehouse>${city}</warehouse>` +
      `<updated>2026-0${1 + (i % 9)}-15T08:30:00Z</updated>` +
      `</product>`
    );
  }
  parts.push('</catalog>');
  return parts.join('\n');
}
