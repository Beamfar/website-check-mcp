import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { ask, isPublic, look, readAddress, reason, Unusable } from '../server/look.js';

const PUBLIC = [{ address: '93.184.215.14', family: 4 }];
const at = (text) => readAddress(text);
const sees = (...answers) => {
  const asked = [];
  const open = async (url, options) => {
    asked.push({ url: url.href, addresses: options.addresses });
    return { ms: 100, headers: {}, ...answers.shift() };
  };
  return { asked, open };
};

test('only addresses of the public internet are opened', () => {
  for (const ip of ['93.184.215.14', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:2800:21f:cb07::1', '2a01:4f8::1', '::ffff:8.8.8.8', '64:ff9b::808:808']) {
    assert.equal(isPublic(ip), true, ip);
  }
  for (const ip of ['2001:2::1', '2001:1ff::1', '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '168.63.129.16', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '192.0.2.1', '198.18.0.1', '::1', '::', 'fe80::1', 'fe80::1%eth0', 'fc00::1', 'fd12::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', '2002:7f00:1::', '2001:db8::1',
    '2001::1', '3fff::1', 'ff02::1', 'example.com', '']) {
    assert.equal(isPublic(ip), false, ip);
  }
});

test('an address is read the way people type it, and loses what follows a question mark', () => {
  assert.equal(at('example.com').href, 'https://example.com/');
  assert.equal(at(' Example.com/shop?token=1#top ').href, 'https://example.com/shop');
  assert.equal(at('http://example.com:80/').href, 'http://example.com/');
  assert.equal(readAddress('/login?next=/a', new URL('https://example.com/')).href, 'https://example.com/login?next=/a');   // where a page leads stays whole
});

test('what is not a public web address is refused with a sentence, and never opened', () => {
  for (const typed of ['', '   ', undefined, 'ftp://example.com', 'file:///etc/passwd', ['https://user', 'pass@example.com'].join(':'), 'example.com:22', 'http://example.com:8080', 'localhost',
    'http://localhost:80', 'router', 'printer.local', 'db.internal', 'nas.lan', '127.0.0.1', 'http://2130706433/', 'http://0x7f.1/', '192.168.1.1', 'http://[::1]/',
    'http://169.254.169.254/latest', 'http://[::ffff:169.254.169.254]/', 'https://example.com/' + 'a'.repeat(600)]) {
    assert.throws(() => at(typed), Unusable, String(typed));
  }
  const far = `https://example.com/${'a'.repeat(1500)}`;
  assert.equal(readAddress(far, at('example.com')).href, far);                       // where a page leads may be longer than what a person types
  assert.equal(at('https://example.com../a').href, 'https://example.com/a');         // one site, one name: the limits count by it
});

test('the computer says what it got', async () => {
  const find = async () => PUBLIC;
  const said = async (...answers) => look(at('example.com'), { find, open: sees(...answers).open });
  assert.deepEqual(await said({ status: 200 }), { state: 'up', why: null, says: 'the site answered (status 200, 100 ms)' });
  assert.equal((await said({ status: 401 })).state, 'up');
  assert.equal((await said({ status: 403 })).state, 'odd');
  assert.deepEqual(await said({ status: 502 }), { state: 'down', why: 'status', says: 'the server answered with an error instead of the page (status 502)' });
  assert.deepEqual(await said({ error: 'ECONNREFUSED' }), { state: 'down', why: 'refused', says: 'the connection was refused' });
});

test('a redirect is followed, each step with a lookup of its own, and never into a private network', async () => {
  const names = [];
  const find = async (name) => { names.push(name); return name === 'inside.example.com' ? [{ address: '192.168.1.1', family: 4 }] : PUBLIC; };
  const good = sees({ status: 301, headers: { location: 'https://www.example.com/a?b=c' } }, { status: 200 });
  assert.equal((await look(at('http://example.com'), { find, open: good.open })).says, 'the site answered (status 200, 200 ms)');
  assert.deepEqual(good.asked.map((a) => a.url), ['http://example.com/', 'https://www.example.com/a?b=c']);
  assert.deepEqual(names, ['example.com', 'www.example.com']);
  const bad = sees({ status: 302, headers: { location: 'https://inside.example.com/' } }, { status: 200 });
  assert.equal((await look(at('example.com'), { find, open: bad.open })).state, 'private');
  assert.equal(bad.asked.length, 1);
  const metadata = sees({ status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } });
  assert.equal((await look(at('example.com'), { find, open: metadata.open })).why, 'portal');
  assert.equal(metadata.asked.length, 1);
  const circle = sees(...Array(9).fill({ status: 302, headers: { location: '/' } }));
  assert.equal((await look(at('example.com'), { find, open: circle.open })).why, 'loop');
  assert.equal(circle.asked.length, 6);
});

