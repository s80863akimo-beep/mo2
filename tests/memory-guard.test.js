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
  const date = '2026-01-03';
  const visit = (customerName, more = {}) => ({customerName, date, paymentMethod:'現金', ...more});
  const ctxVisits = {reportSettlementPrefix:'2026-01', activeCustomers:[{name:'小美',id:'main'}],
    accountingOrders:[visit('小美',{customerId:'old'}), visit('小美',{paymentMethod:'轉帳'}),
      visit('小美',{customerId:'main',paymentMethod:'儲值扣款'}), visit('小王'), visit('小王'),
      visit('取消',{syncStatus:'cancelled'}), visit('只儲值',{paymentMethod:'儲值進帳'}),
      visit('上月',{date:'2025-12-31'}), visit('更正',{correctionSlip:true})],
    isOrderActive:o=>o.syncStatus!=='cancelled', isBlockedSlot:()=>false, isCorrectionSlip:o=>o.correctionSlip,
    normalizeCustomerName:s=>s.trim(), resolveMergedCustomerId:id=>id==='old'?'main':id,
    monthlySettlementDailyRows:[]};
  ctxVisits.settlementOrders = appMethod('settlementOrders').call(ctxVisits);
  ctxVisits.settlementServiceOrders = appMethod('settlementServiceOrders').call(ctxVisits);
  assert.equal(ctxVisits.settlementServiceOrders.length,5);
  const attendance = appMethod('settlementAttendance');
  assert.equal(attendance.call(ctxVisits).label,'來自 2 位顧客');
  ctxVisits.monthlySettlementDailyRows = [{source:'snapshot',date,serviceOrdersCount:8}];
  assert.match(attendance.call(ctxVisits).note,/人數依現有明細/);
  ctxVisits.settlementServiceOrders.push(visit('未知顧客'));
  assert.equal(attendance.call(ctxVisits).count,2);
  assert.match(attendance.call(ctxVisits).note,/1 筆無法辨識/);
  const reportStatus = appMethod('monthlyReportCompleteness');
  const month = {monthlySettlementSummary:{businessDays:3, serviceRevenue:2200, expenses:400, snapshotDays:0},
    syncIssueSummary:{}, monthlyPrepaidReconciliation:{balanced:true, closingBalance:0}, formatNumber:String};
  assert.equal(reportStatus.call(month).ready,true);
  month.monthlySettlementSummary.expenses = 0;
  assert.equal(reportStatus.call(month).ready,false);
  month.monthlySettlementSummary = {businessDays:0, serviceRevenue:0, expenses:0};
  assert.equal(reportStatus.call(month).label,'尚無資料');
  const syncLine = appMethod('safetySyncLine');
  assert.equal(syncLine.call({online:true, cloudSyncInFlight:true}), '正在同步到雲端');
  assert.match(syncLine.call({cloudSyncInFlight:true, cloudConflict:true}), /衝突/);
  const safetyReport = appMethod('buildDataSafetyReport');
  const safety = {hasMeaningfulLocalData:()=>true, runIntegrityCheck:()=>({status:'ok'}),
    backupReminder:{}, cloudBackupHealth:{issues:[]}, cloudReady:true, cloudPendingWrite:{}, cloudSyncInFlight:true,
    hasLocalVersionedChanges:()=>true};
  assert.equal(safetyReport.call(safety).warningCount,0);
  safety.cloudSyncInFlight = false;
  assert.equal(safetyReport.call(safety).issues[0].code,'cloud_upload_waiting');
  safety.cloudStatus = 'conflict';
  assert.equal(safetyReport.call(safety).errorCount,1);
  assert.equal(safetyReport.call(safety).warningCount,0);
  assert.equal(backupTime('2026-12-02T17:44:24Z'), '2026-12-03 01:44:24');
  assert.equal(backupTime(null, '2026-12-02'), '2026-12-02（未記錄時間）');
  const duplicate = { type:'duplicate_order_id', severity:'warning', orderId:'sample' };
  const history = appMethod('syncIssueItems').call({syncReport:{issues:[duplicate],diagnostics:{duplicates:1}}, cloudBackupHealth:{issues:[]}});
  assert.equal(history.length, 1);
  const correction = appMethod('allDataCorrectionItems', {MomoCore: require('../assets/momo-core.js')});
  assert.equal(correction.call({syncIssueItems:history, collectOperationalIssues:()=>[], priceMatchWorkbenchRows:[]}).length, 0);
  const cache = new Map();
  const localStorage = { getItem:k => cache.get(k), setItem:(k,v) => cache.set(k,v) };
  const review = appMethod('setCorrectionReviewed', {localStorage, safeParse:(v,f) => v ? JSON.parse(v) : f});
  const item = {key:'duplicate|order:sample', severity:'warning', message:'duplicate', amount:500};
  const ctx = {authUser:{id:'A'}, correctionReviews:{}, correctionReviewKey:appMethod('correctionReviewKey'),
    correctionReviewSignature:appMethod('correctionReviewSignature'), isCorrectionReviewed:appMethod('isCorrectionReviewed'),
    allDataCorrectionItems:[item], showToast() {}};
  review.call(ctx,item,true);
  ctx.correctionReviews = JSON.parse(cache.get('momohair.review-marks.v1'));
  assert.equal(appMethod('dataCorrectionItems').call(ctx).length,0);
  assert.equal(ctx.isCorrectionReviewed({...item, amount:600}),false);
  ctx.authUser.id = 'B';
  assert.equal(ctx.isCorrectionReviewed(item),false);
  ctx.authUser.id = 'A';
  review.call(ctx,item,false);
  assert.equal(appMethod('dataCorrectionItems').call(ctx).length,1);
  assert.deepEqual([...cache.keys()], ['momohair.review-marks.v1']);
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
