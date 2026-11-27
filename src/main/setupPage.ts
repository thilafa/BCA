const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** The name the CA certificate downloads under (docs/TABLET-SETUP.md uses it). */
export const CA_FILE_NAME = 'BCA-Local-CA.crt'

/**
 * GET /setup, served over plain HTTP while LAN HTTPS runs: what the certificate is, the download links, the short
 * per-device steps (docs/TABLET-SETUP.md has the long form), the CA's name and fingerprint to compare, and a link
 * to BCA over HTTPS. No token, no state. `host` is the request's Host, already checked to be one of this PC's own
 * addresses. Colours follow the app: cyan for actions, amber only for warnings.
 */
export function setupPage(host: string, caName: string, caFingerprint: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BCA tablet setup</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;background:#0b0e10;color:#dce0d8;margin:0 auto;padding:16px;max-width:40rem}
h1,h2{font-weight:600;letter-spacing:.04em}a{color:#4fd1d9}
.button{display:inline-flex;align-items:center;box-sizing:border-box;min-height:56px;padding:0 16px;border:1px solid #4fd1d9;text-decoration:none;margin:8px 0}
.mono{font-family:ui-monospace,monospace}
</style>
</head><body>
<h1>BCA TABLET SETUP</h1>
<p>BCA runs on your PC. Install its certificate on this tablet once, so the tablet connects to BCA securely.
The certificate only works for addresses on your home network, never for websites.</p>
<p><a class="button" href="/ca.crt?download" download="${CA_FILE_NAME}">DOWNLOAD THE CERTIFICATE</a></p>
<p>Certificate: <span class="mono">${escapeHtml(caName)}</span><br>
SHA-256 fingerprint starts with: <span class="mono">${escapeHtml(caFingerprint)}</span><br>
Check that BCA on the PC (Settings › Tablet / LAN) shows the same name and fingerprint, and that the tablet shows
them when you install it.</p>
<h2>Fire tablet (Silk)</h2>
<ol>
<li>Download the certificate.</li>
<li>Open Settings and look for Security › Credential storage › Install from storage (menu names vary by Fire OS version).</li>
<li>Pick ${CA_FILE_NAME} from Downloads and name it BCA.</li>
</ol>
<h2>Android (Chrome)</h2>
<ol>
<li>Download the certificate. Tapping the download does not install it.</li>
<li>Open Settings › Security › Encryption &amp; credentials › Install a certificate › CA certificate.</li>
<li>Pick ${CA_FILE_NAME} from Downloads.</li>
</ol>
<h2>iPad</h2>
<p>In Safari, open <a href="/ca.crt">the certificate</a> and allow the profile download. Install it in Settings › General ›
VPN &amp; Device Management, then turn it on in Settings › General › About › Certificate Trust Settings.</p>
<p><a class="button" href="https://${escapeHtml(host)}/">CONTINUE TO BCA</a></p>
<p>Then pair the tablet with the pairing code or the QR code in BCA on the PC (Settings › Tablet / LAN).</p>
</body></html>
`
}
