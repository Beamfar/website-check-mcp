// What this computer gets when it opens a public web address: its own name lookup (hosts file, VPN, company DNS), its own route, the
// certificates it trusts. No private address is ever opened, and no page is read: the first line of the answer is enough.
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { networkInterfaces } from 'node:os';
import tls from 'node:tls';

export const VERSION = '1.0.0';
export const WAIT_S = 10;
const ALL_S = 25;
const TURN_S = 10;            // how long a name waits for its turn (see `turn`)
const CONNECT_MS = 2500;      // for each address of a site but the last: the 250 of Node.js call a far one down
const HOPS = 5;
const AGENT = `beamfar-website-check-mcp/${VERSION} (+https://github.com/Beamfar/website-check-mcp)`;
const HOME_NAMES = new Set(['localhost', 'local', 'localdomain', 'internal', 'intranet', 'lan', 'home', 'corp', 'private', 'arpa', 'test', 'invalid', 'onion']);

/** An address that is not opened; the message is for the person who asked. */
export class Unusable extends Error {}

const HOME = new net.BlockList();
for (const [range, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['168.63.129.16', 32], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) {
  HOME.addSubnet(range, bits, 'ipv4');
}

/** The eight groups of an IPv6 address, as numbers. */
function groups(address) {
  const [head, tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = Array(8 - left.length - right.length).fill('0');
  return [...left, ...zeros, ...right].map((group) => parseInt(group, 16));
}

/** Whether an IP address belongs to the public internet. Everything else (this computer, its network, tunnels, examples) is left alone. */
export function isPublic(address) {
  if (net.isIPv4(address)) return !HOME.check(address, 'ipv4');
  if (!net.isIPv6(address) || address.includes('%')) return false;
  const g = groups(address);
  const mapped = g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff;                         // ::ffff:192.0.2.1
  const translated = g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0);   // 64:ff9b::/96, an IPv4 site seen from an IPv6-only network
  if (mapped || translated) return isPublic([g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join('.'));
  if ((g[0] & 0xe000) !== 0x2000) return false;                                                  // only 2000::/3 is given out
  const special = g[0] === 0x2001 && (g[1] < 0x200 || g[1] === 0xdb8);                           // 2001::/23 for protocols and tunnels, 2001:db8::/32 for examples
  return !special && g[0] !== 0x2002 && g[0] !== 0x3fff;                                         // 6to4, and examples again
}

/** Whether an address lies in a network that this computer is part of: at home the router and the printer have public IPv6 addresses too. */
function isNear(address, nets) {
  const near = new net.BlockList();
  for (const { address: own, cidr, family, internal } of Object.values(nets).flat()) {
    if (cidr && !internal) near.addSubnet(own, Math.min(Number(cidr.split('/')[1]), family === 'IPv6' ? 64 : 32), family.toLowerCase());
  }
  return near.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4');
}

/** Whether an address leads back to this computer: that is how a hosts file or an ad blocker switches a name off. */
const isHere = (address) => /^(0|127)\./.test(address) || address === '::' || address === '::1';

/** The web address in what somebody typed, without what follows a question mark; with `base`, where that page leads (kept whole). Throws `Unusable`. */
export function readAddress(typed, base) {
  const text = String(typed ?? '').trim();
  if (!text || text.length > (base ? 2048 : 600)) throw new Unusable('Give the address of a public website, for example example.com.');
  let url;
  try {
    url = base ? new URL(text, base) : new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new Unusable('This does not read as a web address. Give one such as example.com or https://example.com/shop.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Unusable('Only web addresses (http and https) are checked.');
  if (url.username || url.password) throw new Unusable('An address with a name or a password in it is not opened. Leave them out.');
  if (url.port && url.port !== '80' && url.port !== '443') throw new Unusable('Only the usual web ports (80 and 443) are checked.');
  const host = url.hostname.replace(/\.+$/, '');
  const ip = net.isIP(host.replace(/^\[|\]$/g, ''));
  if (ip ? !isPublic(host.replace(/^\[|\]$/g, '')) : !host.includes('.') || HOME_NAMES.has(host.split('.').at(-1))) {
    throw Object.assign(new Unusable('This is a private or internal address. Only public websites are checked.'), { inside: true });
  }
  if (host !== url.hostname) url.hostname = host;
  if (!base) url.search = '';
  url.hash = '';
  return url;
}

let trusted;
/** The certificates that this computer trusts, beside those that Node.js brings: a browser on a company network accepts what its system does. */
function authorities() {
  if (trusted === undefined) {
    try {
      trusted = [...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])];
    } catch {
      trusted = null;   // before Node.js 22.15 there is no such function: its own list alone
    }
  }
  return trusted ? { ca: trusted } : {};
}

/** One request. `addresses`: where to connect, already looked up and checked, so that a second lookup cannot lead elsewhere. `most`: how many
 *  bytes of the answer to read; without it the connection ends with the first line. Never throws: an error is `{ error: CODE }`. */
export function ask(url, { addresses, method = 'GET', headers = {}, body, most = 0, wait = WAIT_S } = {}) {
  const secure = url.protocol === 'https:' ? authorities() : null;
  return new Promise((done) => {
    const began = performance.now();
    let timer;
    const end = (seen) => {
      clearTimeout(timer);
      done({ ms: Math.round(performance.now() - began), ...seen });
    };
    const request = (secure ? https : http).request(url, {
      method, agent: false, autoSelectFamilyAttemptTimeout: CONNECT_MS, headers: { 'user-agent': AGENT, accept: '*/*', ...headers }, ...secure,
      ...(addresses ? { lookup: (name, options, tell) => (options.all ? tell(null, addresses) : tell(null, addresses[0].address, addresses[0].family)) } : {}),
    }, (response) => {
      const seen = { status: response.statusCode, headers: response.headers };
      if (!most) {
        end(seen);
        response.destroy();
        return;
      }
      const parts = [];
      let size = 0;
      response.on('data', (part) => {
        size += part.length;
        parts.push(part);
        if (size > most) {
          end({ error: 'TOO_LONG' });
          request.destroy();
        }
      });
      response.on('end', () => end({ ...seen, text: Buffer.concat(parts).toString('utf8') }));
      response.on('error', () => end({ error: 'ECONNRESET' }));
    });
    request.on('error', (error) => end({ error: error.code || error.errors?.[0]?.code || 'UNKNOWN' }));
    timer = setTimeout(() => {
      end({ error: 'ETIMEDOUT' });
      request.destroy();
    }, wait * 1000);
    request.end(body);
  });
}

const REASONS = [
  ['name', /^EAI_AGAIN$/, () => 'the DNS of this computer gave no answer for the name'],
  ['name', /^(ENOTFOUND|ENODATA|EAI_|ESERVFAIL)/, () => 'the name leads to no server here'],
  ['timeout', /TIMEDOUT|TIMEOUT/, () => `no answer within ${WAIT_S} seconds`],
  ['refused', /^(ECONNREFUSED|EACCES|EPERM)$/, () => 'the connection was refused'],
  ['route', /^(EHOSTUNREACH|ENETUNREACH|EADDRNOTAVAIL|ENETDOWN)$/, () => 'there is no route to the server from here'],
  ['cut', /^(ECONNRESET|EPIPE|UND_|HPE_)/, () => 'the connection was cut before an answer came'],
  ['certificate', /CERT|SIGNATURE|ISSUER|SSL|TLS|EPROTO/, (code) => `the secure connection failed (${code})`],
];

/** What went wrong here, from the code of an error: `{ why, says }`. */
export function reason(code) {
  const found = REASONS.find(([, pattern]) => pattern.test(code));
  return found ? { why: found[0], says: found[2](code) } : { why: 'other', says: `the request failed (${code})` };
}

/** What `promise` gives, or after `wait` seconds the error of a DNS that does not answer: the lookup of the system can take much longer. */
function within(wait, promise) {
  let timer;
  const late = new Promise((_, fail) => { timer = setTimeout(() => fail(Object.assign(new Error('late'), { code: 'EAI_AGAIN' })), wait * 1000); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

let asking = 0;
const ended = () => { asking -= 1; };
/** Waits for the turn of a name, at most `patience` seconds, and gives the milliseconds that passed. The system looks up two names at a time, so
 *  without this a healthy site would pay for the slow names in front of it. */
async function turn(patience) {
  const began = performance.now();
  while (asking >= 2) {
    if (performance.now() - began > patience * 1000) throw new Unusable('This computer is still looking up other names. Ask again in a few seconds.');
    await new Promise((go) => { setTimeout(go, 20); });
  }
  asking += 1;
  return performance.now() - began;
}

/** What this computer gets at a public address: `{ state, says, why }`. `state`: `up`, `odd` (it answers, but perhaps not with the page), `down` or
 *  `private` (not opened, because here the name leads into its own network). `all`: seconds for everything. The tests replace the options. */
export async function look(address, { find = (name) => lookup(name, { all: true }), open = ask, nets = networkInterfaces, all = ALL_S, patience = TURN_S } = {}) {
  let until = performance.now() + all * 1000;
  const left = () => Math.max(0.1, Math.min(WAIT_S, (until - performance.now()) / 1000));
  let url = address;
  let ms = 0;
  for (let hop = 0; hop <= HOPS; hop += 1) {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    let addresses = [{ address: host, family: net.isIP(host) }];
    if (!net.isIP(host)) {
      until += await turn(patience);
      const asked = find(host);
      asked.then(ended, ended);   // the turn ends with the answer of the system, not when this look gives up
      try {
        addresses = await within(left(), asked);
      } catch (error) {
        return { state: 'down', ...reason(error.code || 'UNKNOWN') };
      }
    }
    if (!addresses.length) return { state: 'down', ...reason('ENODATA') };
    if (addresses.every((a) => isHere(a.address))) return { state: 'private', why: 'blocked', says: 'here the name is switched off: it leads back to this computer' };
    if (!addresses.every((a) => isPublic(a.address) && !isNear(a.address, nets()))) return { state: 'private', why: 'private', says: 'here the name leads into its own network, so it was not opened' };
    const seen = await open(url, { addresses, wait: left() });
    if (seen.error) return { state: 'down', ...reason(seen.error) };
    ms += seen.ms;
    const { status } = seen;
    const next = status >= 300 && status < 400 && seen.headers.location;
    if (!next) {
      if (status === 401) return { state: 'up', why: null, says: `the server answered and asks for a name and a password (status ${status}, ${ms} ms)` };
      if (status === 403 || status === 429) return { state: 'odd', why: 'status', says: `the server answered, but refused this program (status ${status}); a browser may get the page` };
      if (status >= 400) return { state: 'down', why: 'status', says: `the server answered with an error instead of the page (status ${status})` };
      return { state: 'up', why: null, says: `the site answered (status ${status}, ${ms} ms)` };
    }
    try {
      url = readAddress(next, url);
    } catch ({ inside }) {
      if (inside) return { state: 'down', why: 'portal', says: 'the answer leads into a private network, where nothing is opened' };
      return { state: 'odd', why: 'status', says: 'the site answered and leads to an address that is not opened here' };
    }
  }
  return { state: 'odd', why: 'loop', says: `the server answered, but leads on more than ${HOPS} times; a browser that keeps cookies may get the page` };
}
