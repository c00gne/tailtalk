# Tailtalk 2.0

A portable Windows chat app for small groups on Tailscale. Text and optional uploads live on the host. Voice, screen video and direct file transfers travel between devices.

![Tailtalk chat with two test users](docs/Tailtalk.png)

## Start a session

1. Install Tailscale, sign in and allow your friends to reach your machine. Tailtalk needs a running Tailscale client. It bundles Electron and requires no separate Node.js installation for users.
2. Run `Tailtalk-2.0.0-win-x64.exe` from the 2.0 Windows build. Use the same major version on all computers. The executable is unsigned.
3. Choose a language, a name and a microphone. The host sets a password and clicks **Host a server on this computer**. Guests select the discovered server or enter its Tailscale address or MagicDNS name.
4. Join a voice channel. Ctrl+Shift+M mutes and Ctrl+Shift+D deafens. Change these shortcuts in settings. **Share screen** sends the selected screen or window without desktop audio. Changing rooms or leaving stops capture.

## Files

Use **+** or drag items onto chat. **Send from my PC** creates a temporary offer. The card includes metadata and may include a small image preview. No file contents are uploaded in advance. The sender must stay online. Choose allowed Tailscale logins, expiry, an optional confirmation and a count limit. Zero means unlimited. Use **My shares** to stop a transfer or revoke an offer. Downloads require a verified Tailscale login.

The direct listener uses TCP 47801 only during active offers. If the sender cannot accept a connection the transfer can run via the host. The host forwards bytes without writing a file and can read them. For restricted shares this requires separate sender consent. Only use hosts you trust. Direct and relay transfers use short-lived grants. SHA-256 checks each 256 KiB block for corruption. This does not authenticate content against a malicious relay.

Downloads use a temporary file or directory. Resume a paused transfer from **My shares** after reconnecting within the same app session. Restarting the app ends partial transfers. Restoring an offer after restart is opt-in and requires confirmation. Offers with download limits are session-only. Folder manifests contain up to 2,048 files, 24 path segments and 256 KiB of metadata. Empty directories are omitted. Links, junctions and special names are refused. The destination must support Windows zone information.

**Upload to host** keeps a copy in the host's Tailtalk Shared folder, available while the sender is offline. Limit 100 MiB per file, 1 GiB per host and 8 MiB for an inline photo preview. Everyone in the server can download hosted attachments. Deleting a message also removes its hosted attachment. Verified account ownership survives reconnects. Old messages without a login remain bound to their original session.

## Privacy and customization

The host listens on its Tailscale IP on TCP 47800. WebRTC uses UDP with Tailscale ICE filtering. Tailnet access policy and Windows Firewall must allow the traffic. Hosts can restrict membership, ban logins, kick users and restrict posting or voice membership by channel. Text channels are readable by all members. Without a password or allow-list anyone with network access can join. Five failed password attempts block the address for one minute.

Host controls can encrypt local chat history using OS protection. Hosted files remain unencrypted on disk. The server retains the last 200 messages per channel and sends pages of 50. The host sees chat, including live traffic. [Threat model](docs/SECURITY.md)

Open the palette icon for themes, layout, glass, backgrounds, appearance profiles, local avatar and sound controls. Ctrl+Shift+Backspace resets the appearance. Drag the server name to switch sides and drag the inside panel edge to resize. Sharing colours in chat excludes personal images, sounds and CSS. Exported JSON includes local customization, so review it before sharing.

## Upgrading from 1.2

Close the old app and keep a backup of its user data and attachment folder. Use the existing Windows account. The same application name, settings storage, wallpaper and history paths are used. Invalid JSON history is copied aside. Legacy custom CSS is kept but only safe message typography is applied. Turn off history encryption before returning to an older version. Never open encrypted history with 1.2.

## Development

Use Node.js 24 and run `npm ci`, `npm run prepare:electron`, then `npm start`. Playwright Core is a development dependency that drives the existing Electron binary without an extra browser install. No new runtime package is needed.

|Command|Purpose|
|---|---|
|`npm run lint`|Check syntax, HTML identifiers and renderer conventions|
|`npm test`|Run protocol, history, file, server and fault tests|
|`npm run desktop`|Run two isolated Electron instances with simulated identity and microphone|
|`node test/desktop-run.cjs screen`|Exercise window video where a Tailscale ICE route is available|
|`npm run bench`|Measure startup, chat and calls. Append `-- low` for low memory mode|
|`node test/desktop-run.cjs scroll`|Scroll 10,000 synthetic rows|
|`node test/desktop-run.cjs leaks`|Cycle microphone capture 100 times|
|`node test/measure-transfer.cjs`|Measure file processing memory in one Node process|
|`npm run dist`|Build the Windows portable executable in dist|
|`node test/portable.cjs`|Check the portable window opens, responds and exits|

GitHub Actions runs checks, builds the executable and uploads it. A version tag starting with v also publishes a release. See [audit](docs/AUDIT.md), [manual checks](docs/CHECKLIST.md), [changelog](CHANGELOG.md) and [future options](docs/ROADMAP.md).
