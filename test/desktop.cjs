const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
// Test process only. No local mode or route override in the packaged app.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tailtalk-test-'));
app.setPath('userData', root);
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
if (process.env.BENCH_LOW) fs.writeFileSync(path.join(root, 'low-memory'), '');
const ts = require('../src/tailscale');
Object.assign(ts, {selfIP: async () => '127.0.0.1', onlinePeers: async () => [],
  resolveHost: async () => '127.0.0.1', whois: async () => 'test@example.org'});
require('../src/main');
