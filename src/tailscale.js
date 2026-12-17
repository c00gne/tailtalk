// Everything that knows about Tailscale lives here.
const { execFile } = require('node:child_process');
const dns = require('node:dns').promises;
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');

// Tailscale assigns IPv4 addresses from 100.64.0.0/10 and IPv6 from fd7a:115c:a1e0::/48.
function isTailscaleIP(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 100 && b >= 64 && b <= 127;
  }
  return net.isIPv6(ip) && ip.toLowerCase().startsWith('fd7a:115c:a1e0:');
}

function cliPath() {
  const known = [
    'C:\\Program Files\\Tailscale\\tailscale.exe',
    '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  ];
  return known.find((p) => fs.existsSync(p)) || 'tailscale';
}

function status() {
  return new Promise((resolve) => {
    execFile(cliPath(), ['status', '--json'], { timeout: 5000, maxBuffer: 10e6, windowsHide: true }, (err, out) => {
      if (err) return resolve(null);
      try { resolve(JSON.parse(out)); } catch { resolve(null); }
    });
  });
}

// Which Tailscale account owns this address.
function whois(ip) {
  return new Promise((resolve) => {
    if (!isTailscaleIP(ip)) return resolve(null);
    execFile(cliPath(), ['whois', '--json', ip], { timeout: 3000, windowsHide: true }, (err, out) => {
      try { resolve(err ? null : JSON.parse(out).UserProfile?.LoginName || null); } catch { resolve(null); }
    });
  });
}

async function selfIP() {
  const s = await status();
  if (s && s.BackendState !== 'Running') return null;
  const fromCli = s?.Self?.TailscaleIPs?.find((ip) => net.isIPv4(ip));
  if (fromCli && isTailscaleIP(fromCli)) return fromCli;
  // Fallback without the CLI. Prefer an interface that is named like Tailscale.
  const all = Object.entries(os.networkInterfaces())
    .flatMap(([name, list]) => list.map((i) => ({ name, ip: i.address })))
    .filter((i) => net.isIPv4(i.ip) && isTailscaleIP(i.ip));
  return (all.find((i) => /tailscale/i.test(i.name)))?.ip || null;
}

async function onlinePeers() {
  const s = await status();
  return Object.values(s?.Peer || {})
    .filter((p) => p.Online)
    .map((p) => ({ name: p.HostName, ip: p.TailscaleIPs?.find((ip) => net.isIPv4(ip)) }))
    .filter((p) => p.ip && isTailscaleIP(p.ip)).slice(0,128);
}

// Turn what the user typed (IP or MagicDNS name) into a Tailscale IP, or throw.
async function resolveHost(host) {
  const ip = net.isIP(host) ? host : (await dns.lookup(host, { family: 4 })).address;
  if (!isTailscaleIP(ip)) {
    throw new Error(`${host} is not a Tailscale address`);
  }
  return ip;
}

module.exports = { whois, isTailscaleIP, selfIP, onlinePeers, resolveHost };
