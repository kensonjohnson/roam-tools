# Dictation recognizer

The helper runs English-only Nemotron Labs Unified 0.6B on the Mac with FluidAudio and Core ML. It does not open the microphone, write recordings or need the network after setup.

## Setup

On an Apple silicon Mac with macOS 15 or newer, install and select Xcode 26 or later (Swift 6.2+). Use native arm64 Node.js at the repository's required version (26.15.1+). Setup needs GitHub for the Swift dependency and Hugging Face for the 621 MB speech model and 1 MB speech detector; leave a few GB of free space for the build.

From the repository root, run:

```sh
node plugins/dictation/helper/setup.mjs
```

Nothing is installed automatically. This command builds and tests the helper, then installs `recognizer`, `model/` and `vad.mlmodelc/` under `~/Library/Application Support/roam-tools/dictation/`. It downloads only the pinned [Silero VAD v6.2.1](https://huggingface.co/FluidInference/silero-vad-coreml/tree/b419383c55c110e2c9271fa6ee0ea83d03c70d96) (MIT) and [Nemotron Core ML files](https://huggingface.co/FluidInference/nemotron-labs-unified-asr-0.6b-coreml/tree/bd13ddde81d3134719c520845346b3252daf3175) ([license](https://huggingface.co/FluidInference/nemotron-labs-unified-asr-0.6b-coreml/blob/bd13ddde81d3134719c520845346b3252daf3175/LICENSE.md)) that the helper needs and checks each file against a checked-in SHA-256 and size. Setup reuses each verified model, including the existing `model/` on upgrades. If verification fails, move the affected directory aside and rerun setup. To reuse another verified Nemotron download, pass `--model-cache DIRECTORY` on a fresh install. The cache must contain `vocab.json` and the required `.mlmodelc` directories from the pinned revision's `coreml/`.

To try the helper without recording audio:

```sh
dir="$HOME/Library/Application Support/roam-tools/dictation"
printf '\000\000\000\000' | "$dir/recognizer" "$dir/model"
```

## Protocol

Pass exactly one argument, the model directory. After loading the model and resetting its decoder, the helper writes `{"ready":true}` as one JSON line. For each frame, send a 4-byte unsigned little-endian byte length, then that many bytes of signed little-endian 16-bit PCM, mono, at 16 kHz. A nonzero length must be even and at most 5,120 bytes. Each frame produces one `{"text":"..."}` line with the entire partial transcript. A zero length finalizes, writes the final `text` line, and exits. EOF at a frame boundary abandons the recording without finalizing. Invalid arguments or framing exit with status 2; inference and I/O failures exit with status 1.

When automatic stopping is enabled, the server sets `ROAM_DICTATION_VAD` to the absolute path of `vad.mlmodelc/` (no trailing slash). The helper adds a boolean `vad` to readiness and partial replies, and a boolean `endpoint` to partial replies. Missing or failed detection leaves manual Stop available. Silero processes consecutive 4,096-sample blocks. A two-second silence setting gives roughly 2½ seconds from the last word to detection, including block timing. The endpoint stays set until speech resumes. The browser stops capture, drains remaining audio and finalizes normally. No network timer decides when speech ends.

Focused smoke tests (with an already built helper and verified models):

```sh
RECOGNIZER="$dir/recognizer" RECOGNIZER_MODEL="$dir/model" RECOGNIZER_VAD="$dir/vad.mlmodelc" \
  node --test plugins/dictation/helper/smoke.test.mjs
```

Two optional speech tests also need `RECOGNIZER_CLIPS`, a directory of local benchmark fixtures (mono 16 kHz Float32 LE). They use `tools.pcm` with “npm” followed by “Slack” and `real01.pcm` ending in “help them out”. Neither recording is distributed with the plugin.
