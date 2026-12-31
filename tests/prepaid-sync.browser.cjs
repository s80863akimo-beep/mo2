// Two isolated devices share only a mocked cloud response. Real network writes are blocked.
const assert = require('node:assert/strict');
const path = require('node:path');
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];

const first = {
  id:'credit-1', owner_id:'test-owner', customer_id:'customer-1', customer_name_snapshot:'測試顧客',
  signed_amount:500, kind:'topup', bucket:'topup', effective_date:'2026-11-01',
  source_order_id:null, service_name:null, payment_method:null, note:'',
  reversal_of_entry_id:null, transfer_group_id:null, system_managed:false, created_at:'2026-11-01T01:00:00Z'
};
const reversal = { ...first, id:'reversal-1', signed_amount:-500, kind:'reversal',
  effective_date:'2026-11-02', reversal_of_entry_id:first.id, created_at:'2026-11-02T01:00:00Z' };
const revisions = ['00000000-0000-4000-a000-000000000001','00000000-0000-4000-a000-000000000002'];

async function device(browser, viewport) {
  const context = await browser.newContext({ viewport, serviceWorkers:'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === 'http://127.0.0.1:8000' && url.pathname === '/api/config') {
      return route.fulfill({ headers:{'Access-Control-Allow-Origin':'http://localhost'},
        json:{auth_required:false,calendar_configured:false} });
    }
    if (url.hostname === 'localhost' && (url.pathname === '/' || /^\/(assets|icons)\/[\w.-]+$/.test(url.pathname)))
      return route.fulfill({path:path.resolve(__dirname,'..',url.pathname === '/' ? 'index.html' : url.pathname.slice(1))});
    return route.abort();
  });
  const page = await context.newPage();
  await page.goto('http://localhost/');
  await page.waitForFunction(() => window.__MOMO_QA_APP__?.calendarSyncConfigured === false);
  await page.evaluate(({initial,revision}) => {
    const app = window.__MOMO_QA_APP__;
    app.authUser = {id:'test-owner'};
    app.authSession = {access_token:'test-only'};
    app.customers = [{id:'customer-1',name:'測試顧客',gender:'女',version:1,createdAt:initial.created_at,updatedAt:initial.created_at}];
    app.orders = [{id:'unchanged-order',customerId:'customer-1',customerName:'測試顧客',date:'2026-11-01',
      serviceName:'剪髮',amount:600,paymentMethod:'現金',version:1}];
    app.prepaidLedger = [app.cloudPrepaidLocalRow(initial)];
    app.cloudReady = true;
    app.cloudStatus = 'synced';
    window.fixtureCloud = app.buildCloudPayloads();
    app.captureCloudBaseline(window.fixtureCloud);
    window.fixtureCloud.prepaid_ledger = [initial];
    for (const [key,value] of app.buildBusinessStorageEntries()) {
      if (value !== null) localStorage.setItem(key,value);
    }
    window.initialOrders = localStorage.getItem('momo_orders');
    window.initialCustomers = localStorage.getItem('momo_customers');
    window.attemptedCloudWrites = [];
    window.cloudReads = [];
    window.marker = [{owner_id:'test-owner',table_name:'prepaid_ledger',revision}];
    window.syncToasts = [];
    app.showToast = (...args) => window.syncToasts.push(args);
    app.cloudRequest = async (table, options={}) => {
      if (options.method && options.method !== 'GET') {
        window.attemptedCloudWrites.push(options.method);
        throw Error('No cloud writes in the browser test');
      }
      if (window.failRead && table !== 'data_backups') throw Error('simulated network interruption');
      if (table === 'data_backups') return [];
      const query = new URLSearchParams(options.query);
      if (query.get('owner_id') !== 'eq.test-owner') throw Error('Unscoped cloud read');
      window.cloudReads.push(table);
      if (table === 'momo_cloud_sync_markers') {
        if (window.noMarkerTable) throw Error('fixture project has not run the marker migration');
        return window.marker;
      }
      const offset = Number(query.get('offset'));
      const fields = query.get('select');
      const rows = (window.fixtureCloud[table] || []).slice(offset,offset+1000);
      return fields === '*' ? rows : rows.map(row => Object.fromEntries(fields.split(',').map(key => [key,row[key] ?? 1])));
    };
  },{initial:first,revision:revisions[0]});
  return {context,page};
}

