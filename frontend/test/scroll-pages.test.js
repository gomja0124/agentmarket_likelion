import test from 'node:test';
import assert from 'node:assert/strict';
import { appendPage, followList } from '../src/scroll-pages.js';

test('append skips overlapping IDs, stops on empty or stale pages and never mutates the previous list', () => {
  const page = (nextOffset, ...ids) => ({ listings: ids.map(id => ({ id })), nextOffset });
  const first = page(6, 1, 2);
  assert.deepEqual(appendPage(first, page(12, 2, 3, 3, 4)), page(12, 1, 2, 3, 4));
  assert.deepEqual(appendPage(first, page(6, 5)), page(null, 1, 2, 5));
  assert.deepEqual(appendPage(first, page(12, 2)), page(null, 1, 2));
  assert.deepEqual(appendPage(first, page(null, 3)), page(null, 1, 2, 3));
  assert.deepEqual(first, page(6, 1, 2));
});

test('load on downward scroll only, keep retries manual and release listeners on navigation', t => {
  const browser = Object.assign(new EventTarget(), { scrollY: 0, innerHeight: 600 });
  let check;
  const previous = {};
  for (const [key, value] of Object.entries({ window: browser, document: { documentElement: { scrollHeight: 1200 } },
    requestAnimationFrame: fn => { check = fn; return 1; }, cancelAnimationFrame: () => { check = null; } })) {
    previous[key] = globalThis[key];
    globalThis[key] = value;
  }
  t.after(() => { for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
  } });
  const button = Object.assign(new EventTarget(), { isConnected: true, dataset: {},
    getBoundingClientRect: () => ({ top: 1080 - browser.scrollY, bottom: 1130 - browser.scrollY }) });
  const calls = [];
  const stop = followList(button, manual => calls.push(manual));
  const scroll = y => { browser.scrollY = y; browser.dispatchEvent(new Event('scroll')); check(); };
  check();
  scroll(200);
  assert.deepEqual(calls, []);
  scroll(400);
  scroll(395);
  button.disabled = true;
  scroll(450);
  button.disabled = false;
  button.dataset.retry = 'true';
  scroll(500);
  button.dispatchEvent(new Event('click'));
  stop();
  button.dispatchEvent(new Event('click'));
  assert.deepEqual(calls, [false, true]);
});
