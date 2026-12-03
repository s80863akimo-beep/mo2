const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const listeners = {};
const context = {
  URL, Response,
  self: { location: { origin: 'https://example.com' }, addEventListener: (name, fn) => { listeners[name] = fn; } },
  caches: {}, fetch: () => { throw new Error('unexpected fetch'); }
};
vm.runInNewContext(fs.readFileSync('service-worker.js', 'utf8'), context);
for (const url of ['https://project.supabase.co/rest/v1/orders', 'https://example.com/api/sync']) {
  let intercepted = false;
  listeners.fetch({ request: { method: 'GET', url }, respondWith() { intercepted = true; } });
  assert.equal(intercepted, false, `${url} must bypass shell cache`);
}

const source = fs.readFileSync('assets/momo-app.js', 'utf8').replace(/\r\n/g, '\n');
const method = source.match(/async fetchCloudRows\(table, query = 'select=\*'\) \{[\s\S]*?\n        \},\n        async fetchCloudSnapshot/);
assert.ok(method, 'fetchCloudRows exists');
const fetchRows = vm.runInNewContext(`({${method[0].replace(/,\n        async fetchCloudSnapshot$/, '')}}).fetchCloudRows`);
(async () => {
  function appMethod(name, env = {}) {
    const start = source.match(new RegExp('^        (?:async )?' + name + '\\(', 'm')).index;
    const end = source.indexOf('\n        },', start);
    return vm.runInNewContext('({' + source.slice(start, end + 10) + '})', {
      AbortController, setTimeout, clearTimeout, ...env
    })[name];
  }
  const backupTime = appMethod('formatBackupTime');
  assert.equal(backupTime('2026-12-02T17:44:24Z'), '2026-12-03 01:44:24');
  assert.equal(backupTime(null, '2026-12-02'), '2026-12-02（未記錄時間）');
  const duplicate = { type:'duplicate_order_id', severity:'warning', orderId:'sample' };
  const history = appMethod('syncIssueItems').call({syncReport:{issues:[duplicate],diagnostics:{duplicates:1}}, cloudBackupHealth:{issues:[]}});
  assert.equal(history.length, 1);
  const correction = appMethod('dataCorrectionItems', {MomoCore: require('../assets/momo-core.js')});
  assert.equal(correction.call({syncIssueItems:history, collectOperationalIssues:()=>[], priceMatchWorkbenchRows:[]}).length, 0);
  const stuck = signal => new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  const fetchWithTimeout = appMethod('fetchWithTimeout', {
    fetch: async (_, { signal }) => ({ text: () => stuck(signal) })
  });
  await assert.rejects(fetchWithTimeout('/slow', {}, 5), { name: 'AbortError' });
  const session = { authSession: { refresh_token: 'test' }, renewStoredSession: () => assert.fail('lock unavailable') };
  const refresh = appMethod('refreshSupabaseSession', {
    navigator: { locks: { request: (_, { signal }) => stuck(signal) } },
    setTimeout: fn => setTimeout(fn, 5)
  });
  await assert.rejects(refresh.call(session), { name: 'AbortError' });
  assert.equal(session._renewingSession, null);
  assert.equal(session.authSession.refresh_token, 'test');
  const screen = { syncing: true, normalizeCalendarSyncOptions: x => x,
    _syncFromApiOnce: async () => { throw Error('invalid payload'); }, handleCalendarSyncFailure: () => false };
  assert.equal(await appMethod('syncFromApi').call(screen), false);
  assert.equal(screen.syncing, false);
  assert.equal(screen._calendarSyncPromise, null);
  const fullPage = Array.from({ length: 1000 }, (_, id) => ({ id }));
  let calls = 0;
  await assert.rejects(fetchRows.call({ cloudRequest: async () => { calls++; return fullPage; } }, 'orders'), /分頁重複/);
  assert.equal(calls, 2);
  const result = await fetchRows.call({ cloudRequest: async (_, { range }) => range.startsWith('0-') ? fullPage : [{ id: 1000 }] }, 'orders');
  assert.equal(result.length, 1001);
  console.log('memory guard tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
