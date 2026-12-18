# Two-machine acceptance checklist

Record Windows version, GPU, Tailtalk build, connection type, latency and test result on both machines. Use disposable files. Do not send passwords, raw logs or real addresses with reports.

- [ ] Start the unsigned portable build on two machines without Node.js. Check first launch and the already configured 1.2 profile separately. Verify nickname, gate, hotkeys, wallpaper, theme, old history and hosted files.
- [ ] Sign into different Tailscale accounts. Create a password-protected host. Test discovery, joining by IP and MagicDNS, incorrect password and lockout, and an incompatible client.
- [ ] Restrict a text and a voice channel. Check denial, kick, ban, allow-list, reconnect and deleting earlier messages as the same verified account.
- [ ] Send a photo in host mode. Preview and save it. Quit the sender. Download again, check the hash and delete as the author. Check disk quota and file cleanup.
- [ ] Send a file from PC A. Check that the host has no copy. On B verify Direct, progress, speed, pause, resume, cancellation, hash and Zone.Identifier. Repeat for a folder. Add a private file to the folder after offering it and confirm it is absent.
- [ ] Stop an active transfer from A, revoke the offer and test expiration. Repeat with a disallowed account, approval prompt and count limit. Check offline and restored cards and verify no automatic restoration by default.
- [ ] Block TCP 47801 with tailnet policy while keeping 47800 available. Verify Via host transfers in both directions. Check the relay never creates a disk copy. Test a host restart and confirm consent for a restricted share.
- [ ] Transfer an actual 50 GiB file, interrupt it at multiple offsets and compare SHA-256. Measure private working sets on both ends and the host. Repeat with a low-space target and a changed source.
- [ ] Talk from both machines. Check devices, gate, global mute and deafen, clipping, and joining/leaving mid-call. Share only a test window. Stop sharing, switch rooms, minimize and reconnect. Verify audio continues as intended and screen capture stops.
- [ ] Check keyboard-only navigation, screen reader labels, translations, zoom, built-in theme contrast and reduced motion. Import a legacy theme, undo, reset, change profiles and verify readability on a bright wallpaper.
- [ ] Enable encrypted history and restart as the same Windows account. Check persistence and verify exported diagnostics contain no names, messages, credentials, file paths or addresses.
- [ ] Check CPU and private working set on a second PC, both idle and speaking with two and four remote peers. Compare with the local measurements in AUDIT.md.
