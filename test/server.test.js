import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { API, call, compare, HERE, outside, TOOLS } from '../server/answers.js';
import { VERSION } from '../server/look.js';
import { handle, serve } from '../server/protocol.js';

const NOW = new Date('2026-12-29T01:20:00Z');
const PLACE = 'Falkenstein, Germany';
const up = { state: 'up', why: null, says: 'the site answered (status 200, 100 ms)' };
const timeout = { state: 'down', why: 'timeout', says: 'no answer within 10 seconds' };
const there = (state, says, why = null) => ({ state, why, says, place: PLACE });
const fine = there('up', 'the site answers (status 200)');
const gone = there('down', 'the server did not answer in time');
const first = (...args) => compare('shop.example', ...args, NOW).split('\n')[0];

test('the first line says whose trouble it is', () => {
  assert.equal(first(up, fine), `No, shop.example is not down: it answered this computer and a server in ${PLACE}.`);
  assert.equal(first(timeout, fine), `Only here: a server in ${PLACE} got an answer from shop.example just now, this computer did not get the page.`);
  assert.equal(first(up, gone), `shop.example answers this computer, but a server in ${PLACE} got no working page just now.`);
  assert.equal(first(timeout, gone), `Yes, shop.example is down for this computer and for a server in ${PLACE}.`);
  const nowhere = { state: 'down', why: 'name', says: 'the name leads to no server here' };
  assert.equal(first(nowhere, there('down', 'x', 'name')), 'No website answers at shop.example: its name leads to no server, here and outside. The address may be misspelled.');
});

test('a refused certificate and a page that shows an error are not called down', () => {
  const refused = { state: 'down', why: 'certificate', says: 'the secure connection failed (CERT_HAS_EXPIRED)' };
  const expired = there('down', 'the certificate has expired', 'certificate');
  assert.equal(first(refused, expired), `shop.example answers, but its certificate is refused here and by a server in ${PLACE}. Browsers show a warning instead of the page.`);
  assert.equal(first(timeout, expired), `Yes, shop.example is down for this computer and for a server in ${PLACE}.`);
  const halfway = compare('shop.example', up, expired, NOW);
  assert.match(halfway, /^shop\.example answers this computer, but a server in .* refused its certificate\./);
  assert.match(halfway, /What to try: .*warning/);
  const broken = compare('shop.example', up, there('down', 'the page opens but shows a problem: Database error', 'page'), NOW);
  assert.match(broken, /^shop\.example answers, but its page showed an error to a server in .*\. This computer got an answer too; what stands on the page is not read here\./);
  assert.doesNotMatch(broken, /What to try/);
});

test('a site that was not opened from here is not called down for this computer', () => {
  for (const why of ['private', 'blocked']) assert.equal(first({ state: 'private', why, says: 'x' }, gone), `A server in ${PLACE} got no working page from shop.example just now, and this computer did not open it.`);
  assert.match(compare('shop.example', { state: 'private', why: 'blocked', says: 'x' }, fine, NOW), /^Only here: .*\n[^]*What to try: /);
  const near = compare('shop.example', { state: 'private', why: 'private', says: 'x' }, fine, NOW);
  assert.match(near, /^A server in .* got an answer from shop\.example just now\. This computer did not open it\.\n[^]*What to try: /);   // its browser may open it all the same
});

test('an answer without the page is not called silence', () => {
  const missing = { state: 'down', why: 'status', says: 'the server answered with an error instead of the page (status 404)' };
  assert.equal(first(missing, there('down', 'the page is missing (status 404)')), `shop.example answers this computer, but not with the page, and a server in ${PLACE} got no working page either.`);
  const portal = { state: 'down', why: 'portal', says: 'x' };
  assert.match(first(portal, gone), /^shop\.example answers this computer, but not with the page/);
  assert.match(compare('shop.example', portal, fine, NOW), /^Only here: .* this computer did not get the page\.\n[^]*What to try: .*sign/);
});

