import test from 'node:test';
import assert from 'node:assert/strict';
import { createDesktopFetch, isDesktop } from '../src/desktop/fetch.ts';

const origin = 'http://tauri.localhost';
function harness(status = 200) {
  const calls = [];
  const native = async (input, init) => { calls.push(['native', String(input), init]); return new Response('n'); };
  const rust = async (input, init) => { calls.push(['rust', String(input), init]); return new Response(null, { status }); };
  return { calls, fetcher: createDesktopFetch(origin, native, rust) };
}

test('desktop shell is detected only by the Tauri marker', () => {
  assert.equal(isDesktop({}), false);
  assert.equal(isDesktop({ __TAURI_INTERNALS__: {} }), true);
});

test('same-origin assets and non-http URLs stay on the WebView fetch', async () => {
  const { calls, fetcher } = harness();
  await fetcher('/fonts/index.css');
  await fetcher(`${origin}/assets/a.svg`);
  await fetcher('data:text/plain,x');
  await fetcher('blob:http://tauri.localhost/1');
  assert.deepEqual(calls.map((c) => c[0]), ['native', 'native', 'native', 'native']);
});

test('upstream requests go through Rust with init preserved', async () => {
  const { calls, fetcher } = harness();
  const signal = new AbortController().signal;
  await fetcher(new URL('https://api.example.com/v1/models'), { headers: { Authorization: 'Bearer k' }, signal });
  const [kind, url, init] = calls[0];
  assert.equal(kind, 'rust');
  assert.equal(url, 'https://api.example.com/v1/models');
  assert.equal(init.signal, signal);
  assert.equal(init.headers.Authorization, 'Bearer k');
  assert.equal('maxRedirections' in init, false);
});

test('redirect "error" is not followed and a 3xx fails like the browser', async () => {
  const { calls, fetcher } = harness(302);
  await assert.rejects(fetcher('https://api.example.com/x', { redirect: 'error' }), TypeError);
  assert.equal(calls[0][2].maxRedirections, 0);
  const manual = harness(302);
  assert.equal((await manual.fetcher('https://api.example.com/x', { redirect: 'manual' })).status, 302);
  assert.equal(manual.calls[0][2].maxRedirections, 0);
});
