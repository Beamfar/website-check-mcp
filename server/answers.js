// What the tools say. One of them looks from two places at once, this computer and Beamfar's server, and names the one that has the trouble;
// the others are answered by that server alone, in its own words.
import { readFileSync } from 'node:fs';
import { ask, look, readAddress, Unusable } from './look.js';

export const API = 'https://api.beamfar.com';
export const HERE = 'is_it_down_for_everyone';
export const TOOLS = JSON.parse(readFileSync(new URL('./tools.json', import.meta.url), 'utf8'));
const OUTSIDE_WAIT_S = 35;
const MOST_BYTES = 262_144;
const PER_MINUTE = 10;       // openings of one site from here
const ALL_PER_MINUTE = 60;   // and of all sites together, because one site can have any number of names
const ENOUGH = `Enough was opened from this computer in the last minute (at most ${PER_MINUTE} times one site, ${ALL_PER_MINUTE} times in all). Wait a minute before the next look.`;

const TRY = {
  name: 'Outside, the name is known. Try another DNS server, empty the DNS cache of this computer, or turn off a VPN or an ad blocker.',
  blocked: 'A hosts file or an ad blocker does that. Look for the name in the hosts file and in the lists of the ad blocker.',
  private: 'If the site is not your own network\'s, a VPN, a router or the DNS of a company sends the name there. Turn the VPN off, or ask who runs the network.',
  portal: 'A network that wants a sign-in first does that, in a hotel or on a train for example. Open a page in a browser and sign in to the network.',
  refused: 'A firewall on this network refuses it, or the site refuses this network.',
  timeout: 'Try another network, such as a phone without Wi-Fi. If the site opens there, the route from this network or a block of its address is the reason.',
  route: 'This network has no way to the server. If the site has an IPv6 address, look whether IPv6 works here.',
  cut: 'A firewall, a filter of the internet provider or the site itself cuts the connection from this network.',
  certificate: 'A company network or an antivirus that opens encrypted traffic does that, a network that wants a sign-in first, and a wrong clock on this computer.',
  status: 'The site gives this network, or programs on it, an error where others get a page. It can also be a server that fails from time to time: ask again.',
};

/** One line of what a server wrote, without control characters, short enough for an answer. */
const line = (text) => String(text ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim().slice(0, 300);
const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1).replace(/\.$/, '');

/** What Beamfar's server gets at the address: `{ state, why, says, place }`. `state`: `up`, `odd`, `down`, `unread` or `silent` (this computer could not
 *  reach that server). `why`, of a site that is down: `name`, `certificate`, `page` (it opens and shows an error) or null. */
export async function outside(url, open = ask) {
  const seen = await open(new URL(`${API}/check/v1/is_website_down?url=${encodeURIComponent(url.href)}`), { most: MOST_BYTES, wait: OUTSIDE_WAIT_S });
  if (seen.error) return { state: 'silent', says: `this computer could not reach the server that looks from outside (${line(seen.error)})` };
  let got;
  try {
    got = JSON.parse(seen.text) ?? {};
  } catch {
    return { state: 'unread', says: `the look from outside gave no answer (status ${seen.status})` };
  }
  if (seen.status !== 200) return { state: 'unread', says: line(got?.error?.message) || `the look from outside was refused (status ${seen.status})` };
  const { reachable, dns, tls } = got.parts ?? {};
  const why = reachable?.facts?.['Page error detected'] ? 'page' : dns?.status === 'fail' ? 'name' : tls?.status === 'fail' ? 'certificate' : null;
  return {
    state: { ok: 'up', info: 'up', warn: 'odd', fail: 'down' }[got.status] ?? 'unread',
    why: got.status === 'fail' ? why : null,
    says: lower(line(reachable?.headline || got.headline)),
    place: line(got.seen_from) || null,
  };
}

