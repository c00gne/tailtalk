# Follow-up choices

Estimates are for one developer, in working days and incremental active memory. These are engineering estimates, not measured allocations. Prioritize input control, sharing convenience and readable chat before implementing background services.

|Proposal|Days|Additional MiB|Recommendation|
|---|---:|---:|---|
|Push to talk, voice threshold, mic test and gain to 200%|3–5|1–4|First. Mic test and gate already present, global key-up and gain need device testing.|
|Screen audio, selectable FPS and resolution, pop-out and fullscreen|4–8|20–100|Next. Native video controls already support fullscreen. Require separate audio consent.|
|Replies, reactions, editing, pins, mentions, unread state, search and safe Markdown with code blocks|8–15|3–15|Start with replies and search. Store bounded metadata and render tokens as text.|
|Paste screenshot to chat|1–2|5–35 transient|First. Confirm before upload and resize only the preview.|
|Host-created channels and private messages|8–14|2–10|Defer pending membership and encryption design.|
|Tray, autostart, notifications, do not disturb|3–6|1–6|Opt in only. Autostart depends on stable executable location.|
|In-game speaker overlay|5–9|25–70|Defer for memory and focus testing.|
|Explicit shared clipboard snippets, soundboard and polls|4–8|2–20|Start with polls. Never read clipboard in the background.|
|Signed automatic updates|5–10|4–15 transient|Needs a publisher key, rollback controls and a verified release channel.|

## Ten ideas for a private tailnet

1. **Connection check** to distinguish unavailable host, access policy and direct transfer failure. Build first because a broken path currently looks like a generic timeout.
2. **Private screen mode** that conceals addresses and login names during streams. Build second to reduce accidental disclosure.
3. **Bandwidth ceiling per offer** to leave headroom for voice and games. Build third because sharing can saturate a home uplink.
4. Saved trusted servers keyed by verified identity.
5. Temporary guest channels that expire after a session.
6. Scheduled sharing windows tied to the sender's local clock.
7. Local bookmarks for frequently reused files.
8. Voice latency and packet loss indicators.
9. Pairwise transfer receipts that omit file names.
10. A local storage browser for expired hosted attachments.
