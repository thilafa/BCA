import * as crypto from 'node:crypto'

/**
 * Set by CONTINUE WITHOUT HTTPS: this device chose plain HTTP while LAN HTTPS runs. A preference, never a credential
 * (pairing is unchanged). Not HttpOnly: the app reads it to show THIS DEVICE · HTTP.
 */
export const HTTP_CHOICE_COOKIE = 'bca_http'
/** A tiny endpoint the entry page fetches over HTTPS: it loads only when the device trusts BCA's certificate. */
export const PROBE_PATH = '/https-probe'
/** Sets HTTP_CHOICE_COOKIE and goes on to `?to=` (a path on this server). */
export const USE_HTTP_PATH = '/use-http'

/** how long the probe may take before the device counts as not trusting the certificate */
const PROBE_TIMEOUT_MS = 2500

/**
 * The page's only script. It probes HTTPS on the host it was asked on; a device that trusts the certificate goes on
 * to the same path and query over HTTPS (a pairing token goes along), any other shows the card. The CONTINUE link
 * gets the path and query here, so the server never puts them (or a token) into the page.
 */
const SCRIPT = `(function(){` +
  `document.getElementById('http').href='${USE_HTTP_PATH}?to='+encodeURIComponent(location.pathname+location.search);` +
  `function show(){document.getElementById('wait').hidden=true;document.getElementById('card').hidden=false}` +
  `if(typeof fetch!=='function'||typeof AbortController!=='function'){show();return}` +
  `var c=new AbortController();var t=setTimeout(function(){c.abort()},${PROBE_TIMEOUT_MS});` +
  `fetch('https://'+location.host+'${PROBE_PATH}',{mode:'no-cors',cache:'no-store',signal:c.signal}).then(` +
  `function(){clearTimeout(t);location.replace('https://'+location.host+location.pathname+location.search)},` +
  `function(){clearTimeout(t);show()})})()`

const SCRIPT_HASH = crypto.createHash('sha256').update(SCRIPT).digest('base64')

/**
 * The entry page's Content-Security-Policy: its own style, its one script by hash, and a fetch to HTTPS on `host`
 * (the Host it was asked on, already checked to be one of this server's own addresses).
 */
export function entryPageCsp(host: string): string {
  return `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${SCRIPT_HASH}'; connect-src https://${host}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`
}

/**
 * What a LAN device gets for the app's pages over plain HTTP while LAN HTTPS runs (instead of a blind redirect to
 * HTTPS a device without the certificate cannot open): `BCA · CONNECTING…` while it checks, then either HTTPS or the
 * card. Self-contained, the same for every device: no host, address, token or code in it. Colours follow the app.
 */
export function entryPage(): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BCA</title>
<style>
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{height:100%}
body{margin:0;padding:16px;display:flex;align-items:center;justify-content:center;background:#0b0e10;color:#dce0d8;font:500 18px/1.4 'Barlow Condensed','Arial Narrow',system-ui,sans-serif}
main{width:min(100%,28rem);min-width:0}
p{margin:0;overflow-wrap:anywhere}
.label{font-weight:600;font-size:14px;letter-spacing:.16em;text-transform:uppercase;color:#7d878c}
.wait{text-align:center}
.card{display:flex;flex-direction:column;gap:14px;padding:17px 21px;background:#151a1d;border:1px solid #2a3236}
.brand{font-weight:700;font-size:22px;letter-spacing:.2em;color:#dce0d8}
.title{font-size:17px;color:#f2a53a}
.note{font-size:13px}
a.button{display:flex;align-items:center;justify-content:center;width:100%;min-height:56px;padding:8px 12px;font-size:18px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;text-align:center;text-decoration:none;color:#dce0d8;background:#151a1d;border:1px solid #2a3236}
a.button:focus-visible{outline:2px solid #4fd1d9;outline-offset:2px}
a.primary{color:#4fd1d9;border-color:#4fd1d9}
.later{margin-top:12px}
</style>
</head><body>
<main>
<p id="wait" class="label wait">BCA · CONNECTING…</p>
<section id="card" class="card" hidden>
<p class="brand">BCA</p>
<p class="label title">CERTIFICATE NOT INSTALLED</p>
<a class="button primary" href="/setup">INSTALL CERTIFICATE</a>
<p class="label note">ONCE PER DEVICE · ABOUT A MINUTE</p>
<a id="http" class="button later" href="${USE_HTTP_PATH}">CONTINUE WITHOUT HTTPS</a>
<p class="label note">WORKS THE SAME · THE CONNECTION IS NOT ENCRYPTED</p>
</section>
</main>
<script>${SCRIPT}</script>
</body></html>
`
}
