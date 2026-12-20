# Third-party components

- Reader UI, icons, HLS and service functions are packaged from the vendored `vendor/clip/Eagle-extension/` source. Existing component notices are retained.
- `generated/lib/edge-tts.cjs` originates from `edge-tts-universal@1.4.0`, https://github.com/travisvn/edge-tts-universal, AGPL-3.0. The packaged copy adapts the Edge protocol version, token generation, handshake errors and cancellation. The original plugin bundle is not modified. Its source and the reproducible adaptation script are included in this repository.
- `src/edge-gec.cjs` is a JavaScript adaptation of `src/edge_tts/drm.py` from https://github.com/rany2/edge-tts, copyright (c) 2025- rany <rany@riseup.net>, LGPL-3.0. This module can be replaced independently; it is not bundled into a binary. Reference vectors are included in `test/edge-gec.test.cjs`.
- Electron includes its own license and Chromium notices in the app bundle.
- X browser-cookie readers in `generated/x-cookies/` are copied from the Clip plugin's embedded FieldTheory runtime (MIT). They run locally in a worker; browser credentials are not sent to the renderer or written to sync state. See `licenses/FieldTheory-MIT.txt`.
- Reader includes local regular and bold files for MiSans, HarmonyOS Sans SC, vivo Sans, Alibaba PuHuiTi, Alibaba Health Font 2.0 CN and OPPO Sans, supplied from the user's font collection. The raw font files are excluded from the public Git source. The released application embeds them as unmodified application resources. Font metadata is retained without modifying or subsetting the files. Accompanying license notices and the Alibaba Health usage guide are in `licenses/fonts/`.
- `generated/Readability.js` is copied unchanged from `vendor/clip/browser-extension/Readability.js`, Mozilla Readability, copyright (c) 2010 Arc90 Inc, Apache-2.0. Its copyright header is retained; the license is in `licenses/Readability-Apache-2.0.txt`.

Full upstream license texts are in `licenses/` and are distributed with the app.
