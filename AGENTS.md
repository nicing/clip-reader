# Clip Reader

This is the canonical standalone macOS repository. Preserve the Reader experience and existing user data.

- Modify `src/`, the adaptation scripts or the vendored Reader source as needed. Do not edit `generated/`.
- Run `npm test` and the affected Electron UI checks. UI tests use temporary profiles; do not run test mutations against the real article library.
- Keep the app ID `com.nicing.clip-reader` and the user data name `Clip Reader` stable across updates.
- Follow the release instructions in README. DMG, update ZIP and `latest-mac.yml` must be published together after notarization.
- Never commit credentials, certificates, private keys, browser data or real articles. Font binaries stay local; retain their original licenses.