test('a look from outside that did not work is never read as an answer', () => {
  const busy = there('unread', 'Too many checks from this network.');
  assert.match(first(up, busy), /answers this computer\. The look from outside did not work/);
  assert.match(first(timeout, busy), /not known whether others can/);
  assert.match(first(timeout, { state: 'silent', says: 'x' }), /Look at its own internet connection first/);
  assert.match(first({ state: 'private', why: 'private', says: 'x' }, { state: 'silent', says: 'x' }), /not known whether others can/);
  assert.doesNotMatch(compare('shop.example', timeout, busy, NOW), /What to try/);
});

test('what to try fits what went wrong here', () => {
  const says = (why) => compare('shop.example', { state: 'down', why, says: 'x' }, fine, NOW);
  assert.match(says('name'), /Try another DNS server/);
  assert.match(says('certificate'), /wrong clock/);
  assert.match(compare('shop.example', { state: 'private', why: 'blocked', says: 'x' }, fine, NOW), /hosts file/);
  assert.match(compare('shop.example', { state: 'private', why: 'private', says: 'x' }, fine, NOW), /VPN/);
  assert.doesNotMatch(compare('shop.example', { state: 'down', why: 'other', says: 'x' }, fine, NOW), /What to try/);
  assert.doesNotMatch(compare('shop.example', up, fine, NOW), /What to try/);
  assert.match(compare('shop.example', timeout, fine, NOW, { proxy: true }), /This computer has a proxy set/);
});

test('every answer names both places, the time, and that it is no history', () => {
  const lines = compare('shop.example', timeout, fine, NOW).split('\n');
  assert.equal(lines[1], '- This computer: no answer within 10 seconds.');
  assert.equal(lines[2], `- A server in ${PLACE}: the site answers (status 200).`);
  assert.equal(lines.at(-1), 'One look from each place, on 2026-12-29 at 01:20:00 UTC. Other places and other times were not looked at.');
});

const json = (status, body) => async () => ({ ms: 5, status, headers: {}, text: JSON.stringify(body) });
const answer = (status, headline, { dns = 'ok', tls = 'ok', facts = {} } = {}) => (
  { check: 'is_website_down', seen_from: PLACE, status, headline: 'x', parts: { reachable: { status, headline, facts }, dns: { status: dns }, tls: { status: tls } } });

test('the look from outside is read, not trusted', async () => {
  const url = new URL('https://shop.example/a');
  let asked;
  const got = await outside(url, async (address, options) => { asked = [address.href, options.addresses]; return json(200, answer('ok', 'The site answers (status 200).'))(); });
  assert.deepEqual(asked, [`${API}/check/v1/is_website_down?url=https%3A%2F%2Fshop.example%2Fa`, undefined]);
  assert.deepEqual(got, fine);
  const why = async (...args) => (await outside(url, json(200, answer(...args)))).why;
  assert.equal(await why('fail', 'x', { dns: 'fail', tls: 'unavailable' }), 'name');
  assert.equal(await why('fail', 'The certificate has expired.', { tls: 'fail' }), 'certificate');
  assert.equal(await why('fail', 'x', { facts: { 'Page error detected': 'Database error' } }), 'page');
  assert.equal(await why('fail', 'The server did not answer in time.', { tls: 'unavailable' }), null);
  assert.equal(await why('ok', 'x', { tls: 'fail' }), null);                                       // it answers, and its certificate ends within days
  assert.equal((await outside(url, json(200, answer('unavailable', 'x')))).state, 'unread');
  assert.deepEqual(await outside(url, json(429, { error: { code: 'rate_limited', message: 'Too many checks. Try again in 2 minutes.' } })),
    { state: 'unread', says: 'Too many checks. Try again in 2 minutes.' });
  assert.equal((await outside(url, async () => ({ error: 'ENOTFOUND' }))).state, 'silent');
  assert.equal((await outside(url, async () => ({ status: 502, headers: {}, text: '<html>' }))).state, 'unread');
  const odd = await outside(url, json(200, answer('ok', `One\nline ${'long '.repeat(200)}`)));
  assert.ok(!/[\n]/.test(odd.says) && odd.says.length <= 300);
});

test('a private address is refused before anything is asked', async () => {
  for (const url of ['http://192.168.1.1/', 'localhost', ['https://a', 'b@example.com'].join(':'), '', undefined]) {
    for (const { name } of TOOLS) {
      const got = await call(name, { url }, { open: () => assert.fail('asked'), find: () => assert.fail('looked up') });
      assert.equal(got.isError, true);
      assert.equal(got.content.length, 1);
    }
  }
});