(async()=>{
  const browser = await engine.launch({executablePath:browserName === 'chromium' ? process.env.MOMO_CHROMIUM : undefined,headless:true});
  try {
    const desktop = await device(browser,{width:1280,height:850});
    const mobile = await device(browser,{width:390,height:850});
    const poll = await mobile.page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      await app.checkRemoteVersions();
      const first=window.cloudReads.length;
      window.cloudReads=[];
      await app.checkRemoteVersions();
      const idle=window.cloudReads.slice();
      window.cloudReads=[];
      app.cloudMarkerCheckpoint.checkedAt -= 16*60000;
      await app.checkRemoteVersions();
      return {first,idle,periodic:window.cloudReads.length};
    });
    assert.ok(poll.first>8 && poll.periodic===poll.first);
    assert.deepEqual(poll.idle,['momo_cloud_sync_markers']);
    await desktop.page.evaluate(row => {
      const app = window.__MOMO_QA_APP__;
      // Simulate the desktop having already saved and uploaded the reversal, with no order changes.
      app.prepaidLedger = [...app.prepaidLedger, app.cloudPrepaidLocalRow(row)];
      localStorage.setItem('momo_prepaidLedger',JSON.stringify(app.prepaidLedger));
    },reversal);
    const newRows = await desktop.page.evaluate(r => [...window.fixtureCloud.prepaid_ledger,r],reversal);
    await mobile.page.evaluate(({rows,revision}) => {
      window.fixtureCloud.prepaid_ledger = rows;
      window.marker[0].revision=revision;
    },{rows:newRows,revision:revisions[1]});
    const received = await mobile.page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      const before=app.prepaidTotalsByCustomer['customer-1'].balance;
      await app.checkRemoteVersions();
      await app.checkRemoteVersions();
      return {before,after:app.prepaidTotalsByCustomer['customer-1'].balance, ledger:app.prepaidLedger.map(row=>row.id),
        ordersSame:localStorage.getItem('momo_orders')===window.initialOrders, customersSame:localStorage.getItem('momo_customers')===window.initialCustomers,
        wroteCloud:window.attemptedCloudWrites, notices:window.syncToasts, issue:app.cloudPullIssue};
    });
    assert.deepEqual(received,{before:500,after:0,ledger:['credit-1','reversal-1'],ordersSame:true,customersSame:true,wroteCloud:[],notices:[],issue:''});
    const fallback = await mobile.page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      window.noMarkerTable=true;
      window.cloudReads=[];
      await app.checkRemoteVersions();
      const switched=window.cloudReads.includes('prepaid_ledger')&&app.cloudPullIssue==='';
      window.cloudReads=[];
      await app.checkRemoteVersions();
      const stillReads=window.cloudReads.includes('prepaid_ledger')&&!window.cloudReads.includes('momo_cloud_sync_markers');
      window.noMarkerTable=false;
      return {switched,stillReads};
    });
    assert.deepEqual(fallback,{switched:true,stillReads:true});
    const fault = await mobile.page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      window.failRead=true;
      await app.checkRemoteVersions();
      const quiet=app.cloudPullIssue==='';
      await app.checkRemoteVersions();
      const repeated=app.safetyActionRows.some(row=>row.issue.code==='cloud_pull_blocked');
      window.failRead=false;
      await app.checkRemoteVersions();
      const cleared=app.cloudPullIssue==='';
      const ledger=localStorage.getItem('momo_prepaidLedger');
      window.fixtureCloud.prepaid_ledger.pop();
      localStorage.setItem('momo_cloud_pending_write',JSON.stringify({ownerId:'test-owner'}));
      await app.checkRemoteVersions();
      const pendingProtected=app.cloudPullIssue===''&&localStorage.getItem('momo_prepaidLedger')===ledger;
      localStorage.removeItem('momo_cloud_pending_write');
      await app.checkRemoteVersions();
      const historyProtected=app.cloudPullIssue.includes('舊儲值分錄不一致')&&localStorage.getItem('momo_prepaidLedger')===ledger;
      app.activeTab='safety';
      return {quiet,repeated,cleared,pendingProtected,historyProtected,cloudWrites:window.attemptedCloudWrites,notices:window.syncToasts};
    });
    assert.deepEqual(fault,{quiet:true,repeated:true,cleared:true,pendingProtected:true,historyProtected:true,cloudWrites:[],notices:[]});
    await mobile.page.getByText('暫時無法接收雲端更新',{exact:true}).waitFor();
    await mobile.page.locator('.stage-history summary').click();
    await mobile.page.getByText('上次讀取行事曆',{exact:true}).waitFor();
    await mobile.page.getByText('上次行事曆存入本機',{exact:true}).waitFor();
    await mobile.page.getByText('上次雲端同步成功',{exact:true}).waitFor();
    await desktop.context.close();
    await mobile.context.close();
    console.log('One-request idle poll, reconciliation fallback, prepaid refresh and history protection passed in '+browserName);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
