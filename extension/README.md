# Relay Autofill (Chrome / Edge extension)

Fills **one** approved application on the employer's site: the one you
picked in Relay with **Open and fill**, in the tab Relay opened for it.
You check the form and press the site's Submit button yourself. The
extension never submits, never solves CAPTCHAs and never fills anything
else.

## Install (unpacked)

1. Open `chrome://extensions` (or `edge://extensions`) and turn on
   **Developer mode**.
2. Choose **Load unpacked** and select the `extension/chrome` folder.
3. Pin **Relay Autofill** to the toolbar.

## Connect it to your account

1. In Relay, go to **Settings → Browser extension** and press
   **Create code** (one-time, valid 10 minutes).
2. Open the extension, enter the code and press **Connect**. The
   **Relay address** is already set to the live site,
   `https://relay-remote.vercel.app`. Change it only when you run Relay
   on your own computer (`http://localhost:3000`); any other address must
   start with `https://`.

## Apply

1. In Relay, open an approved application and press **Open and fill**.
2. The posting opens in a new tab with a small Relay panel. Press
   **Fill application**. If the posting has its own Apply button, press it
   first (the extension follows it to the form's tab), then fill.
3. Check every field. The panel lists what still needs you (custom
   dropdowns, demographic questions, consent boxes, anything Relay has no
   approved answer for).
4. Press the site's Submit button, then **I've submitted it** in the
   panel. Relay marks the application as submitted.

## How it is limited

- **Authentication**: a one-time pairing code gives the extension its own
  token. It works only on the extension endpoints (it can't read your
  matches or change anything else), and you can disconnect any browser in
  Settings. Codes and tokens are stored hashed on the server.
- **One application, one tab**: **Open and fill** arms that application on
  the server for 30 minutes. The extension reads the application data
  only for the armed application, and fills only the tab it opened for it.
  Typing another address in that tab, closing it, submitting or pressing
  Stop ends it.
- **The job link comes from Relay's server**, never from a web page.
- **Filling**: only empty fields; nothing is overwritten. It skips
  checkboxes, demographic (EEO) questions, hidden fields and custom
  dropdowns, and only fills a page that looks like an application form
  (resume upload, or name/email fields), so newsletter boxes and
  third-party widgets are left alone.
- **Permissions**: it needs access to all sites because employers use
  many different application systems, often inside an iframe from
  another domain. Scripts run only in the bound job tab after you press
  Fill, plus a small script on Relay's own pages that lets the app talk
  to the extension.

## Tests

```
cd extension
npm install
npm test
```
