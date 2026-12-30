# Dictation

Speak an English message on your Mac or iPhone and review it before sending. Recognition runs on the Apple silicon Mac hosting Pi, even when your session works on another machine.

## Setup

1. On that Mac, install Xcode 26 or later (Swift 6.2+) and native arm64 Node.js 26.15.1+. Requires macOS 15 or newer.
2. From the Roam Tools repository root, run `node plugins/dictation/helper/setup.mjs` as the OS user running Pi. This builds the [Swift helper](helper/README.md), downloads and verifies about 622 MB of model files, and checks that Core ML can load them. Setup requires GitHub and Hugging Face access. Review the [model license](https://huggingface.co/FluidInference/nemotron-labs-unified-asr-0.6b-coreml/blob/bd13ddde81d3134719c520845346b3252daf3175/LICENSE.md).
3. [Install Roam Tools](../../README.md#install-locally) and enable **Dictation**. Sign in as a Pi owner. Use HTTPS on a phone, including in a Home Screen app. On the Mac, localhost also works.

**Upgrading from 0.1 or 0.2?** Run setup again on the Mac. It reuses the verified speech model, adds the 1 MB [Silero detector](https://huggingface.co/FluidInference/silero-vad-coreml) and rebuilds the helper. Without the update, dictation still works with manual Stop.

## Use

Tap the microphone beside Send (or in More), allow microphone access, and wait for **Recording**. Say, for example, “Run the tests and summarize any failures.” Live words appear in lighter text at the caret, replacing any selection in the preview only. Typing, attachments and Send pause during dictation. The timer, Stop and Cancel stay below the composer.

- Once you start speaking, a pause of about 2½ seconds ends dictation. A shorter pause lets you continue. The detector listens for speech, so another voice or a TV can keep it recording. It doesn't try to decide whether you've finished a sentence.
- Tap **Stop dictation** at any time to finish sooner. Either way, the final words go into your draft at the caret or replace the selection. Nothing is sent automatically. Recording still stops at five minutes, even if you never speak.
- Prefer longer pauses? Turn off **Your settings → Preferences → Dictation → Stop after a pause**. The change applies to your next recording across your devices. **Recording · manual stop** means the setting is off or the detector is unavailable.
- **Cancel** discards the preview and keeps the original draft. One Undo removes a finished dictation. Leaving the page, backgrounding the app, a microphone interruption or a lost connection cancels the recording. Audio is never replayed after reconnection.
- Only one recording can run on the Mac at a time. If setup fails, check the [helper instructions](helper/README.md). There is no remote transcription fallback.

## Access and privacy

Only signed-in owners can start a recording. Each stream is bound to the initiating sign-in and page. There are no agent tools, microphone permissions on the server, separate ports or transcription accounts.

The browser sends short mono PCM frames (16 kHz, about 32 kB/s) over Pi’s authenticated connection. The Mac passes them through a pipe to [FluidAudio](https://github.com/FluidInference/FluidAudio) running [Nemotron Labs Unified](https://huggingface.co/nvidia/nemotron-labs-unified-asr-0.6b) in English. To preserve punctuation, the helper can hold up to four seconds of audio in memory during a pause. It passes that audio to the recognizer if speech resumes. The plugin does not save audio or previews. Inserted text follows Roam’s usual local draft storage and, when sent, session history.

Disabling the plugin leaves the helper and models installed. To remove them, disable Dictation first and remove `~/Library/Application Support/roam-tools/dictation/` on the Mac.
