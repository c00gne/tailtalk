// Voice may only use Tailscale routes. Applied to what we send AND what we receive,
// because another member (or the host relaying for them) controls the incoming data.
(() => {
  const V4 = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
  const V6 = /^fd7a:115c:a1e0:[0-9a-f:]{1,24}$/i;
  // Strict allow-list of the whole line: no host names, no odd spellings, host candidates only.
  const LINE = /^candidate:[A-Za-z0-9+/]{1,32} \d{1,3} (?:udp|tcp) \d{1,10} ([0-9A-Fa-f.:]+) \d{1,5} typ host(?: [A-Za-z0-9+/ -]*)?$/i;

  function allowedCandidate(line) {
    const match = typeof line === 'string' && LINE.exec(line);
    return !!match && (V4.test(match[1]) || V6.test(match[1]));
  }

  // Drop every candidate line inside an SDP that is not allowed.
  function cleanSdp(sdp) {
    return String(sdp).split(/\r\n|\r|\n/)
      .filter((line) => {
        if (!/^\s*a\s*=\s*(remote-)?candidates?\b/i.test(line)) return true;
        return line.startsWith('a=candidate:') && allowedCandidate(line.slice(2));
      })
      .join('\r\n');
  }

  const api = { allowedCandidate, cleanSdp };
  if (typeof module !== 'undefined') module.exports = api;
  else window.ice = api;
})();
