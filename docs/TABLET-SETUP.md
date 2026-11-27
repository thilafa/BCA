# Tablet setup

BCA runs on your PC. A tablet on the same home network opens it in its browser. With
**Settings › Tablet / LAN › LAN ACCESS** on, tablets connect over HTTPS through a small certificate
authority (CA) that BCA creates on your PC the first time. Install that CA certificate **once on each
tablet**; after that the tablet trusts BCA, and BCA renews its own certificate by itself (for example when
your PC gets a new address), so you never install it again.

The certificate only works for addresses on your home network (10.x, 172.16–31.x, 192.168.x, 127.x and
`localhost`). Even if someone copied it, it could not be used to impersonate a website. Its private key
stays on your PC, encrypted by Windows, and is never sent anywhere.

## Before you start

1. On the PC, open BCA › **Settings › Tablet / LAN** and turn **LAN ACCESS** on. **HTTPS** is on by
   default.
2. Under **TABLET SETUP** you see a QR code and an address like `http://192.168.1.20:4787/setup`.
   That page holds the certificate and the short version of these steps. It carries no pairing code.
3. The block also shows the certificate's name, **BCA Local CA (…)**, and the start of its **SHA-256
   fingerprint** (`AB:12:CD:…`). The setup page shows them too. When you install the certificate, check
   that the tablet shows the same name and that its SHA-256 fingerprint starts the same way. If they
   differ, do not install it: something on your network replaced the file.

## Pairing a tablet

Each tablet pairs once. On the PC, press **SHOW** under **Settings › Tablet / LAN**: it shows a six-digit
**pairing code** (like `482 913`), a QR code and the address to open (`https://192.168.1.20:4787/`).

- **Type the code.** Open the address on the tablet. An unpaired tablet gets an **ENTER PAIRING CODE**
  page; type the six digits and tap **PAIR**.
- **Or scan the QR code.** It opens the same page with the code filled in, and the page sends it at once.

After a right code the tablet keeps a long-lived pairing cookie and opens BCA directly from then on; the
code is not needed again. Tablets that were paired before pairing codes existed stay paired.

- **Wrong codes.** After 5 wrong codes in a minute, that tablet sees **TOO MANY TRIES — WAIT A MINUTE**.
  After 20 wrong codes in 10 minutes (from any devices), BCA changes the code by itself and, for the next
  5 minutes, refuses every code from every device (they see the same **TOO MANY TRIES** page). The PC
  shows **PAIRING CODE CHANGED AFTER MANY WRONG TRIES** in amber, and **NO NEW DEVICE CAN PAIR UNTIL
  14:32** while the pause lasts. Paired tablets are not affected. If the new code could not be saved, the
  PC says **PAIRING CODE CHANGED — NOT SAVED: …** instead: the new code works until BCA restarts; press
  **ROTATE CODE** once the problem is fixed.
- **ROTATE CODE** (on the PC only) makes a new code; paired tablets stay paired.
- **UNPAIR ALL DEVICES** (on the PC only) disconnects every paired tablet and changes the code; each
  tablet then pairs again with the new code.
- The code is shown only on the PC. Tablets never receive it, and BCA never writes it to a log.

If the section says **HTTPS UNAVAILABLE — TABLETS USE HTTP**, the reason is shown under it. Tablets
still work over plain HTTP; nothing below is needed until HTTPS is available again.

## Fire HD 10 (Silk browser)

1. On the tablet, open the camera or a QR app and scan the **TABLET SETUP** code, or type the `/setup`
   address into Silk.
2. Tap **DOWNLOAD THE CERTIFICATE**. The file `BCA-Local-CA.crt` is saved to Downloads as an ordinary
   download (the tablet does not try to install it from the browser).
3. Open **Settings** on the tablet. Fire OS menu names vary by version. Look for
   **Security & Privacy › Credential storage › Install from storage** (on some versions:
   **Security › Install from storage** or **Install certificates**).
4. Pick `BCA-Local-CA.crt` from Downloads. Give it the name **BCA**. If asked what it is for, choose
   **VPN and apps** (or **CA certificate**).
5. If the tablet asks you to set a screen lock (PIN), set one: Android requires it for installed
   certificates.
6. Back in Silk, tap **CONTINUE TO BCA** on the setup page, then pair: type the pairing code from the
   PC (**SHOW** under Tablet / LAN), or scan the pairing QR code (it now starts with `https://`).

## Android tablet (Chrome), Android 11 and later

