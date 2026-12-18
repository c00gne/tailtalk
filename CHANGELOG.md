# Changelog

## 2.0.0 · development branch

- Added on-demand file and folder offers, native destination selection, streaming relay, checked block transfers, pause, resume, cancellation, revocation and optional encrypted offer restoration.
- Retained 1.2 host uploads and inline image previews. Added free-space checks and Windows zone marking.
- Added account-based host controls, session address binding, bounded protocol parsing, optional encrypted history and hardened packaged Electron settings.
- Added paged history, a windowed chat list, reconnect backoff, in-session send retries, diagnostics export and a microphone test.
- Added SVG controls, a Windows title bar, a redesigned chat, four language choices, named appearance profiles, undo and redo, 13 presets, glass quality options, local sound and avatar customization, and chat palette preview.
- Added Windows portable launch checks and Playwright Core development tests.

### Compatibility

Version 2 requires version 2 peers. Local 1.2 history and preferences are read in place. Custom CSS is limited to message typography. History encryption requires the same OS account and should be disabled before downgrading.

### Validation limits

The Windows measurements and automated multi-instance checks are local. Cross-device, cross-tailnet and long-duration transfer acceptance is tracked in [the manual checklist](docs/CHECKLIST.md). Translations cover the main interface. Some secondary controls, generated status text and error messages still use English. Avatar and status customization are local. The system font selector provides common Windows fonts. The slideshow file selection is session-only. An exhaustive contrast and screen-reader audit remains open.
