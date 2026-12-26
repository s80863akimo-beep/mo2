// Isolated browser test. No real Calendar calls, Supabase writes or user data.
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await engine.launch({ executablePath: browserName === 'chromium' ? process.env.MOMO_CHROMIUM : undefined, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 850 }, serviceWorkers: 'block' });
    const owner = 'fixture-calendar-owner';
    const event = (id, extra = {}) => ({date:'2026-11-03', customerName:'測試既有客 ABC123', serviceName:'剪髮',
      amount:800,paymentMethod:'現金',orderId:id,sourceEventId:`event-${id}`,...extra});
    const cloudOrder = (id, extra = {}) => ({id:`gcal_event-${id}`, owner_id:owner, order_date:'2026-11-03',
      amount:650, payment_method:'現金',service_name:'剪髮',source:'google_calendar',sync_status:'active',
      source_event_id:`event-${id}`,external_order_id:id,version:4,...extra});
    const cloudOrders = [cloudOrder('UNCHANGED'),cloudOrder('CANCEL'),cloudOrder('CLEARED'),cloudOrder('DUPLICATE')];
    const cloudCustomers = [{id:'fixture-customer',name:'測試既有客',gender:'女',owner_id:owner}];
    const successfulWrites = [];
    let calendarReads=0, postAttempts=0, injectRace=true;
    let preserveExistingCalendarOrders=false;
    let freshOrders=[event('NEW'),event('quota-123',{sourceEventId:'new-calendar-order',customerName:'測試新顧客',amount:700}),
      event('RACING'),event('duplicate',{sourceEventId:'second-copy-of-existing'}), event('UNCHANGED'),
      event('LOCKED',{date:'2026-11-01'}), event('PREPAID',{paymentMethod:'儲值扣款'})];
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      const request=route.request();
      if (url.origin==='http://localhost' && url.pathname==='/api/sync') {
        assert.equal(request.method(),'POST');
        assert.equal(request.postDataJSON().calendarSourceGuard,1);
        assert.equal(request.headers().authorization,'Bearer fixture-token');
        assert.equal(url.searchParams.get('month'),'11');
        calendarReads++;
        return route.fulfill({json:{orders:freshOrders,preserveExistingCalendarOrders,
          cancelledEventIds:['event-CANCEL'],missingDescriptionEvents:[{sourceEventId:'event-CLEARED'}]}});
      }
      if (url.origin==='http://localhost' && url.pathname.startsWith('/fixture-supabase/rest/v1/')) {
        assert.equal(request.headers().authorization,'Bearer fixture-token');
        const table=url.pathname.split('/').at(-1);
        if(request.method()==='GET') {
          assert.equal(url.searchParams.get('owner_id'),'eq.'+owner);
          const rows={orders:cloudOrders,customers:cloudCustomers,closeouts:[{closeout_date:'2026-11-01'}],
            expenses:[],inventory:[],crm_profiles:[],prepaid_ledger:[],service_configs:[],fixed_expense_settings:[],momo_cloud_sync_markers:[]}[table];
          assert.ok(rows,`Unexpected cloud read ${table}`);
          return route.fulfill({json:rows.slice(Number(url.searchParams.get('offset'))||0)});
        }
        assert.equal(request.method(),'POST');
        assert.equal(table,'orders');
        assert.equal(url.searchParams.get('on_conflict'),'id');
        assert.match(request.headers().prefer,/ignore-duplicates,return=representation/);
        const batch=request.postDataJSON();
        assert.ok(batch.every(row=>row.owner_id===owner&&row.source==='google_calendar'&&row.version===1));
        postAttempts++;
        if (batch.some(row=>row.external_order_id==='RACING')) {
          if (injectRace) {
            injectRace=false;
            cloudOrders.push(cloudOrder('RACING',{id:'won-on-desktop',source_event_id:'different-calendar-event'}));
          }
          return route.fulfill({status:409,json:{code:'23505'}});
        }
        cloudOrders.push(...batch);
        successfulWrites.push(...batch);
        return route.fulfill({json:batch});
      }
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
      Object.defineProperty(window, '__MOMO_QA_APP__', { configurable:true, set(app) { app.manualCloudMode=false; Object.defineProperty(window, '__MOMO_QA_APP__', {value:app, configurable:true}); } });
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

    const state = await page.evaluate(async owner=>{
      const app=window.__MOMO_QA_APP__;
      Object.assign(app,{selectedYear:'2026',selectedMonth:'11',apiBaseUrl:location.origin,
        authUser:{id:owner},authSession:{access_token:'fixture-token'},
        authConfig:{configured:true,required:true,supabaseUrl:location.origin+'/fixture-supabase'},
        cloudLastSync:'2026-11-01T00:00:00Z',cloudReady:false,cloudStatus:'receive_review',online:true});
      // The price and the pending flag were already on this phone before the fix.
      const pending=JSON.parse(localStorage.getItem('momo_cloud_pending_write'));
      pending.ownerId=owner;
      localStorage.setItem('momo_cloud_pending_write',JSON.stringify(pending));
      localStorage.setItem(app.cloudMigrationKey(),'1');
      app.cloudPendingWrite=pending;
      app.setCloudReceiveReview({orders:[],expenses:[],customers:[]},{uploaded:false,conflicts:[]});
      window.beforeCalendarRows=JSON.stringify(app.orders);
      window.beforeCalendarOther=Object.fromEntries(['momo_cloud_pending_write','momo_prepaidLedger','momo_customers','momo_expenses','momo_inventory']
        .map(key=>[key,localStorage.getItem(key)]));
      return {ready: app.canAppendCalendarWhileReviewing(owner), pending:app.cloudPendingWrite.reason};
    },owner);
    assert.deepEqual(state,{ready:true,pending:'calendar_sync'});
    await page.locator('.mobile-sync-button').click();
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.syncReport?.cloudAppendOnly && !window.__MOMO_QA_APP__.syncing);
    const limited = await page.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      return {report:JSON.parse(JSON.stringify(app.syncReport)), original:JSON.stringify(app.orders.slice(0,1847))===window.beforeCalendarRows,
        other:Object.entries(window.beforeCalendarOther).every(([key,val])=>localStorage.getItem(key)===val),
        preview:app.cloudReceiveReview.allOrders.map(row=>row.id),count:app.orders.length,pending:!!app.cloudPendingWrite};
    });
    assert.equal(limited.report.cloudConfirmed,2);
    assert.equal(limited.report.cloudAppendOnly,true);
    assert.equal(limited.report.updated,0);
    assert.equal(limited.report.cancelled,0);
    assert.ok(limited.report.cloudDeferred>=5);
    assert.equal(limited.report.issues.find(row=>row.type==='booked_description_cleared').sourceEventId,'event-CLEARED');
    assert.equal(limited.original&&limited.other&&limited.pending,true);
    assert.ok(limited.preview.includes('gcal_event-NEW'));
    assert.equal(limited.count,1847,'a cloud-only customer profile must not replace local customer or order records');
    assert.deepEqual(successfulWrites.map(row=>[row.external_order_id,row.amount,row.customer_id]),[['NEW',800,'fixture-customer'],['quota-123',700,null]]);
    assert.equal(cloudOrders.find(row=>row.external_order_id==='UNCHANGED').amount,650);
    assert.equal(cloudOrders.find(row=>row.external_order_id==='CANCEL').sync_status,'active');
    assert.equal(cloudOrders.filter(row=>row.external_order_id==='RACING').length,1);
    const previousAttempts=postAttempts;
    const again=await page.evaluate(()=>window.__MOMO_QA_APP__.syncFromApi({silent:true}));
    assert.equal(again,true);
    assert.equal(postAttempts,previousAttempts,'rerunning Calendar must not send the same IDs again');

    freshOrders=[event('DISPLAY',{customerName:'只有稱號，不新建顧客'})];
    const appended=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      const result=await app.syncFromApi({silent:true});
      return {result, model:app.orders.find(row=>row.orderId==='DISPLAY')?.customerName,
        saved:JSON.parse(localStorage.getItem('momo_orders')).some(row=>row.orderId==='DISPLAY'),
        other:Object.entries(window.beforeCalendarOther).every(([key,val])=>localStorage.getItem(key)===val)};
    });
    assert.deepEqual(appended,{result:true,model:'只有稱號，不新建顧客',saved:true,other:true});
    assert.deepEqual(successfulWrites.at(-1).customer_id,null);
    freshOrders=[event('UNVERIFIED')];
    await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      localStorage.removeItem(app.cloudMigrationKey());
      const savedAt=app.calendarAutoSyncState.lastSavedAt;
      if(!await app.syncFromApi({silent:true}) || !app.syncReport.cloudAppendUnavailable) throw Error('Unverified device should read only');
      if(app.headerSyncLabel!=='已讀取' || app.calendarAutoSyncState.lastSavedAt!==savedAt ||
        !app.calendarAutoSyncMessage.includes('未寫入')) throw Error('Reading alone must not claim a local save');
    });
    assert.equal(successfulWrites.length,3);
    assert.equal(calendarReads,4);
    preserveExistingCalendarOrders=true;
    freshOrders=[event('LOCALFIRST',{customerName:'等上傳的稱號'}),
      event('unchanged',{sourceEventId:'new-calendar-same-booking',amount:650}),
      event('duplicate',{sourceEventId:'new-calendar-edited-booking',amount:2200})];
    await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      app.manualCloudMode=true;
      localStorage.setItem(app.cloudMigrationKey(),'1');
      if(!await app.syncFromApi({silent:true}) || app.syncReport.localAppended!==1 || !app.cloudPendingWrite)
        throw Error('Calendar should only stage a local order: '+JSON.stringify({report:app.syncReport,error:app.syncError?.title,message:app.syncError?.message,detail:app.syncError?.detail,review:!!app.cloudReceiveReview}));
      if(!app.calendarAutoSyncMessage.includes('已存本機，待上傳') || !app.calendarAutoSyncMessage.includes('新增 1 筆'))
        throw Error('Expected a local-only calendar receipt');
      if(app.syncReport.addedAmount!==800 || !app.calendarReceipt.includes('NT$ 800'))
        throw Error('Receipt total must exclude unchanged and deferred orders');
      if(app.syncReport.unchanged!==2 || app.syncReport.issues.filter(i=>i.type==='calendar_source_difference').length!==1)
        throw Error('During upload review, preserve orders from the previous source and report only real differences');
      await app.retryDeviceCloudSync();
    });
    assert.equal(successfulWrites.length,3,'Neither Calendar nor a background retry may write business data');
    await page.evaluate(()=>window.__MOMO_QA_APP__.uploadDeviceChanges());
    assert.equal(successfulWrites.at(-1).external_order_id,'LOCALFIRST');
    assert.equal(successfulWrites.length,4);

    // Ordinary sync must scope reconciliation to changed rows. An existing
    // unbalanced prepaid record is not an invitation to repair prior history.
    freshOrders=[
      event('OLDER',{sourceEventId:'new-calendar-prior',customerName:'不同顧客',amount:2200}),
      event('NEWPREPAID',{customerId:'prior-account',paymentMethod:'儲值扣款',amount:200})
    ];
    const protectedBooks = await page.evaluate(async prior => {
      const app=window.__MOMO_QA_APP__;
      Object.assign(app,{cloudConflict:null,cloudReceiveReview:null,cloudPendingWrite:null,
        orders:[prior],customers:[{id:'prior-account',name:'測試既有客',gender:'女'}],
        prepaidLedger:[{id:'old-debit',date:prior.date,customerId:prior.customerId,sourceOrderId:prior.id,
          signedAmount:-600,kind:'debit',bucket:'debit'}]});
      for (const key of ['orders','customers','prepaidLedger']) localStorage.setItem('momo_'+key,JSON.stringify(app[key]));
      const before=JSON.stringify([app.orders[0],app.customers,app.prepaidLedger[0]]);
      if (!await app.syncFromApi({silent:true})) throw Error(app.syncError?.message);
      const result={newCount:app.syncReport.merged,kept:app.syncReport.unchanged,changes:app.syncReport.updated,
        same:before===JSON.stringify([app.orders[0],app.customers,app.prepaidLedger[0]]),
        ledger:app.prepaidLedger.map(e=>[e.sourceOrderId,e.signedAmount]).sort()};
      const stored=localStorage.getItem('momo_orders');
      if (!await app.syncFromApi({silent:true})) throw Error(app.syncError?.message);
      result.noRepeat=stored===localStorage.getItem('momo_orders') && app.prepaidLedger.length===2;
      return result;
    },event('OLDER',{id:'prior-order',customerId:'prior-account',paymentMethod:'儲值扣款',
      source:'google_calendar',syncStatus:'active'}));
    assert.deepEqual(protectedBooks,{newCount:1,kept:1,changes:0,same:true,
      ledger:[['gcal_event-NEWPREPAID',-200],['prior-order',-600]],noRepeat:true});
    assert.equal(successfulWrites.length,4);
    // The chosen month must survive a slow response and a change of view.
    for(const width of [390,1280]){
      await page.setViewportSize({width,height:850});
      await page.evaluate(()=>{
        const app=window.__MOMO_QA_APP__;
        Object.assign(app,{activeTab:'report',reportViewMode:'annual',selectedYear:'2026',selectedMonth:'10',
          cloudPendingWrite:null,cloudReceiveReview:null,cloudConflict:null});
        app.closeToast();
        window.calendarQuery=null;
        app.fetchCalendarSyncResponse=(_,query)=>new Promise(resolve=>{
          window.calendarQuery=query;
          window.finishCalendar=()=>resolve({ok:true,json:async()=>({orders:[],preserveExistingCalendarOrders:true})});
        });
      });
      await page.locator('.momo-sync-button:visible').click();
      const picker=page.getByRole('dialog',{name:/2026 年 · 選擇抓取月份/});
      await picker.waitFor();
      assert.equal(await page.evaluate(()=>window.calendarQuery),null);
      await picker.getByRole('button',{name:'11 月',exact:true}).click();
      const receipt=await page.evaluate(async()=>{
        const app=window.__MOMO_QA_APP__;
        const before=app.calendarAutoSyncState.lastSavedAt;
        app.selectedMonth='12';
        app.selectedYear='2027';
        app.reportViewMode='monthly';
        window.finishCalendar();
        await app._calendarSyncPromise;
        return [window.calendarQuery,app.syncReport.period,app.calendarAutoSyncState.period,
          app.calendarAutoSyncState.lastSavedAt===before,app.toast.message];
      });
      assert.deepEqual(receipt.slice(0,4),['?year=2026&month=11','2026-11','2026-11',true]);
      assert.match(receipt[4],/2026 年 11 月行事曆已讀取，本機未變動\n新增 0 筆 · 更新 0 筆 · 待確認 0 筆/);
      await page.evaluate(()=>{
        const app=window.__MOMO_QA_APP__;
        app.closeToast();
        Object.assign(app,{activeTab:'safety',cloudStatus:'error',
          manualUploadReceipt:{owner:app.authUser.id,at:'2026-11-01T10:00:00Z',count:2}});
      });
      const overview=page.locator('.safety-overview-panel');
      await overview.getByText('雲端同步失敗，本機資料保留',{exact:true}).waitFor();
      await overview.getByText(/上次上傳成功.*雲端確認 2 筆/).waitFor();
      assert.equal(await overview.getByRole('button',{name:'上傳',exact:true}).count(),0);
      assert.equal(await overview.getByText('已上傳',{exact:true}).count(),0);
    }
    assert.equal(successfulWrites.length,4);
    console.log('Calendar sync: storage rollback, real isolated uploads during review, Order ID dedupe and protected rows passed in '+browserName);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
