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
  const emptyTables = {customers:[], expenses:[], orders:[], inventory:[], prepaid_ledger:[], crm_profiles:[], closeouts:[], service_configs:[]};
  const localExpense = {id:'expense-1', owner_id:'owner', amount:250};
  const cloud = {...emptyTables, expenses:[localExpense, {id:'expense-2', owner_id:'owner', amount:400}]};
  const cloudStorage = {getItem:()=>null, setItem:()=>assert.fail('Unexpected storage write')};
  const cloudContext = {
    ...emptyTables, expenses:[localExpense], authUser:{id:'owner'}, authSession:{access_token:'fixture'},
    closeoutRecords:{}, crmNotes:{}, crmFormulas:{}, prepaidLedger:[],
    cloudRowKey:(_, row)=>row.id, cloudFingerprint:appMethod('cloudFingerprint'),
    cloudSnapshotHasData:appMethod('cloudSnapshotHasData'), setCloudReceiveReview:appMethod('setCloudReceiveReview'),
    buildCloudPayloads:()=>({...emptyTables, expenses:[localExpense]}), hasMeaningfulLocalData:()=>true,
    canReceiveExistingCloud:appMethod('canReceiveExistingCloud'),
    findCloudReceiveConflict:appMethod('findCloudReceiveConflict',{localStorage:cloudStorage}),
    comparableCloudRow:appMethod('comparableCloudRow'),
    makeVersionConflict:appMethod('makeVersionConflict'),
    versionedTableConfigs:appMethod('versionedTableConfigs'),
    cloudMigrationKey:()=> 'marker', applyCloudSnapshot:()=>assert.fail('Must not overwrite local data'),
    recordCloudSyncFailure:(_, error)=>{throw error;}, upsertCloudRows:async()=>assert.fail('Must not overwrite cloud data'),
    fetchCloudSnapshot:async()=>cloud, initializeCloudData:appMethod('initializeCloudData',{localStorage:cloudStorage}),
    scheduleCloudBackupWork:()=>{}
  };
  assert.equal(cloudContext.canReceiveExistingCloud(cloud),true);
  const changed = {...cloud, expenses:[{...localExpense,amount:999}]};
  assert.equal(cloudContext.findCloudReceiveConflict(changed).key, 'expense-1');
  assert.equal(cloudContext.findCloudReceiveConflict(changed, true), null);
  assert.equal(cloudContext.findCloudReceiveConflict({...cloud,expenses:[]}, true).operation, 'local_only');
  await cloudContext.initializeCloudData(changed);
  assert.equal(cloudContext.cloudStatus,'receive_review');
  assert.equal(cloudContext.cloudMigrationNeeded,false);
  assert.equal(cloudContext.expenses[0].amount,250);
  assert.equal(cloudContext.cloudReceiveReview.expenses[0].amount,999);
  cloudContext.cloudPendingWrite = {};
  assert.equal(cloudContext.canReceiveExistingCloud(cloud),false);
  cloudContext.fetchCloudSnapshot = async()=>changed;
  assert.equal(await appMethod('pushCloudSnapshot',{localStorage:cloudStorage}).call(cloudContext,true),false);
  assert.equal(cloudContext.cloudSyncInFlight,false);
  const cloudOrders = Array.from({length:24}, (_, i) => ({id:'cloud-'+i, order_date:'2026-01-04', service_name:'剪髮', amount:600}));
  const snapshot = {...cloud, orders:[...cloudOrders, {id:'other', order_date:'2025-12-01'}, {id:'cancelled', order_date:'2026-01-04', sync_status:'cancelled'}]};
  cloudContext.fetchCloudSnapshot = async()=>snapshot;
  assert.equal(await appMethod('refreshCloudOrdersView').call(cloudContext),true);
  assert.equal(cloudContext.cloudReceiveReview.orders.length,16);
  assert.equal(appMethod('cloudOrdersForPeriod').call({...cloudContext, cloudOrdersPeriod:'2026-01-'}).length,24);
  assert.equal(cloudContext.orders.length,0);
  const casCalls = [];
  const savedReviews = [];
  const writtenCloudRow = {...localExpense,amount:400,version:4};
  const casSnapshot = {...emptyTables, expenses:[writtenCloudRow, {id:'unrelated',amount:10}]};
  const resolver = {
    ...cloudContext, cloudReceiveReview:{}, fetchCloudSnapshot:async()=>casSnapshot,
    canResolveCloudConflict:appMethod('canResolveCloudConflict'),
    clearQueuedCloudSync(){}, generateStableId:()=> 'fixture', showToast(){}, isDateLocked:()=>false,
    editableCloudBody:appMethod('editableCloudBody'),
    async archiveCloudReview(id, json) { assert.match(id,/^momo_cloud_review_owner_/); assert.match(json,/"amount":400/); savedReviews.push(id); },
    cloudRequest:async (table, opt)=>{casCalls.push([table,opt]); return [{...localExpense,version:5}];},
    initializeCloudData:async()=>{}
  };
  const resolve = appMethod('resolveSingleCloudConflict',{CLOUD_REVIEW_PREFIX:'momo_cloud_review_'});
  const conflict = resolver.makeVersionConflict('expenses', localExpense, writtenCloudRow, 'review').conflict;
  assert.equal(await resolve.call(resolver, conflict, 'local'),true);
  assert.equal(casCalls.length,1);
  assert.equal(casCalls[0][1].method,'PATCH');
  assert.equal(savedReviews.length,1);
  assert.match(casCalls[0][1].query,/owner_id=eq.owner&version=eq.4&id=eq.expense-1/);
  assert.equal(casCalls[0][1].body.amount,250);
  assert.equal(await resolve.call(resolver,{...conflict,cloudRow:{...writtenCloudRow,version:3}},'local'),false);
  assert.equal(casCalls.length,1);
  assert.equal(await resolve.call(resolver,{...conflict,operation:'delete'},'local'),false);
  const singlePull = {
    customers:[],orders:[{id:'must-stay'}],expenses:[{id:'expense-1',amount:250},{id:'other-local',amount:800}],
    prepaidLedger:[], inventory:[], crmNotes:{}, crmFormulas:{}, closeoutRecords:{}, servicesConfig:[],
    cloudPrepaidLocalRow:appMethod('cloudPrepaidLocalRow'),
    pendingRowDeletionIds:()=>new Set(),
    cloudExpenseLocalRow:appMethod('cloudExpenseLocalRow',{MomoCore:require('../assets/momo-core.js')}),
    buildBusinessStorageEntries(){return [['expenses', JSON.stringify(this.expenses)]];},
    captureCloudBaseline:()=>assert.fail('Single pull must not reset the baseline')
  };
  const apply = appMethod('applyCloudSnapshot',{localStorage:cloudStorage,MomoCore:require('../assets/momo-core.js')});
  apply.call(singlePull, casSnapshot, {only:conflict, commit(entries){assert.match(entries[0][1],/"amount":400/);}});
  assert.equal(singlePull.expenses[0].amount,400);
  assert.equal(singlePull.expenses[1].amount,800);
  assert.equal(singlePull.orders[0].id,'must-stay');
  const production = 'https://mo2-z7d1.onrender.com';
  const configCalls = [];
  const login = {
    authLoading:false, authConfig:{configured:false},
    authForm:{email:'fixture@example.com',password:'fixture'},
    fetchWithTimeout:async (url, options, deadline) => {
      if (url.endsWith('/api/config')) {
        configCalls.push([url, options.cache, deadline]);
        if (configCalls.length === 1) throw new DOMException('Timeout', 'AbortError');
        return {ok:true,json:async()=>({auth_configured:true, auth_required:true, supabase_url:'https://project.example'})};
      }
      assert.match(url,/grant_type=password$/);
      return {ok:true,json:async()=>({access_token:'fixture-token'})};
    },
    recordRuntimeDiagnostic(){}, supabaseHeaders:()=>({}), initializeCloudData:async()=>{},
    persistAuthSession(session){ this.authSession = session; },
    scheduleInitialCalendarAutoSync(){}, showToast(){}
  };
  login.loadLoginConfig = appMethod('loadLoginConfig', {window:{location:{origin:production}}});
  await appMethod('initAuth').call(login);
  assert.equal(login.authLoading,false);
  assert.match(login.authError,/重新連線/);
  await appMethod('signInWithSupabase').call(login);
  assert.equal(login.authSession.access_token,'fixture-token');
  assert.equal(login.authLoading,false);
  assert.equal(login.authForm.password,'');
  assert.deepEqual(configCalls, [[production+'/api/config','no-store',25000],[production+'/api/config','no-store',25000]]);
  const offlineLogin = {
    ...login, authConfig:{configured:false}, authForm:{email:'fixture@example.com',password:'retry-me'},
    authSession:{refresh_token:'existing-session'}, showAuthSheet:true,
    loadLoginConfig:async()=>false, fetchWithTimeout:async()=>assert.fail('Password request without a verified configuration')
  };
  await appMethod('signInWithSupabase').call(offlineLogin);
  assert.equal(offlineLogin.authLoading,false);
  assert.equal(offlineLogin.showAuthSheet,true);
  assert.equal(offlineLogin.authSession.refresh_token,'existing-session');
  const date = '2026-01-03';
  const visit = (customerName, more = {}) => ({customerName, date, paymentMethod:'現金', ...more});
  const MomoCore = require('../assets/momo-core.js');
  const ctxVisits = {reportSettlementPrefix:'2026-01',
    customerTitleGroups:MomoCore.buildCustomerTitleGroups([{name:'小美 ABC123',id:'main'},{name:'小美 (XY7890)',id:'second'}]),
    accountingOrders:[visit('小美',{customerId:'old'}), visit('小美ABC123',{paymentMethod:'轉帳'}),
      visit('小美',{customerId:'main',paymentMethod:'儲值扣款'}), visit('小王'), visit('小王'),
      visit('取消',{syncStatus:'cancelled'}), visit('只儲值',{paymentMethod:'儲值進帳'}),
      visit('上月',{date:'2025-12-31'}), visit('更正',{correctionSlip:true})],
    isOrderActive:o=>o.syncStatus!=='cancelled', isBlockedSlot:()=>false, isCorrectionSlip:o=>o.correctionSlip,
    normalizeCustomerName:s=>s.trim(), resolveMergedCustomerId:id=>id==='old'?'main':id,
    monthlySettlementDailyRows:[], ordersForSettlementPeriod:appMethod('ordersForSettlementPeriod'),
    customerDisplayGroup:appMethod('customerDisplayGroup',{MomoCore}),
    summarizeSettlementAttendance:appMethod('summarizeSettlementAttendance',{MomoCore})};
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
  const recent = appMethod('homeRecentEntries');
  const makeEntry = (id, date, calendarStart) => ({id,date,calendarStart,customerName:'測試'});
  const entries = [makeEntry('old','2026-01-01'), makeEntry('before','2026-01-03','2026-01-03T09:00:00+08:00'),
    makeEntry('after','2026-01-03','2026-01-03T15:00:00+08:00'), makeEntry('last','2026-01-04')];
  assert.equal(recent.call({accountingOrders:[...entries,makeEntry('future','2026-02-01')],cloudOrdersPeriod:'2026-01-', isBlockedSlot:()=>false}).map(row=>row.id).join(','),'last,after,before');
  assert.equal(entries[0].id,'old');
  const home = appMethod('homeMonthSummary').call({
    ...ctxVisits, activeTab:'dashboard', selectedYear:'2026', selectedMonth:'01',
    homeCurrentPeriod:appMethod('homeCurrentPeriod'),
    expensesForSettlementPeriod:()=>[],
    settlementRowsForPeriod:(prefix, rows)=>{
      assert.equal(prefix,'2026-01');
      assert.equal(rows.some(row=>row.customerName==='上月'),false);
      return [{source:'snapshot',date,serviceRevenue:3600,serviceOrdersCount:5}];
    }
  });
  assert.equal(home.revenue,3600);
  assert.equal(home.count,5);
  assert.equal(home.attendance.count,2);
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
    measureLocalStorage:()=>({totalBytes:0,businessBytes:0,legacyBytes:0}),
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
  const cloudPages = { authUser:{id:'fixture-owner'}, versionedTableConfigs:appMethod('versionedTableConfigs') };
  await assert.rejects(fetchRows.call({ ...cloudPages, cloudRequest: async () => { calls++; return fullPage; } }, 'orders'), /分頁重複/);
  assert.equal(calls, 2);
  const paginatedOrders = Array.from({ length: 1846 }, (_, id) => ({ id: 'o' + String(id).padStart(4, '0') }));
  const offsets = [];
  const result = await fetchRows.call({ ...cloudPages, cloudRequest: async (_, { query }) => {
    const params = new URLSearchParams(query);
    assert.equal(params.get('order'), 'id.asc');
    assert.equal(params.get('owner_id'), 'eq.fixture-owner');
    const offset = Number(params.get('offset'));
    offsets.push(offset);
    return paginatedOrders.slice(offset, offset + 500);
  } }, 'orders');
  assert.deepEqual(offsets, [0, 500, 1000, 1500, 1846]);
  assert.equal(result.length, 1846);
  assert.equal(result.at(-1).id, 'o1845');
  console.log('memory guard tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
