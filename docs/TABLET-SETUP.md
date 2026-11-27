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

If the section says **HTTPS UNAVAILABLE — TABLETS USE HTTP**, the reason is shown under it. Tablets
still work over plain HTTP; nothing below is needed until HTTPS is available again.

## Fire HD 10 (Silk browser)

1. On the tablet, open the camera or a QR app and scan the **TABLET SETUP** code, or type the `/setup`
   address into Silk.
2. Tap **DOWNLOAD THE CERTIFICATE**. The file `bca-local-ca.crt` goes to Downloads. If Silk offers to
   open or install it right away and nothing happens, that is fine: the file normally stays in Downloads.
3. Open **Settings** on the tablet. Fire OS menu names vary by version. Look for
   **Security & Privacy › Credential storage › Install from storage** (on some versions:
   **Security › Install from storage** or **Install certificates**).
4. Pick `bca-local-ca.crt` from Downloads. Give it the name **BCA**. If asked what it is for, choose
   **VPN and apps** (or **CA certificate**).
5. If the tablet asks you to set a screen lock (PIN), set one: Android requires it for installed
   certificates.
6. Back in Silk, tap **CONTINUE TO BCA** on the setup page, then pair: on the PC press **SHOW** under
   Tablet / LAN and scan the pairing QR code (it now starts with `https://`).

## Android tablet (Chrome), Android 11 and later

On Android 11 and later a CA certificate cannot be installed by tapping the download; it has to be
installed from Settings.

1. Scan the **TABLET SETUP** QR code or open the `/setup` address in Chrome.
2. Tap **DOWNLOAD THE CERTIFICATE**. If Android says the certificate can't be installed from the browser,
   dismiss it: the file is normally saved in Downloads anyway. If it is not there, use the
   setup page's download link once more and choose **Download** if offered.
3. Open **Settings › Security › Encryption & credentials › Install a certificate › CA certificate**
   (on some phones: **Settings › Security & privacy › More security settings › Encryption & credentials**).
4. Tap **Install anyway**, confirm with your screen lock, and pick `bca-local-ca.crt` from Downloads.
5. Back in Chrome, tap **CONTINUE TO BCA** and pair with the pairing QR code from the PC (**SHOW** under
   Tablet / LAN).

## iPad (short note)

Open the `/setup` page in Safari and tap **DOWNLOAD THE CERTIFICATE**; Safari offers to download a
configuration profile. Install it in **Settings › General › VPN & Device Management**, then turn on full
trust for it in **Settings › General › About › Certificate Trust Settings**. Then pair with the pairing QR
code as above.

## App icon and fullscreen

- **Home-screen icon.** With BCA open, use the browser menu's **Add to Home screen** (Silk and Chrome:
  the ⋮ or menu button). BCA then opens from its own icon.
- **Fullscreen.** Use BCA's own fullscreen button in the app to hide the browser bars while you play.

## Old bookmarks

Bookmarks and home-screen icons made before HTTPS (`http://…:4787/…`) keep working: BCA forwards them
to the same address over HTTPS, pairing code included. A tablet that does not have the certificate yet
shows a certificate warning there instead; install the certificate first.

## Turning HTTPS off

**Settings › Tablet / LAN › HTTPS** turns HTTPS off; tablets then use plain HTTP as before. Turning it
back on needs no new install: the same CA is kept.

## Removing the certificate later

- **Fire tablet / Android:** **Settings › Security › Encryption & credentials › User credentials** (Fire
  OS: look under **Credential storage** for **User credentials** or **Trusted credentials › User**), tap
  **BCA Local CA (…)** and remove it. **Clear credentials** removes every certificate you installed.
- **iPad:** **Settings › General › VPN & Device Management**, tap the BCA profile, **Remove Profile**.

The name on the tablet, **BCA Local CA (…)**, ends with a short code that is different on every PC, so
you can tell two PCs' certificates apart. On the PC the CA lives in BCA's data folder under `tls\`;
deleting that folder makes BCA create a new CA, which every tablet then has to install again.
