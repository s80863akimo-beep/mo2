// Isolated browser test. No real Calendar calls, Supabase writes or user data.
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await engine.launch({ executablePath: browserName === 'chromium' ? process.env.MOMO_CHROMIUM : undefined, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 850 }, serviceWorkers: 'block' });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === 'http://127.0.0.1:8000' && url.pathname === '/api/config') {
        return route.fulfill({ headers: { 'Access-Control-Allow-Origin': 'http://localhost' },
          json: { auth_required: false, calendar_configured: false } });
      }
      if (url.hostname === 'localhost' && (url.pathname === '/' || /^\/(assets|icons)\/[\w.-]+$/.test(url.pathname))) {
        return route.fulfill({ path: path.resolve(__dirname, '..', url.pathname === '/' ? 'index.html' : url.pathname.slice(1)) });
      }
      return route.abort();
    });
    await context.addInitScript(() => {
      if (localStorage.getItem('momo_calendar_storage_fixture')) return;
      localStorage.setItem('momo_calendar_storage_fixture', '1');
      localStorage.setItem('momo_data_schema_version', '4');
      localStorage.setItem('momo_examples_removed_v1', '1');
      localStorage.setItem('momo_orders', JSON.stringify(Array.from({ length: 1846 }, (_, i) => ({
        id: 'existing-' + i, date: '2026-10-02', customerName: '測試舊帳', serviceName: '測試剪髮',
        amount: 600, paymentMethod: '現金'
      }))));
      localStorage.setItem('momo_backup_snapshots', JSON.stringify([{
        id: 'untouched-backup', reason: 'manual', createdAt: '2026-10-02T00:00:00Z',
        payload: { momo_orders: [{ id: 'archived-older-order' }] }
      }]));
    });
    const page = await context.newPage();
    await page.goto('http://localhost/');
    await page.waitForFunction(() => window.__MOMO_QA_APP__?.orders.length === 1846 && window.__MOMO_QA_APP__?.calendarSyncConfigured === false);
    await page.waitForFunction(() => window.__MOMO_QA_APP__?.backupSnapshots.some(row=>row.id==='untouched-backup')
      && !localStorage.getItem('momo_backup_snapshots'));
    await page.evaluate(() => {
      const app = window.__MOMO_QA_APP__;
      app.selectedYear = '2026';
      app.selectedMonth = '11';
      app.cloudLastSync = '2026-11-01T00:00:00Z';
      app.createAutomaticBackup = async () => true;
      window.queueCalls = 0;
      app.queueCloudSync = (_, options) => {
        if (!options?.pendingStored) throw new Error('Queued before durable pending marker');
        window.queueCalls++;
      };
      app.fetchCalendarSyncResponse = async () => ({ ok: true, json: async () => ({ orders: [{
        date:'2026-11-03', customerName:'測試新顧客', serviceName:'剪髮', amount:700, paymentMethod:'現金',
        orderId:'quota-123', sourceEventId:'new-calendar-order'
      }] }) });
      window.failFinalWrite = true;
      window.legacyJournalAttempts = 0;
      const nativeSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === 'momo_restore_in_progress' && (JSON.parse(value).version !== 2 || value.length > 512)) {
          window.legacyJournalAttempts++;
          throw new DOMException('No room for an inline copy of the entire ledger', 'QuotaExceededError');
        }
        if ((key === 'momo_orders' && window.failFinalWrite && value.includes('new-calendar-order')) ||
            ['momo_sync_report', 'momo_sync_error', 'momo_calendar_auto_sync_state'].includes(key)) {
          throw new DOMException('Simulated browser quota', 'QuotaExceededError');
        }
        return nativeSet.call(this, key, value);
      };
      window.savedBefore = Object.fromEntries([
        'momo_orders','momo_customers','momo_prepaidLedger','momo_cloud_pending_write','momo_backup_snapshots'
      ].map(key => [key, localStorage.getItem(key)]));
    });
    const fail = await page.evaluate(async () => {
      const app = window.__MOMO_QA_APP__;
      const result = await app.syncFromApi({ silent: true });
      return { result, same: Object.entries(window.savedBefore).every(([key,value]) => localStorage.getItem(key) === value),
        orders:app.orders.length,error:app.syncError?.title, retry:!!app.calendarSyncRetryTimer,
        journal: localStorage.getItem('momo_restore_in_progress'), queued:window.queueCalls };
    });
    assert.deepEqual(fail, { result:false,same:true,orders:1846,error:'行事曆已讀取，但本機未存入',retry:false,journal:null,queued:0 });
    const saved = await page.evaluate(async () => {
      window.failFinalWrite = false;
      const app = window.__MOMO_QA_APP__;
      const result = await app.syncFromApi({silent:true});
      const firstOrders = localStorage.getItem('momo_orders');
      const again = await app.syncFromApi({silent:true});
      return { result,again,orders:app.orders.length,updatedAmount:app.orders.find(row=>row.orderId==='quota-123')?.amount,
        noRepeatWrite:firstOrders===localStorage.getItem('momo_orders'),pending:JSON.parse(localStorage.getItem('momo_cloud_pending_write')),
        report:app.syncReport?.unchanged,legacyJournalAttempts:window.legacyJournalAttempts,queued:window.queueCalls,
        backupsUnchanged:localStorage.getItem('momo_backup_snapshots')===window.savedBefore.momo_backup_snapshots };
    });
    assert.equal(saved.result,true);
    assert.equal(saved.again,true);
    assert.equal(saved.orders,1847);
    assert.equal(saved.updatedAmount,700);
    assert.equal(saved.noRepeatWrite,true);
    assert.equal(saved.pending.reason,'calendar_sync');
    assert.equal(saved.report,1);
    assert.equal(saved.legacyJournalAttempts,0);
    assert.equal(saved.queued,1);
    assert.equal(saved.backupsUnchanged,true);
    const archiveId = await page.evaluate(async () => {
      const app = window.__MOMO_QA_APP__;
      const archive = await app.prepareCalendarWriteJournal();
      localStorage.setItem('momo_restore_in_progress',JSON.stringify({ version:2,id:archive.id,startedAt:archive.time }));
      localStorage.setItem('momo_orders','[]'); // Simulates an interrupted multi-key commit.
      localStorage.removeItem('momo_cloud_pending_write');
      return archive.id;
    });
    await page.reload();
    await page.waitForFunction(() => window.__MOMO_QA_APP__?.orders.length === 1847);
    const recovered = await page.evaluate(async id => {
      const app = window.__MOMO_QA_APP__;
      const archive = await app.deviceRecoveryStore('readonly',store=>store.get(id));
      await app.refreshLocalBackupSnapshots();
      const backup = app.backupSnapshots.find(row=>row.id==='untouched-backup');
      const payload = await app.readLocalSnapshotPayload(backup);
      return { archive:!!archive, marker:localStorage.getItem('momo_restore_in_progress'),
        pending:JSON.parse(localStorage.getItem('momo_cloud_pending_write'))?.reason, orders:app.orders.length,
        backup:payload.momo_orders[0]?.id };
    },archiveId);
    assert.deepEqual(recovered,{archive:false,marker:null,pending:'calendar_sync',orders:1847,backup:'archived-older-order'});
    console.log('Calendar under storage pressure: rollback, retry, repeat, and interrupted-write recovery passed');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