/** The answer in the first line, then what each place saw, then what to try. `here`: look(); `there`: outside(). */
export function compare(host, here, there, at, { proxy = false } = {}) {
  const server = there.place ? `a server in ${there.place}` : 'a server elsewhere';
  const Server = `A${server.slice(1)}`;
  const [opens, others] = [here, there].map(({ state }) => state === 'up' || state === 'odd');
  const read = there.state !== 'unread' && there.state !== 'silent';
  const both = here.why === there.why ? here.why : null;
  let says;
  let next = null;
  if (!read) {
    says = opens ? `${host} answers this computer. The look from outside did not work, so this says nothing about other people.`
      : there.state === 'silent' && here.state === 'down' ? 'This computer reached neither the site nor the server that looks from outside. Look at its own internet connection first.'
        : `This computer could not open ${host}. The look from outside did not work, so it is not known whether others can.`;
  } else if (opens && others) says = `No, ${host} is not down: it answered this computer and ${server}.`;
  else if (others) {
    says = here.why === 'private' ? `${Server} got an answer from ${host} just now. This computer did not open it.`
      : `Only here: ${server} got an answer from ${host} just now, this computer did not get the page.`;
    next = TRY[here.why];
  } else if (opens && there.why === 'page') {
    says = `${host} answers, but its page showed an error to ${server}. This computer got an answer too; what stands on the page is not read here.`;
  } else if (opens && there.why === 'certificate') {
    says = `${host} answers this computer, but ${server} refused its certificate.`;
    next = 'The certificate is the reason. Some browsers show a warning instead of the page.';
  } else if (opens) {
    says = `${host} answers this computer, but ${server} got no working page just now.`;
    next = 'The site may refuse visitors from other countries, or programs such as this check. It can also be that this computer sees a copy that others do not (a hosts file, a VPN).';
  } else if (here.state === 'private') says = `${Server} got no working page from ${host} just now, and this computer did not open it.`;
  else if (both === 'name') says = `No website answers at ${host}: its name leads to no server, here and outside. The address may be misspelled.`;
  else if (both === 'certificate') says = `${host} answers, but its certificate is refused here and by ${server}. Browsers show a warning instead of the page.`;
  else if (here.why === 'status' || here.why === 'portal') says = `${host} answers this computer, but not with the page, and ${server} got no working page either.`;
  else says = `Yes, ${host} is down for this computer and for ${server}.`;
  return [
    says,
    `- This computer: ${here.says}.`,
    `- ${read ? Server : 'Outside'}: ${there.says}.`,
    next ? `What to try: ${next}` : null,
    proxy ? 'This computer has a proxy set. The look from here goes around it; a browser may not.' : null,
    `One look from each place, on ${at.toISOString().slice(0, 10)} at ${at.toISOString().slice(11, 19)} UTC. Other places and other times were not looked at.`,
  ].filter(Boolean).join('\n');
}

/** What Beamfar's server answers to one of its own tools, unchanged. */
async function hosted(name, args, open) {
  const seen = await open(new URL(`${API}/mcp/check/plain`), {
    method: 'POST', most: MOST_BYTES, wait: OUTSIDE_WAIT_S, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  if (seen.error) return failed(`The check could not be made: this computer did not reach ${new URL(API).hostname} (${line(seen.error)}). It says nothing about the site.`);
  try {
    const event = seen.text.split('\n').find((l) => l.startsWith('data:'));
    const message = JSON.parse(event ? event.slice(5) : seen.text);
    if (Array.isArray(message.result?.content)) return message.result;
    return failed(line(message.error?.message) || `The check was refused (status ${seen.status}).`);
  } catch {
    return failed(`The check gave no answer that could be read (status ${seen.status}). It says nothing about the site.`);
  }
}

const said = (text) => ({ content: [{ type: 'text', text }], isError: false });
const failed = (text) => ({ content: [{ type: 'text', text }], isError: true });

let opened = [];   // what was opened from here in the last minute: { site, at (ms) }

/** Whether a site may be opened from here now, whatever an assistant was talked into and wherever a page leads. */
function mayOpen(site, now) {
  opened = opened.filter(({ at }) => at > now - 60_000);
  return opened.length < ALL_PER_MINUTE && opened.filter((one) => one.site === site).length < PER_MINUTE;
}

/** The result of one call, as MCP wants it. */
export async function call(name, args, { open = ask, find, now = () => new Date(), env = process.env } = {}) {
  try {
    const url = readAddress(args?.url);
    if (name !== HERE) return await hosted(name, { url: url.href }, open);
    const at = now();
    if (!mayOpen(url.hostname, at.getTime())) return failed(ENOUGH);
    const counted = (to, options) => {
      if (!mayOpen(to.hostname, now().getTime())) throw new Unusable(ENOUGH);
      opened.push({ site: to.hostname, at: now().getTime() });
      return open(to, options);
    };
    const [here, there] = await Promise.all([look(url, { open: counted, ...(find ? { find } : {}) }), outside(url, open)]);
    const proxy = Boolean(env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy);
    return said(compare(url.hostname, here, there, at, { proxy }));
  } catch (error) {
    if (error instanceof Unusable) return failed(error.message);
    throw error;
  }
}
