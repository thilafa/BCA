import * as crypto from 'node:crypto'

/** What the pairing page says after a wrong code. */
export const WRONG_CODE = 'WRONG CODE — TRY AGAIN'
/** What an address that sent too many wrong codes gets. */
export const TOO_MANY_TRIES = 'TOO MANY TRIES — WAIT A MINUTE'

/**
 * The page's only script: a pairing link from the PC's QR code (`/?code=482913`) submits its code at once, through
 * the same POST and the same attempt limits as a typed one. The server never echoes the code into the page.
 */
const AUTO_SUBMIT = `var c=(new URLSearchParams(location.search).get('code')||'').replace(/\\D/g,'');var f=document.getElementById('pair');if(c.length===6){f.elements.code.value=c;f.submit()}`

/** The pairing page's Content-Security-Policy: nothing but its own style and the AUTO_SUBMIT script, by hash. */
export const PAIRING_PAGE_CSP = `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${crypto.createHash('sha256').update(AUTO_SUBMIT).digest('base64')}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`

/**
 * What an unpaired LAN device gets for the app's pages: a form for the six-digit code shown on the PC. A right code
 * sets the pairing cookie (src/main/server.ts). `error` is WRONG_CODE or TOO_MANY_TRIES after a failed try. Colours
 * follow the app: cyan for the action, amber for the error.
 */
export function pairingPage(error?: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BCA — pair this device</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;background:#0b0e10;color:#dce0d8;margin:0 auto;padding:16px;max-width:28rem}
h1{font-weight:600;letter-spacing:.04em;font-size:1.25rem}
form{display:flex;flex-direction:column;gap:12px}
input{box-sizing:border-box;min-height:56px;font:600 2rem/1 ui-monospace,monospace;letter-spacing:.2em;text-align:center;background:#12171a;color:#dce0d8;border:1px solid #3a4448;padding:0 12px}
button{box-sizing:border-box;min-height:56px;font:600 1rem system-ui,sans-serif;letter-spacing:.08em;background:#4fd1d9;color:#0b0e10;border:0;cursor:pointer}
.error{color:#f0b429;font-weight:600}
.hint{color:#9aa39c;font-size:.875rem}
</style>
</head><body>
<h1>ENTER PAIRING CODE</h1>
<p class="hint">THE CODE IS ON THE PC UNDER SETTINGS › SECOND SCREEN. YOU ENTER IT ONCE ON EACH DEVICE.</p>
${error ? `<p class="error" role="alert">${error === TOO_MANY_TRIES ? TOO_MANY_TRIES : WRONG_CODE}</p>\n` : ''}<form id="pair" method="post" action="/pair">
<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" required aria-label="Pairing code" autofocus>
<button type="submit">PAIR</button>
</form>
<script>${AUTO_SUBMIT}</script>
</body></html>
`
}
