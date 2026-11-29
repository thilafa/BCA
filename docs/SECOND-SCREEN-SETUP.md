# Second screen setup

BCA runs on your PC. Any device with a browser on the same home network opens it as a second screen. With
**Settings › Second screen › LAN ACCESS** on, devices connect over HTTPS through a small certificate
authority (CA) that BCA creates on your PC the first time. Install that CA certificate **once on each
device**; after that the device trusts BCA, and BCA renews its own certificate by itself (for example when
your PC gets a new address), so you never install it again.

The certificate only works for addresses on your home network (10.x, 172.16–31.x, 192.168.x, 127.x and
`localhost`). Even if someone copied it, it could not be used to impersonate a website. Its private key
stays on your PC, encrypted by Windows, and is never sent anywhere.

## Before you start

1. On the PC, open BCA › **Settings › Second screen** and turn **LAN ACCESS** on. **HTTPS** is on by
   default.
2. Under **DEVICE SETUP** you see a QR code and an address like `http://192.168.1.20:4787/setup`.
   That page holds the certificate and the short version of these steps. It carries no pairing code.
3. The block also shows the certificate's name, **BCA Local CA (…)**, and the start of its **SHA-256
   fingerprint** (`AB:12:CD:…`). The setup page shows them too. When you install the certificate, check
   that the device shows the same name and that its SHA-256 fingerprint starts the same way. If they
   differ, do not install it: something on your network replaced the file.

## Pairing a device

Each device pairs once. On the PC, press **SHOW** under **Settings › Second screen**: it shows a six-digit
**pairing code** (like `482 913`), a QR code and the address to open (`https://192.168.1.20:4787/`).

- **Type the code.** Open the address on the device. An unpaired device gets an **ENTER PAIRING CODE**
  page; type the six digits and tap **PAIR**.
- **Or scan the QR code.** It opens the same page with the code filled in, and the page sends it at once.

After a right code the device keeps a long-lived pairing cookie and opens BCA directly from then on; the
code is not needed again. Devices that were paired before pairing codes existed stay paired.

- **Wrong codes.** After 5 wrong codes in a minute, that device sees **TOO MANY TRIES — WAIT A MINUTE**.
  After 20 wrong codes in 10 minutes (from any devices), BCA changes the code by itself and, for the next
  5 minutes, refuses every code from every device (they see the same **TOO MANY TRIES** page). The PC
  shows **PAIRING CODE CHANGED AFTER MANY WRONG TRIES** in amber, and **NO NEW DEVICE CAN PAIR UNTIL
  14:32** while the pause lasts. Paired devices are not affected. If the new code could not be saved, the
  PC says **PAIRING CODE CHANGED — NOT SAVED: …** instead: the new code works until BCA restarts; press
  **ROTATE CODE** once the problem is fixed.
- **ROTATE CODE** (on the PC only) makes a new code; paired devices stay paired.
- **UNPAIR ALL DEVICES** (on the PC only) disconnects every paired device and changes the code; each
  device then pairs again with the new code.
- The code is shown only on the PC. Devices never receive it, and BCA never writes it to a log.

If the section says **HTTPS UNAVAILABLE — DEVICES USE HTTP**, the reason is shown under it. Devices
still work over plain HTTP; nothing below is needed until HTTPS is available again.

## Installing the certificate

Most devices will not install a CA certificate by tapping the download; it has to be installed from the
device's settings.

1. On the device, scan the **DEVICE SETUP** QR code or type the `/setup` address into its browser.
2. Tap **DOWNLOAD THE CERTIFICATE**. The file `BCA-Local-CA.crt` is saved as an ordinary download (the
   browser does not install it). If the download does not start, use the **open the certificate** link
   under the button.
3. Open the device's settings and look for the place where certificates are installed, usually under
   **Security**, **Certificates** or **Credentials** (menu names vary by device and system version). Choose
   to install a **CA certificate**.
4. If the device warns that a CA certificate can be risky, confirm (for example **Install anyway**) and
   unlock the device if it asks. Pick `BCA-Local-CA.crt` from the downloads and give it the name **BCA**. If
   asked what it is for, choose **CA certificate** (or **VPN and apps**).
5. If the device asks you to set a screen lock, set one: some systems require it for installed
   certificates. If the device has a setting to trust certificates fully, turn it on for BCA.
6. Back in the browser, tap **CONTINUE TO BCA** on the setup page, then pair: type the pairing code from
   the PC (**SHOW** under Second screen), or scan the pairing QR code (it now starts with `https://`).

## App icon and fullscreen

- **Home-screen icon.** With BCA open, use the browser menu's **Add to Home screen** (usually
  the ⋮ or menu button). BCA then opens from its own icon.
- **Fullscreen.** Use BCA's own fullscreen button in the app to hide the browser bars while you play.

## Old bookmarks

Bookmarks and home-screen icons made before HTTPS (`http://…:4787/…`) keep working: BCA forwards them
to the same address over HTTPS. A device that does not have the certificate yet shows a certificate warning
there instead; install the certificate first.

After the first visit over HTTPS, make a new bookmark or home-screen icon from the `https://` address. An
old `http://` bookmark still works, but each time it is used it sends the first request over plain HTTP.
Links from before pairing codes that contain `?token=` still pair, but send the pairing token in the
clear over HTTP; prefer a bookmark of the plain address.

## Turning HTTPS off

**Settings › Second screen › HTTPS** on the PC turns HTTPS off (devices show the setting but cannot change
it); devices then use plain HTTP as before. Turning it back on needs no new install: the same CA is kept.

Home-screen icons and bookmarks made from the `https://` address stop working while HTTPS is off (or
unavailable): open the `http://` address instead (the pairing QR code shows it). A device paired over
HTTPS pairs once more over HTTP with the code.

## "PORT 4787 IS IN USE — CHOOSE ANOTHER"

Devices connect to port 4787 by default. When another app holds that port, or Windows reserves it
(Hyper-V, WSL2 and Docker often reserve port ranges), BCA still starts and works on the PC, but devices
cannot connect. Enter another port under **Settings › Second screen › PORT** on the PC (devices show the
setting but cannot change it), for example 4790, and **SET** it. Then open the new address on each device
(or scan the pairing QR code again): the old address has the old port in it.

## Removing the certificate later

In the device's settings, open the list of user-installed certificates or profiles (usually under
**Security**, **Certificates** or **Credentials**), pick **BCA Local CA (…)** and remove it.

The name on the device, **BCA Local CA (…)**, ends with a short code that is different on every PC, so
you can tell two PCs' certificates apart. On the PC the CA lives in BCA's data folder under `tls\`;
deleting that folder makes BCA create a new CA, which every device then has to install again.

## "NEW DEVICE CERTIFICATE — INSTALL IT AGAIN ON EACH DEVICE"

BCA shows this (amber, under **DEVICE SETUP**) when the saved CA could not be used, for example after
Windows was reinstalled or BCA's data was copied from another user account, so the key cannot be
decrypted any more. BCA moved the old files aside (`tls\ca.crt.bad`, `tls\ca.key.enc.bad`) and made a
new CA. Remove the old **BCA Local CA (…)** from each device, install the new one as above, then press
**GOT IT**. If the files only could not be read for a moment (another program had them open), BCA does
not replace anything: it shows **HTTPS UNAVAILABLE** and tries again the next time it starts.

**DEVICE CERTIFICATE EXPIRES SOON** appears in the CA's last 30 days (it lasts 10 years). After it has
ended, BCA makes a new one at its next start and shows the notice above.