test('the other tools hand on what the server says, unchanged', async () => {
  const result = { content: [{ type: 'text', text: 'the certificate is valid' }], isError: false };
  let sent;
  const open = async (url, options) => { sent = [url.href, JSON.parse(options.body)]; return json(200, { jsonrpc: '2.0', id: 1, result })(); };
  assert.deepEqual(await call('check_ssl_certificate', { url: 'shop.example/?a=1' }, { open }), result);
  assert.deepEqual(sent, [`${API}/mcp/check/plain`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_ssl_certificate', arguments: { url: 'https://shop.example/' } } }]);
  const stream = async () => ({ status: 200, headers: {}, text: `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result })}\n\n` });
  assert.deepEqual(await call('check_dns_records', { url: 'shop.example' }, { open: stream }), result);
  const refused = await call('check_dns_records', { url: 'shop.example' }, { open: json(429, { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'Too many checks.' } }) });
  assert.deepEqual([refused.isError, refused.content[0].text], [true, 'Too many checks.']);
  const away = await call('check_dns_records', { url: 'shop.example' }, { open: async () => ({ error: 'ENOTFOUND' }) });
  assert.match(away.content[0].text, /did not reach api\.beamfar\.com \(ENOTFOUND\)\. It says nothing about the site/);
});

test('both looks are asked at the same time, for the same address', async () => {
  const asked = [];
  const open = async (url) => { asked.push(url.href); return url.origin === API ? json(200, answer('ok', 'The site answers (status 200).'))() : { ms: 100, status: 200, headers: {} }; };
  const got = await call(HERE, { url: 'shop.example/a?b=1' }, { open, find: async () => [{ address: '93.184.215.14', family: 4 }], now: () => NOW, env: {} });
  assert.deepEqual(asked.sort(), [`${API}/check/v1/is_website_down?url=https%3A%2F%2Fshop.example%2Fa`, 'https://shop.example/a']);
  assert.equal(got.isError, false);
  assert.match(got.content[0].text, /^No, shop\.example is not down/);
});

test('one site is opened from here at most 10 times a minute', async () => {
  let asked = 0;
  const open = async (url) => { asked += 1; return url.origin === API ? json(200, answer('ok', 'The site answers.'))() : { ms: 1, status: 200, headers: {} }; };
  const at = (seconds, url = 'busy.example') => call(HERE, { url }, { open, find: async () => [{ address: '93.184.215.14', family: 4 }], now: () => new Date(NOW.getTime() + seconds * 1000), env: {} });
  for (let i = 0; i < 10; i += 1) assert.equal((await at(i, `busy.example/${i}`)).isError, false);
  assert.equal(asked, 20);
  const refused = await at(30);
  assert.deepEqual([refused.isError, asked], [true, 20]);
  assert.match(refused.content[0].text, /^Enough was opened from this computer in the last minute.* 10 .* 60 /);
  assert.equal((await at(30, 'busy.example.')).isError, true);                       // the same site, written with its last dot
  assert.equal((await at(30, 'other.example')).isError, false);
  assert.equal((await at(61)).isError, false);
});

test('the limits count what is opened, also where pages lead, and all sites together', async () => {
  const opens = new Map();
  const site = (lead) => async (url) => {
    if (url.origin === API) return json(200, answer('ok', 'The site answers.'))();
    opens.set(url.hostname, (opens.get(url.hostname) ?? 0) + 1);
    return { ms: 1, ...lead(url) };
  };
  const ask = (minute, url, open) => call(HERE, { url }, { open, find: async () => [{ address: '93.184.215.14', family: 4 }], now: () => new Date(NOW.getTime() + minute * 120_000), env: {} });
  const to = (location) => ({ status: 302, headers: { location } });
  const away = site(({ hostname }) => (hostname === 'victim.example' ? { status: 200, headers: {} } : to('https://victim.example/')));
  for (let i = 0; i < 25; i += 1) await ask(5, `lure${i}.example`, away);
  assert.equal(opens.get('victim.example'), 10);
  const last = await ask(5, 'lure99.example', away);
  assert.deepEqual([last.isError, /^Enough was opened/.test(last.content[0].text)], [true, true]);
  opens.clear();
  for (let i = 0; i < 5; i += 1) await ask(6, 'circle.example', site(() => to('/')));
  assert.equal(opens.get('circle.example'), 10);
  opens.clear();
  await Promise.all(Array.from({ length: 30 }, () => ask(7, 'atonce.example', site(() => ({ status: 200, headers: {} })))));
  assert.equal(opens.get('atonce.example'), 10);
  opens.clear();
  for (let i = 0; i < 90; i += 1) await ask(8, `name${i}.wild.example`, site(() => ({ status: 200, headers: {} })));
  assert.equal(opens.size, 60);
});

test('the protocol: hello, tools, and refusals', async () => {
  const ask = (method, params) => handle({ jsonrpc: '2.0', id: 7, method, params });
  const hello = (await ask('initialize', { protocolVersion: '2025-06-18' })).result;
  assert.equal(hello.protocolVersion, '2025-06-18');
  assert.equal((await ask('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25');
  assert.equal(hello.serverInfo.version, VERSION);
  assert.deepEqual((await ask('tools/list')).result.tools, TOOLS);
  assert.deepEqual((await ask('ping')).result, {});
  assert.equal((await ask('tools/call', { name: 'rm' })).error.code, -32602);
  assert.equal((await ask('resources/list')).error.code, -32601);
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal((await handle([])).error.code, -32600);
  assert.equal((await handle(null)).error.code, -32600);
  for (const id of [{ a: 1 }, [1], true]) assert.deepEqual(await handle({ jsonrpc: '2.0', id, method: 'ping' }), { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'The id must be text or a number.' } });
});

test('a message may hold every character that JSON allows, and may come in pieces', async () => {
  const input = new PassThrough();
  const sent = [];
  serve(input, { write: (text) => sent.push(JSON.parse(text)) });
  const text = Buffer.from('{"jsonrpc":"2.0","id":"a\u2028b","method":"ping","params":{"x":"\u2029 \u00e9"}}\n{"jsonrpc":"2.0","id":2,"method":"ping"}');
  for (const byte of text) input.write(Buffer.from([byte]));
  input.end();
  await new Promise((r) => { setTimeout(r, 50); });
  assert.deepEqual(sent.map((m) => [m.id, m.result]), [['a\u2028b', {}], [2, {}]]);
});

test('every tool says that it only reads, and takes one address', () => {
  assert.equal(TOOLS[0].name, HERE);
  assert.equal(new Set(TOOLS.map((tool) => tool.name)).size, TOOLS.length);
  for (const tool of TOOLS) {
    assert.equal(tool.annotations.readOnlyHint, true, tool.name);
    assert.equal(tool.annotations.destructiveHint, false, tool.name);
    assert.deepEqual(tool.inputSchema.required, ['url'], tool.name);
  }
});

test('one number in the package, the bundle and the program', () => {
  const read = (name) => JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'));
  const [pack, bundle] = [read('package.json'), read('manifest.json')];
  assert.equal(pack.version, VERSION);
  assert.equal(bundle.version, VERSION);
  assert.equal(pack.dependencies, undefined);
  assert.deepEqual(bundle.tools.map((tool) => tool.name), TOOLS.map((tool) => tool.name));
});

test('as a program: one message in each line, nothing else on standard output, and it ends when nobody listens', async () => {
  const program = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  program.stdout.on('data', (part) => { out += part; });
  program.stderr.on('data', (part) => { err += part; });
  program.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}\r\n');
  program.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n\nnot json\n{"jsonrpc":"2.0","id":"two","method":"tools/list"}\n');
  program.stdin.end('{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"check_website","arguments":{"url":"http://10.0.0.1/"}}}\n');
  assert.equal(await new Promise((done) => { program.on('close', done); }), 0);
  assert.equal(err, '');
  const answers = new Map(out.trim().split('\n').map((text) => JSON.parse(text)).map((a) => [a.id, a]));   // in any order, as the protocol allows
  assert.deepEqual(new Set(answers.keys()), new Set([1, null, 'two', 3]));
  assert.equal(answers.get(null).error.code, -32700);
  assert.equal(answers.get(3).result.isError, true);
});