On Android 11 and later a CA certificate cannot be installed by tapping the download; it has to be
installed from Settings.

1. Scan the **TABLET SETUP** QR code or open the `/setup` address in Chrome.
2. Tap **DOWNLOAD THE CERTIFICATE**. The file `BCA-Local-CA.crt` is saved to Downloads as an ordinary
   download.
3. Open **Settings › Security › Encryption & credentials › Install a certificate › CA certificate**
   (on some phones: **Settings › Security & privacy › More security settings › Encryption & credentials**).
4. Tap **Install anyway**, confirm with your screen lock, and pick `BCA-Local-CA.crt` from Downloads.
5. Back in Chrome, tap **CONTINUE TO BCA** and pair with the pairing code or the pairing QR code from
   the PC (**SHOW** under Tablet / LAN).

## iPad (short note)

Open the `/setup` page in Safari and tap the **certificate** link in the iPad section (not the download
button, which saves a plain file); Safari offers to download a configuration profile. Install it in **Settings › General › VPN & Device Management**, then turn on full
trust for it in **Settings › General › About › Certificate Trust Settings**. Then pair with the pairing code
or the pairing QR code as above.

## App icon and fullscreen

- **Home-screen icon.** With BCA open, use the browser menu's **Add to Home screen** (Silk and Chrome:
  the ⋮ or menu button). BCA then opens from its own icon.
- **Fullscreen.** Use BCA's own fullscreen button in the app to hide the browser bars while you play.

## Old bookmarks

Bookmarks and home-screen icons made before HTTPS (`http://…:4787/…`) keep working: BCA forwards them
to the same address over HTTPS. A tablet that does not have the certificate yet shows a certificate warning
there instead; install the certificate first.

After the first visit over HTTPS, make a new bookmark or home-screen icon from the `https://` address. An
old `http://` bookmark still works, but each time it is used it sends the first request over plain HTTP.
Links from before pairing codes that contain `?token=` still pair, but send the pairing token in the
clear over HTTP; prefer a bookmark of the plain address.

## Turning HTTPS off

**Settings › Tablet / LAN › HTTPS** on the PC turns HTTPS off (tablets show the setting but cannot change
it); tablets then use plain HTTP as before. Turning it back on needs no new install: the same CA is kept.

Home-screen icons and bookmarks made from the `https://` address stop working while HTTPS is off (or
unavailable): open the `http://` address instead (the pairing QR code shows it). A tablet paired over
HTTPS pairs once more over HTTP with the code.

## "PORT 4787 IS IN USE — CHOOSE ANOTHER"

Tablets connect to port 4787 by default. When another app holds that port, or Windows reserves it
(Hyper-V, WSL2 and Docker often reserve port ranges), BCA still starts and works on the PC, but tablets
cannot connect. Enter another port under **Settings › Tablet / LAN › PORT** on the PC (tablets show the
setting but cannot change it), for example 4790, and **SET** it. Then open the new address on each tablet
(or scan the pairing QR code again): the old address has the old port in it.

## Removing the certificate later

- **Fire tablet / Android:** **Settings › Security › Encryption & credentials › User credentials** (Fire
  OS: look under **Credential storage** for **User credentials** or **Trusted credentials › User**), tap
  **BCA Local CA (…)** and remove it. **Clear credentials** removes every certificate you installed.
- **iPad:** **Settings › General › VPN & Device Management**, tap the BCA profile, **Remove Profile**.

The name on the tablet, **BCA Local CA (…)**, ends with a short code that is different on every PC, so
you can tell two PCs' certificates apart. On the PC the CA lives in BCA's data folder under `tls\`;
deleting that folder makes BCA create a new CA, which every tablet then has to install again.

## "NEW TABLET CERTIFICATE — INSTALL IT AGAIN ON EACH TABLET"

BCA shows this (amber, under **TABLET SETUP**) when the saved CA could not be used, for example after
Windows was reinstalled or BCA's data was copied from another user account, so the key cannot be
decrypted any more. BCA moved the old files aside (`tls\ca.crt.bad`, `tls\ca.key.enc.bad`) and made a
new CA. Remove the old **BCA Local CA (…)** from each tablet, install the new one as above, then press
**GOT IT**. If the files only could not be read for a moment (another program had them open), BCA does
not replace anything: it shows **HTTPS UNAVAILABLE** and tries again the next time it starts.

**TABLET CERTIFICATE EXPIRES SOON** appears in the CA's last 30 days (it lasts 10 years). After it has
ended, BCA makes a new one at its next start and shows the notice above.
