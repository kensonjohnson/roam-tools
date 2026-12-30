# Device Sign-In

Sign in to Pi Roam inside an installed Home Screen web app. Safari and the installed app can have separate sign-ins. Opening a link or scanning a code with the phone’s Camera app may sign in the browser instead.

## Setup

Enable **Device Sign-In** (`kenson.devicesignin`, off by default) in Plugins on the Pi serving the app. Use an HTTPS address reachable from your phone. Reload or fully close and reopen the Home Screen app. The controls appear only when signed out in a top-level standalone web app. Ordinary browser tabs and signed-in pages keep their usual behavior. No settings Thing is required.

## Sign in

1. On your Mac or in a signed-in browser, open **Your settings → Sign-ins and security → Sign in another device**. Use the same HTTPS address as the installed app, including any non-default port.
2. Launch the installed app. Choose **Scan QR code**, allow camera access and center the QR code shown on your Mac. Or choose **Paste sign-in link** and manually paste the full link you copied without opening it.
3. Tap **Sign in**. Only use a code or link you generated yourself. It signs the app in as whoever made it. Never share it, including in a screenshot.

Links expire after ten minutes, work once, and are replaced by a newer link. If Roam reports a used link, reopen the app at its home page and make a fresh one. If camera access is unavailable or denied, paste instead. To check persistence, force-close the installed app and reopen it.

## Privacy and scope

The plugin contributes a self-contained script through Roam’s signed-out `PageHeadScripts` hook. The camera is requested only on tap, with no audio. Frames are decoded locally. The scanner releases the camera on detection, cancellation, timeout (60 seconds), interruption or leaving the app. It never reads the clipboard automatically.

Both paths require the current origin’s exact HTTPS device-link format. Owner links, invites, other origins and arbitrary URLs are rejected. Only after confirmation does the app navigate to Roam’s fixed device-link page. Roam redeems the one-time fragment and stores its own session. The plugin has no authentication endpoint, storage, credential logging, CDN or external service.

Disable the plugin and reload to restore the original signed-out page. This does not revoke an existing sign-in. Compatibility depends on the signed-out heading and device-link format in Pi Roam 1.12.0.

## Development

After editing `plugins/device-sign-in/src/`, run `npm run build:device-sign-in` from the repository root and commit the updated `plugins/device-sign-in/signed-out.generated.ts`. Roam needs a classic script before its normal web plugin host starts. The checked-in bundle lets the plugin load without a build on the target Pi. `npm run check` verifies it matches the sources.

Thanks to [Pi Roam Device Link](https://github.com/rolandkakonyi/pi-roam-device-link) and [Pi Device Sign In](https://github.com/bscott/pi-device-sign-in) for demonstrating the signed-out hook and Home Screen workflow.

## Bundled QR decoder

[qr](https://github.com/paulmillr/qr) 0.7.3, used under its MIT license:

The MIT License (MIT)

Copyright (c) 2023 Paul Miller (https://paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