test('a name that leads into the network of this computer is not opened, and its address is not told', async () => {
  const seen = sees({ status: 200 });
  const got = await look(at('example.com'), { find: async () => [...PUBLIC, { address: '10.0.0.5', family: 4 }], open: seen.open });
  assert.deepEqual([got.state, got.why, seen.asked.length], ['private', 'private', 0]);
  assert.doesNotMatch(got.says, /10\.0\.0\.5/);
});

test('what lies in the network of this computer is not opened, though its address looks public', async () => {
  const nets = () => ({ lo: [{ address: '::1', cidr: '::1/128', family: 'IPv6', internal: true }, { address: '127.0.0.1', cidr: '127.0.0.1/8', family: 'IPv4', internal: true }],
    wlan: [{ address: '2a02:2f0a:1:2::77', cidr: '2a02:2f0a:1:2::77/128', family: 'IPv6', internal: false }, { address: '5.2.200.10', cidr: '5.2.200.10/29', family: 'IPv4', internal: false }] });
  const get = async (address, seen = sees({ status: 200 })) => [await look(at('example.com'), { find: async () => [{ address, family: address.includes(':') ? 6 : 4 }], open: seen.open, nets }), seen.asked.length];
  for (const address of ['2a02:2f0a:1:2::1', '2a02:2f0a:1:2::77', '5.2.200.9']) {
    const [got, asked] = await get(address);
    assert.deepEqual([got.state, got.why, asked], ['private', 'private', 0], address);
    assert.ok(!got.says.includes(address));
  }
  for (const address of ['2a02:2f0a:1:3::1', '5.2.200.17', '93.184.215.14']) assert.equal((await get(address))[0].state, 'up', address);
  const led = sees({ status: 302, headers: { location: 'http://[2a02:2f0a:1:2::1]/cgi-bin/?write=1' } }, { status: 200 });
  assert.equal((await look(at('example.com'), { find: async () => PUBLIC, open: led.open, nets })).state, 'private');
  assert.equal(led.asked.length, 1);
});

test('an answer that leads into a private network is not called an answer of the site', async () => {
  for (const location of ['http://10.0.0.1/login', 'http://router.lan/', '//192.168.1.1/hello']) {
    const got = await look(at('http://example.com'), { find: async () => PUBLIC, open: sees({ status: 302, headers: { location } }).open });
    assert.deepEqual([got.state, got.why], ['down', 'portal'], location);
    assert.doesNotMatch(got.says, /10\.0\.0\.1|192\.168|router/);
  }
  assert.equal((await look(at('example.com'), { find: async () => PUBLIC, open: sees({ status: 302, headers: { location: 'https://example.com:8443/' } }).open })).state, 'odd');
});

test('slow names do not take the time of the others: two are looked up at once, and a third waits for its turn', async () => {
  let now = 0;
  let most = 0;
  const find = async (name) => {
    now += 1;
    most = Math.max(most, now);
    await new Promise((r) => { setTimeout(r, name.startsWith('slow') ? 200 : 1); });
    now -= 1;
    return PUBLIC;
  };
  const get = (name) => look(at(name), { find, open: async () => ({ ms: 1, status: 200, headers: {} }), all: 0.3 });
  const got = await Promise.all([...[1, 2, 3, 4, 5, 6].map((i) => get(`slow${i}.example`)), get('healthy.example')]);
  assert.equal(most, 2);
  assert.deepEqual(got.map((g) => g.state), Array(7).fill('up'));
});

test('a name whose turn does not come is said to be unread, not down', async () => {
  let end;
  const slow = new Promise((r) => { end = () => r(PUBLIC); });
  const open = async () => ({ ms: 1, status: 200, headers: {} });
  const busy = ['one.example', 'two.example'].map((name) => look(at(name), { find: () => slow, open }));
  await assert.rejects(look(at('three.example'), { find: async () => PUBLIC, open, patience: 0.1 }), Unusable);
  end();
  assert.deepEqual((await Promise.all(busy)).map((g) => g.state), ['up', 'up']);
  assert.equal((await look(at('three.example'), { find: async () => PUBLIC, open, patience: 0.1 })).state, 'up');
});

