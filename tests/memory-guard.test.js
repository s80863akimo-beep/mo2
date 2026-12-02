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
  const fullPage = Array.from({ length: 1000 }, (_, id) => ({ id }));
  let calls = 0;
  await assert.rejects(fetchRows.call({ cloudRequest: async () => { calls++; return fullPage; } }, 'orders'), /分頁重複/);
  assert.equal(calls, 2);
  const result = await fetchRows.call({ cloudRequest: async (_, { range }) => range.startsWith('0-') ? fullPage : [{ id: 1000 }] }, 'orders');
  assert.equal(result.length, 1001);
  console.log('memory guard tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
