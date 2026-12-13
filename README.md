# Tailtalk

Voice and text chat between the computers on your Tailscale network.

## Install (everyone who wants to talk)
1. Install Tailscale and sign in. Friends must be in your tailnet, or you share your machine with them
   (Tailscale admin console -> Machines -> Share).
2. Download `Tailtalk-1.2.0-win-x64.exe` from the GitHub Actions build artifact or a GitHub Release.
3. Run the `.exe`. No batch file or Node.js install is needed for friends.

## Developer setup
Install Node.js 22, then run `npm ci`, `npm start` for development, or `npm run dist` to build a portable Windows `.exe` in `dist/`.
GitHub Actions audits dependencies, runs the server tests, and builds the `.exe` for pushes, pull requests, and manual runs. Push a version tag such as `v1.2.0` to also publish a GitHub Release.

## Use
- One person clicks **Host a server on this computer**. Allow it if Windows Firewall asks.
- Others click the server in the list, or type the host's Tailscale IP and press Join.
- Click a voice channel to talk.
- Ctrl+Shift+M mutes, Ctrl+Shift+D deafens, also while you are in a game. Change them under the gear button.
- Use **＋** beside the message box to send a photo or file (up to 100 MB). Files are stored on the host computer in a dedicated `Tailtalk Shared` subfolder inside the selected folder. Server members can download them from the chat; images up to 8 MB can be previewed inline.
- Join a voice channel and click **Share screen** to stream a selected screen or window to people in that channel. Screen audio is not included; stop sharing from the voice panel.
- Use **Delete** on your own messages to remove them for everyone.

## Customize
Click 🎨: presets, colours, gradient or photo background, blur, panel opacity, gaps, corners, font,
layout, custom CSS, and theme export/import. Ctrl+Shift+Backspace resets the look.

## Security
- Traffic between computers is encrypted by Tailscale (WireGuard); voice is also encrypted by WebRTC.
- Voice candidates are filtered to Tailscale addresses, both outgoing and incoming.
- The server rejects requests that do not come from the app (custom header, no browser requests).
- Keep everyone on a current build to avoid protocol differences.
- After the first `npm install`, keep `package-lock.json` and use `npm ci` to get the same versions again.
- Set a server password when hosting. Five wrong tries block that address for a minute.
- The member list shows each person's Tailscale account (needs the tailscale CLI on the host).
- The host can read all text chat, and history is stored unencrypted on the host.
- The app has no third-party runtime libraries. Electron and the build toolchain are pinned in package.json and checked with `npm audit` in CI. Dependabot checks for dependency and GitHub Actions updates weekly.

## Memory
Electron apps are not tiny. Photos are shrunk to 1920 px, and "Low memory mode" in settings turns off
the GPU process (blur may then use more CPU). Check real usage in Task Manager.

## Single .exe
`npm run dist` creates a portable .exe in `dist/`.

## How it works
- The host runs a small server on port 47800, bound to its Tailscale IP only.
- Text goes through the host. Voice goes directly between members (WebRTC), over Tailscale addresses only.
- Without a password, anyone who can reach port 47800 on the host through Tailscale can join.
- Chat history (last 200 messages per channel) is saved on the host.

## Limits
- When the host closes the app, the server is gone.
- Voice is a mesh, so it suits small groups (about 2-8 people).
- No push-to-talk. File attachments are limited to 100 MB each; shared storage is capped at 1 GB per host.
- If a hotkey does nothing in a game that runs as administrator, run Tailtalk as administrator too.
- A global hotkey is taken over from other programs while Tailtalk is open.

## If something fails
- Nobody can join: check `tailscale ping <host>` and the firewall on the host (TCP 47800).
- Joined, but voice shows 0/1 peers: allow Tailtalk/Electron through the firewall (UDP) on both computers.
