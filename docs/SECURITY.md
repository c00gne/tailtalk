# Trust boundaries

Tailtalk is for small private tailnets. Access to the repository gives no access to the user's tailnet. Use tailnet policy to limit TCP 47800 (chat and relay), TCP 47801 (active offers) and WebRTC UDP to invited devices.

|Actor|Controls and remaining trust|
|---|---|
|Hostile member|Bound requests, account permissions, identity from Tailscale, room-scoped signalling and quotas. A recipient can retain downloaded bytes.|
|Hostile host|Validate events, cap buffers, filter ICE, display untrusted text as text. Host sees chat, attachments uploaded to it, metadata and any plaintext relayed through it. Host controls membership and can misrepresent members. Use trusted hosts.|
|Other device|Bind to a running Tailscale interface, check peer identity and ACLs. Set a distinct password and an allow-list for sensitive rooms.|
|Web page|Require native client headers, exact Host, no Origin or Fetch Metadata, no CORS, strict CSP, sandbox and isolated context. Headers alone do not authenticate native software.|
|File or theme|Use opaque IDs, native destination selection, bounded previews and constrained styles. Treat downloads as untrusted even after integrity verification.|
|Stolen session|Keep tokens out of the renderer, bind them to source IP and invalidate with the event stream. Local compromise on the same machine is outside this boundary.|

History encryption protects the chat database under the current OS account. It does not cover downloaded files, uploaded files, screenshots, system backups or a compromised account. The host can always read live chat.

Electron hardening follows [fuse guidance](https://www.electronjs.org/docs/latest/tutorial/fuses) and [safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage). Network direction can be restricted by [Tailscale sharing](https://tailscale.com/kb/1084/sharing).
