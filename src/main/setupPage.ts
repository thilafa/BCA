const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/**
 * GET /setup, served over plain HTTP while LAN HTTPS runs: what the certificate is, the download link, the short
 * per-device steps (docs/TABLET-SETUP.md has the long form) and a link to BCA over HTTPS. No token, no state.
 * `host` is the request's Host, already checked to be one of this PC's own addresses.
 */
export function setupPage(host: string, caName: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BCA tablet setup</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;background:#0b0e10;color:#e6e6e6;margin:0 auto;padding:16px;max-width:40rem}
h1,h2{font-weight:600;letter-spacing:.04em}a{color:#f2b33d}
.button{display:inline-block;padding:12px 16px;border:1px solid #f2b33d;text-decoration:none;margin:8px 0}
</style>
</head><body>
<h1>BCA TABLET SETUP</h1>
<p>BCA runs on your PC. Install its certificate on this tablet once, so the tablet connects to BCA securely.
The certificate only works for addresses on your home network, never for websites.</p>
<p><a class="button" href="/ca.crt" download="bca-local-ca.crt">DOWNLOAD THE CERTIFICATE</a><br>${escapeHtml(caName)}</p>
<h2>Fire tablet (Silk)</h2>
<ol>
<li>Download the certificate.</li>
<li>Open Settings and look for Security › Credential storage › Install from storage (menu names vary by Fire OS version).</li>
<li>Pick bca-local-ca.crt from Downloads and name it BCA.</li>
</ol>
<h2>Android (Chrome)</h2>
<ol>
<li>Download the certificate. Tapping the download does not install it.</li>
<li>Open Settings › Security › Encryption &amp; credentials › Install a certificate › CA certificate.</li>
<li>Pick bca-local-ca.crt from Downloads.</li>
</ol>
<h2>iPad</h2>
<p>Download it in Safari, install the profile in Settings › General › VPN &amp; Device Management, then turn it on in
Settings › General › About › Certificate Trust Settings.</p>
<p><a class="button" href="https://${escapeHtml(host)}/">CONTINUE TO BCA</a></p>
<p>Then pair the tablet with the QR code in BCA on the PC (Settings › Tablet / LAN).</p>
</body></html>
`
}
