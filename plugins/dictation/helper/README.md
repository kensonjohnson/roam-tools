# Dictation recognizer

The helper runs English-only Nemotron Labs Unified 0.6B on the Mac with FluidAudio and Core ML. It does not open the microphone, write recordings or need the network after setup.

## Setup

On an Apple silicon Mac with macOS 15 or newer, install and select Xcode 26 or later (Swift 6.2+). Use native arm64 Node.js at the repository's required version (26.15.1+). Setup needs GitHub for the Swift dependency and Hugging Face for the 621 MB model; leave a few GB of free space for the build.

From the repository root, run:

```sh
node plugins/dictation/helper/setup.mjs
```

Nothing is installed automatically. This command builds and tests the helper, then installs `recognizer` and `model/` under `~/Library/Application Support/roam-tools/dictation/`. It downloads only the pinned [Core ML files](https://huggingface.co/FluidInference/nemotron-labs-unified-asr-0.6b-coreml/tree/bd13ddde81d3134719c520845346b3252daf3175) ([license](https://huggingface.co/FluidInference/nemotron-labs-unified-asr-0.6b-coreml/blob/bd13ddde81d3134719c520845346b3252daf3175/LICENSE.md)) that the helper needs and checks each file against a checked-in SHA-256 and size. Setup reuses an existing verified `model/`. If verification fails, move that directory aside and rerun setup. To reuse another verified download, pass `--model-cache DIRECTORY` on a fresh install. The cache must contain `vocab.json` and the required `.mlmodelc` directories from the pinned revision's `coreml/`.

To try the helper without recording audio:

```sh
dir="$HOME/Library/Application Support/roam-tools/dictation"
printf '\000\000\000\000' | "$dir/recognizer" "$dir/model"
```

## Protocol

Pass exactly one argument, the model directory. After loading the model and resetting its decoder, the helper writes `{"ready":true}` as one JSON line. For each frame, send a 4-byte unsigned little-endian byte length, then that many bytes of signed little-endian 16-bit PCM, mono, at 16 kHz. A nonzero length must be even and at most 5,120 bytes. Each frame produces one `{"text":"..."}` line with the entire partial transcript. A zero length finalizes, writes the final `text` line, and exits. EOF at a frame boundary abandons the recording without finalizing. Invalid arguments or framing exit with status 2; inference and I/O failures exit with status 1.

Focused smoke tests (with an already built helper and verified model):

```sh
RECOGNIZER="$dir/recognizer" RECOGNIZER_MODEL="$dir/model" \
  node --test plugins/dictation/helper/smoke.test.mjs
```