test('a name that is switched off here, by a hosts file or an ad blocker, is told apart', async () => {
  for (const address of ['0.0.0.0', '127.0.0.1', '::', '::1']) {
    const got = await look(at('example.com'), { find: async () => [{ address, family: 4 }], open: sees().open });
    assert.deepEqual([got.state, got.why], ['private', 'blocked'], address);
  }
  assert.equal((await look(at('example.com'), { find: async () => [{ address: '127.0.0.1', family: 4 }, { address: '10.0.0.5', family: 4 }], open: sees().open })).why, 'private');
});

test('neither a lookup nor a chain of slow redirects holds the answer for long', async () => {
  const began = performance.now();
  const never = new Promise((r) => { setTimeout(r, 1000, PUBLIC); });
  assert.deepEqual(await look(at('example.com'), { find: () => never, open: sees().open, all: 0.2 }),
    { state: 'down', why: 'name', says: 'the DNS of this computer gave no answer for the name' });
  const waits = [];
  const open = async (url, { wait }) => { waits.push(wait); await new Promise((r) => { setTimeout(r, 120); }); return { ms: 120, status: 302, headers: { location: '/' } }; };
  await look(at('example.com'), { find: async () => PUBLIC, open, all: 0.3 });
  assert.ok(waits[0] > waits[1] && waits.every((wait) => wait >= 0.1 && wait <= 0.3), String(waits));
  assert.ok(performance.now() - began < 3000);
});

test('a name that this computer does not know is its own kind of trouble', async () => {
  const find = async () => { throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }); };
  assert.deepEqual(await look(at('example.com'), { find, open: sees().open }), { state: 'down', why: 'name', says: 'the name leads to no server here' });
});

test('each kind of error has its words', () => {
  const kinds = { ENOTFOUND: 'name', EAI_AGAIN: 'name', ETIMEDOUT: 'timeout', ECONNREFUSED: 'refused', EHOSTUNREACH: 'route', ECONNRESET: 'cut', CERT_HAS_EXPIRED: 'certificate',
    DEPTH_ZERO_SELF_SIGNED_CERT: 'certificate', UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'certificate', ERR_TLS_CERT_ALTNAME_INVALID: 'certificate', EPROTO: 'certificate', SOMETHING: 'other' };
  for (const [code, why] of Object.entries(kinds)) assert.equal(reason(code).why, why, code);
});

test('a request goes to the address that was checked, whatever the name says now, and reads no more than it may', async () => {
  const seen = [];
  const server = http.createServer((request, response) => {
    seen.push([request.headers.host, request.url, request.headers['user-agent']]);
    response.end('x'.repeat(5000));
  });
  await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
  const { port } = server.address();
  const addresses = [{ address: '127.0.0.1', family: 4 }];
  const url = new URL(`http://no-such-name.example:${port}/page`);
  const first = await ask(url, { addresses });
  assert.equal(first.status, 200);
  assert.equal(first.text, undefined);
  assert.deepEqual(seen[0].slice(0, 2), [`no-such-name.example:${port}`, '/page']);
  assert.match(seen[0][2], /^beamfar-website-check-mcp\/\d/);
  assert.equal((await ask(url, { addresses, most: 6000 })).text.length, 5000);
  assert.equal((await ask(url, { addresses, most: 100 })).error, 'TOO_LONG');
  await new Promise((ready) => { server.close(ready); server.closeAllConnections(); });
  assert.equal((await ask(url, { addresses })).error, 'ECONNREFUSED');
});

test('each address of a site gets seconds to connect, not the quarter of a second that Node.js gives it', async () => {
  const real = http.request;
  const given = [];
  http.request = (url, options, ...rest) => { given.push(options.autoSelectFamilyAttemptTimeout); return real(url, options, ...rest); };
  try {
    for (const addresses of [[{ address: '127.0.0.1', family: 4 }, { address: '::1', family: 6 }], undefined]) await ask(new URL('http://127.0.0.1:9/'), { addresses, wait: 1 });
  } finally {
    http.request = real;
  }
  assert.ok(given.length === 2 && given.every((ms) => ms >= 2000 && ms < 5000), String(given));
});

test('a server that says nothing is left after the wait', async () => {
  const server = http.createServer(() => {});
  await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
  const got = await ask(new URL(`http://example.com:${server.address().port}/`), { addresses: [{ address: '127.0.0.1', family: 4 }], wait: 0.2 });
  assert.equal(got.error, 'ETIMEDOUT');
  server.closeAllConnections();
  await new Promise((ready) => { server.close(ready); });
});
