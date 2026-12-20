// Isolated mobile layout and browser storage. No production API, calendar, or accounts.
const assert = require('node:assert/strict');
const path = require('node:path');
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];

(async () => {
  const browser = await engine.launch({ headless: true, executablePath: browserName === 'chromium' ? process.env.MOMO_CHROMIUM : undefined });
  const requests = [];
  async function fixture(fault = '') {
    const context = await browser.newContext({ viewport: { width: 390, height: 850 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await context.route('**/*', route => {
      const req = route.request(), url = new URL(req.url());
      if (req.method() !== 'GET') { requests.push(req.method()); return route.abort(); }
      if (url.hostname === '127.0.0.1' && url.pathname === '/api/config') return route.fulfill({
        headers: { 'Access-Control-Allow-Origin': 'http://localhost' }, json: { auth_required: false, calendar_configured: false }
      });
      if (url.hostname === 'localhost' && (url.pathname === '/' || /^\/(assets|icons)\/[\w.-]+$/.test(url.pathname)))
        return route.fulfill({ path: path.resolve(__dirname, '..', url.pathname === '/' ? 'index.html' : url.pathname.slice(1)) });
      return route.abort();
    });
    await context.addInitScript(fault => {
      window.storageHistoryWrites = 0;
      const keys = ['momo_sync_report', 'momo_runtime_diagnostics'];
      if (!localStorage.getItem('diagnostic-fixture')) {
        const payload = '舊'.repeat(640);
        const at = new Date(Date.now() - 60000).toISOString();
        localStorage.setItem('diagnostic-fixture', '1');
        localStorage.setItem('momo_examples_removed_v1', '1');
        localStorage.setItem('momo_data_schema_version', '4');
        localStorage.setItem('momo_orders', JSON.stringify([{ id: 'original-order', date: '2026-11-03', customerName: '測試', serviceName: '剪髮', amount: 700, paymentMethod: '現金', source: 'manual' }]));
        const event = { sourceEventId: 'test-event', summary: payload };
        localStorage.setItem(keys[0], fault === 'corrupt' ? '{not JSON' : JSON.stringify({
          syncedAt: at, period: '2026-11', received: 240, unchanged: 240, diagnostics: { missing_description: 200, duplicates: 1 },
          quarantinedEvents: Array(50).fill(event), missingDescriptionEvents: Array(200).fill(event),
          issues: [{ id: 'review', type: 'zero_amount', severity: 'error', message: '金額確認測試', date: '2026-11-03',
            sourceEventId: 'test-event', orderId: 'original-order', customerName: '測試', amount: 0, rawEvent: event },
          { id: 'silent', type: 'missing_description', message: '不用提醒' }],
          unmatchedServices: [{ serviceName: '未定價測試', count: 1, latestDate: '2026-11-03',
            unmatchedServices: ['未定價測試'], example: { sourceEventId: 'test-event', serviceName: '未定價測試', amount: 700 } }]
        }));
        localStorage.setItem(keys[1], JSON.stringify([
          ...Array.from({ length: 48 }, (_, i) => ({ id: `routine-${i}`, at, category: 'startup', tone: 'ok', message: '正常啟動', meta: { payload } })),
          { id: 'real-stall', at, tone: 'warning', category: 'performance', message: '卡頓測試', meta: { stallMs: 2500 } },
          { id: 'real-crash', at, tone: 'info', category: 'startup', message: '需保存的崩潰現場', meta: { cause: 'unclean_shutdown' } }
        ]));
      }
      window.diagnosticFixture = keys.map(key => localStorage.getItem(key));
      window.originalOrders = localStorage.getItem('momo_orders');
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === localStorage && keys.includes(key)) { window.storageHistoryWrites++; throw new DOMException('Fixture: no LocalStorage capacity for reports', 'QuotaExceededError'); }
        return set.call(this, key, value);
      };
      window.failDiagnosticReadback = fault === 'readback';
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (key) {
        if (window.failDiagnosticReadback && this.transaction.db.name === 'momohair-local-diagnostics' && this.transaction.mode === 'readonly')
          throw new DOMException('Fixture: could not read back', 'InvalidStateError');
        return get.call(this, key);
      };
    }, fault);
    const page = await context.newPage();
    await page.goto('http://localhost/');
    await page.waitForFunction(() => window.__MOMO_QA_APP__?.authLoading === false);
    return { context, page };
  }
  try {
    const { context, page } = await fixture();
    await page.waitForFunction(() => ['calendar', 'runtime'].every(id => window.__MOMO_QA_APP__.localDiagnosticUsage[id].independentBytes > 0));
    const migrated = await page.evaluate(async () => {
      const app = window.__MOMO_QA_APP__;
      const [calendar, runtime] = await app.localDiagnosticStore('readonly', store => [store.get('calendar'), store.get('runtime')]);
      const oldBytes = ['momo_sync_report', 'momo_runtime_diagnostics'].map((key, index) => new Blob([key, window.diagnosticFixture[index]]).size);
      const rows = app.localDiagnosticSpaceRows;
      const issue = app.syncIssueItems.find(row => row.id === 'review');
      const pricing = app.priceMatchWorkbenchRows.find(row => row.serviceName === '未定價測試');
      app.openOrderFromSyncIssue(issue);
      const openedOrder = app.expandedOrderId;
      app.activeTab = 'safety';
      app.safetyMaintenanceSection = 'maintenance';
      return { oldBytes, rows, calendar, runtime, openedOrder, pricing: pricing?.unmatchedServices,
        oldRemoved: window.diagnosticFixture.every((v, i) => localStorage.getItem(['momo_sync_report', 'momo_runtime_diagnostics'][i]) === null),
        ordersIntact: localStorage.getItem('momo_orders') === window.originalOrders, silentCount: app.syncIssueSummary.backendMissingDescription };
    });
    assert.equal(migrated.oldRemoved, true);
    assert.equal(migrated.ordersIntact, true);
    assert.equal(migrated.openedOrder, 'original-order');
    assert.deepEqual(migrated.pricing, ['未定價測試']);
    assert.equal(migrated.silentCount, 200);
    assert.deepEqual(migrated.rows.map(row => row.legacyBytes), migrated.oldBytes);
    assert.deepEqual(migrated.rows.map(row => row.independentBytes), [migrated.calendar, migrated.runtime].map(row => Buffer.byteLength(JSON.stringify(row))));
    assert.ok(migrated.rows.every(row => row.legacyBytes > 90000 && row.independentBytes < 2000 && row.localBytes < 3000));
    assert.equal(migrated.calendar.data.issues.length, 1);
    assert.equal(migrated.calendar.data.issues[0].rawEvent, undefined);
    assert.equal(migrated.calendar.data.quarantinedEvents, undefined);
    assert.equal(migrated.calendar.data.missingDescriptionEvents, undefined);
    assert.deepEqual(migrated.runtime.data.map(item => item.id), ['real-stall', 'real-crash']);
    const storageDetails = page.locator('.storage-details');
    assert.equal(await storageDetails.getAttribute('open'), null);
    await storageDetails.locator('summary').click();
    await page.getByText('從記帳區移出', { exact: false }).first().waitFor();

    const update = await page.evaluate(async () => {
      const app = window.__MOMO_QA_APP__;
      const before = JSON.stringify(await app.localDiagnosticStore('readonly', store => store.get('runtime')));
      for (let i = 0; i < 100; i++) app.recordRuntimeDiagnostic('sync', i % 2 ? 'ok' : 'info', '例行成功');
      await app.initializeLocalDiagnostics();
      const noRoutineWrite = before === JSON.stringify(await app.localDiagnosticStore('readonly', store => store.get('runtime')));
      const first = app.recordRuntimeDiagnostic('memory', 'warning', '必要記憶體診斷', { heapPercent: 78 });
      const repeat = app.recordRuntimeDiagnostic('memory', 'warning', '必要記憶體診斷', { heapPercent: 79 });
      await app.initializeLocalDiagnostics();
      const runtime = await app.localDiagnosticStore('readonly', store => store.get('runtime'));
      app.fetchCalendarSyncResponse = async () => ({ ok: true, json: async () => ({ orders: [],
        issues: [{ id: 'latest', type: 'invalid_payment', message: '要留下的最新異常', severity: 'error', orderId: 'original-order' }],
        quarantinedEvents: [{ sourceEventId: 'fixture-q', summary: 'not needed' }],
        missingDescriptionEvents: [{ sourceEventId: 'fixture-blank', summary: 'not needed' }] }) });
      app.selectedYear = '2026'; app.selectedMonth = '12';
      const sync = await app.syncFromApi({ silent: true });
      await app.queueLocalDiagnosticRecord('calendar', { syncedAt: '2025-12-06T10:00:00.000Z', period: '2025-12' });
      const calendar = await app.localDiagnosticStore('readonly', store => store.get('calendar'));
      return { noRoutineWrite, repeats: repeat, savedWarning: runtime.data.filter(row => row.id === first.id).length,
        sync, calendar, writes: window.storageHistoryWrites, sameOrders: localStorage.getItem('momo_orders') === window.originalOrders };
    });
    assert.equal(update.noRoutineWrite, true);
    assert.equal(update.repeats, null);
    assert.equal(update.savedWarning, 1);
    assert.equal(update.sync, true);
    assert.equal(update.calendar.data.period, '2026-12');
    assert.equal(update.calendar.data.issues[0].id, 'latest');
    assert.equal(update.writes, 0);
    assert.equal(update.sameOrders, true);

    await page.reload();
    await page.waitForFunction(() => window.__MOMO_QA_APP__?.syncReport?.issues[0]?.id === 'latest'
      && window.__MOMO_QA_APP__?.runtimeDiagnostics.some(row => row.message === '必要記憶體診斷'));
    const bounded = await page.evaluate(async () => {
      const app = window.__MOMO_QA_APP__;
      const now = Date.now();
      const rows = Array.from({ length: 80 }, (_, index) => ({
        id: `sized-${index}`, at: new Date(now - index).toISOString(), category: 'memory', tone: 'error',
        message: `記憶體診斷 ${index}`, meta: { context: '大'.repeat(1000) }
      }));
      await app.queueLocalDiagnosticRecord('runtime', rows);
      const { data } = await app.localDiagnosticStore('readonly', store => store.get('runtime'));
      return { bytes: new Blob([JSON.stringify(data)]).size, count: data.length, newest: data[0].id };
    });
    assert.ok(bounded.bytes <= 48 * 1024 && bounded.count > 1 && bounded.count <= 50);
    assert.equal(bounded.newest, 'sized-0');
    await context.close();

    const failed = await fixture('readback');
    await failed.page.waitForFunction(() => ['calendar', 'runtime'].every(id => window.__MOMO_QA_APP__.localDiagnosticUsage[id].unavailable));
    const retained = await failed.page.evaluate(() => {
      const app = window.__MOMO_QA_APP__;
      return { report: app.syncReport?.issues[0]?.id, runtime: app.runtimeDiagnostics.some(row => row.id === 'real-stall'),
        intact: ['momo_sync_report', 'momo_runtime_diagnostics'].every((key, i) => localStorage.getItem(key) === window.diagnosticFixture[i]),
        orders: localStorage.getItem('momo_orders') === window.originalOrders };
    });
    assert.deepEqual(retained, { report: 'review', runtime: true, intact: true, orders: true });
    await failed.page.evaluate(() => { window.failDiagnosticReadback = false; return window.__MOMO_QA_APP__.initializeLocalDiagnostics(); });
    assert.equal(await failed.page.evaluate(() => localStorage.getItem('momo_sync_report')), null);
    await failed.context.close();

    const corrupt = await fixture('corrupt');
    await corrupt.page.waitForFunction(() => window.__MOMO_QA_APP__?.localDiagnosticUsage.calendar.legacyRetained === true);
    assert.equal(await corrupt.page.evaluate(() => localStorage.getItem('momo_sync_report')), '{not JSON');
    await corrupt.context.close();
    assert.deepEqual(requests, []);
    console.log(`Fixture bytes (legacy -> independent): Calendar ${migrated.oldBytes[0]} -> ${migrated.rows[0].independentBytes}; diagnostics ${migrated.oldBytes[1]} -> ${migrated.rows[1].independentBytes}`);
    console.log('Diagnostic storage: measured migration, real issues, no routine writes, reload, readback failure, and original accounts passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
