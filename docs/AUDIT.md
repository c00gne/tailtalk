# Tailtalk 1.2.0 audit · 440f93e · 17 December 2026

Scope includes all source files, tests and packaging. Reproduction steps below describe local fixtures and review cases. Severity reflects availability, privacy and likelihood in a small tailnet. No Critical issue was established in this review.

|Risk|Location at baseline|Reproduce locally|Impact|Remediation|
|---|---|---|---|---|
|High|src/client.js:40,77|Use a fixture returning malformed SSE or an endless upload response|Main process exception or memory growth|Bound frames, response and queue, validate every event before delivery, disconnect on bad input|
|High|src/server.js:164,207,258|Compare authorization for a session from two fixture addresses|A copied active token can authorize another device|Keep secrets in main and bind sessions to the connection IP, expire on disconnect|
|High|src/tailscale.js:53,67|Simulate a non-Tailscale interface in shared address space or the local override|Wrong network could receive chat traffic|Require actual running interface and remove override|
|High|src/ui/theme.js:70,142|Import CSS hiding a control or drawing an overlay|False security UI and hidden actions|Allow a small grammar for message typography only, isolate trusted controls|
|High|src/ui/app.js:156,317|Switch rooms during capture or leave before capture resolves|Unintended screen recipients|Invalidate pending capture and stop tracks on room change|
|High|src/server.js:156,213|Review malformed URL handling and replace a managed file with a link in a fixture|Unhandled exception or unintended file disclosure|Guard parser, require a known attachment and reject links|
|Medium|src/server.js:18,130,135|Reconnect repeatedly and toggle voice state|Growing maps and repeated full rosters|Prune, cap keys, rate limit by address, skip redundant updates|
|Medium|src/server.js:37,82|Load history containing a malformed file object|Broken cards, invalid quota accounting|Validate metadata and rebuild canonical messages|
|Medium|src/ui/app.js:13|Store invalid JSON or wrong field types and reopen|Startup fails|Parse defensively and merge typed values|
|Medium|src/ui/app.js:96,101,532,539|Feed 5,000 messages, scroll up, delete one with another preview open|DOM growth, forced layouts, lost position and previews|Bound data and virtualize rows, preserve anchors and patch deletions|
|Medium|src/main.js:113,src/server.js:91|Move a busy shared folder or save long history|UI stalls and partial migration|Async storage, serialize writes, guard moves|
|Medium|src/ui/app.js:61,src/client.js:57|Cut the connection during send|Fixed retry storm and silent loss|Bound retries, acknowledge and deduplicate, indicate failure|
|Medium|src/server.js:145|Reconnect with the same verified account|Cannot remove own messages|Check verified identity and keep legacy session fallback|
|Medium|package-lock.json (app-builder-lib/semver)|Run npm audit on baseline|Five moderate reports in build tooling from GHSA-rfgr-cjwv-66j6|Pin patched semver and repeat audit|
|Low|src/ui/app.js:357,383|Profile idle and toggle mute repeatedly|Unneeded timer, allocation and audio setup|Run meter only in active visible calls, reuse context|
|Low|src/ui/index.html:60,src/ui/style.css:108|Tab to attachment, composer and import controls|Unclear labels, unreachable file input|Accessible names, focus styling and keyboard activation|

## Implementation order

1. Protocol and trust boundaries, storage, Electron hardening and moderation.
2. Direct offers, authenticated retrieval, fallback relay and transfer controls.
3. Windowed history, connection recovery, audio lifecycle and diagnostics.
4. Interface, accessible controls, theme profiles and localization.
5. Tests, packaging, migration notes, measurements and release readiness.

## Measurements

Clean npm ci, Node 24.14.1, Electron 45.7.0. All eight original tests passed (21.36 s). Local portable size 110,491,316 bytes. Run `node test/desktop-run.cjs bench` with playwright-core 1.66.0 and Electron installed. BENCH_LOW=1 selects low memory mode. The test uses fresh profiles and synthetic microphones. Readiness includes automation overhead. RAM sums private working sets of the first instance's Electron PIDs, CPU uses Electron's sample across its processes. The render case measures synchronous list construction and layout, excluding paint. Routed peer measurements require usable Tailscale ICE candidates. Voice samples follow the 5,000-row workload, so retained DOM and heap affect these figures. Single samples on one Windows machine do not establish population budgets.

|Metric|1.2.0|2.0|
|---|---:|---:|
|Ready, ms|978|pending|
|Idle private MiB|90.59|pending|
|Idle CPU %|0.024|pending|
|5000 messages, ms|5462.9|pending|
|2 remote peers MiB / CPU %|538.41 / 1.17|pending|
|4 remote peers MiB / CPU %|542.59 / 0.93|pending|
|Portable bytes|110491316|pending|
