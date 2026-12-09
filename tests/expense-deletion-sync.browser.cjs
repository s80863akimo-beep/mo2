// Simulates both devices and the exact Supabase filter; never contacts production.
const assert = require('node:assert/strict');
const path = require('node:path');
const engineName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[engineName];
const owner = 'fixture-owner';
const date = '2026-10-01';
const at = '2026-10-01T00:00:00Z';
const order = (id, extra={}) => ({id,owner_id:owner,customer_id:'customer',customer_name_snapshot:null,
  order_date:date,service_name:'剪髮',category:null,amount:600,payment_method:'現金',cash_amount:null,topup_channel:null,
  correction_slip:false,correction_for_order_id:null,correction_for_date:null,correction_reason:null,actual_duration_minutes:null,
  calendar_duration_minutes:null,calendar_start_at:null,calendar_end_at:null,source:'manual',source_event_id:null,
  external_order_id:null,sync_status:'active',version:1,created_at:at,updated_at:at,...extra});
const closeout = closeout_date => ({owner_id:owner,closeout_date,version:1,completed_at:at,note:'',
  opening_cash:0,cash_expenses:0,expected_cash:0,counted_cash:0,difference:0,cash:0,transfer:0,prepaid_out:0,
  prepaid_in:0,cash_prepaid_in:0,transfer_prepaid_in:0,net_profit:0,orders_count:0,service_orders_count:0,topup_count:0,service_revenue:0,expenses:0});
const rows = {
  expenses: ['online','offline','conflict','quota','locked','untouched'].map((id,i) => ({
    id, owner_id:owner, expense_date:id==='locked'?'2026-10-02':date, amount:100+i,
    category:'進貨', notes:id, payment_method:'現金', version:1, created_at:at, updated_at:at
  })),
  customers: [{id:'customer',owner_id:owner,name:'測試顧客',gender:'女',archived_at:null,merged_into_customer_id:null,version:1,created_at:at,updated_at:at}],
  inventory: [{id:'stock-target',owner_id:owner,name:'待刪商品',stock:12,notes:'',version:1,created_at:at,updated_at:at},
    {id:'stock-keep',owner_id:owner,name:'保留商品',stock:35,notes:'',version:1,created_at:at,updated_at:at},
    {id:'stock-review',owner_id:owner,name:'衝突商品',stock:54,notes:'',version:1,created_at:at,updated_at:at}],
  orders: [order('regular',{source:'google_calendar',source_event_id:'event-delete',external_order_id:'DEL123'}),
    order('debit',{payment_method:'儲值扣款',amount:200}),order('locked-order',{order_date:'2026-10-04',amount:400})],
  prepaid_ledger: [{id:'entry-original',owner_id:owner,customer_id:'customer',customer_name_snapshot:'測試顧客',signed_amount:-200,
    kind:'debit',bucket:'debit',effective_date:date,source_order_id:'debit',service_name:'剪髮',payment_method:'儲值扣款',
    note:'由訂單建立',reversal_of_entry_id:null,transfer_group_id:null,system_managed:false,created_at:at}],
  service_configs: [{owner_id:owner,name:'剪髮',duration_minutes:30,price:600,version:1,updated_at:at}],
  closeouts: [closeout('2026-10-04')]
};
const writes = [];
const orderWrites = [];
const ledgerWrites = [];
let revision = 1;
let failOffline = '';
let loseLedgerResponse = false;

(async()=>{
  const browser=await engine.launch({headless:true,executablePath:engineName==='chromium'?process.env.MOMO_CHROMIUM:undefined});
  async function openDevice() {
    const context=await browser.newContext({viewport:{width:390,height:850},hasTouch:true,serviceWorkers:'block'});
    await context.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.hostname==='127.0.0.1' && url.pathname==='/api/config') return route.fulfill({headers:{'Access-Control-Allow-Origin':'http://localhost'},json:{
        auth_configured:true,auth_required:true,calendar_configured:false,supabase_url:'http://localhost/expense-fixture',supabase_publishable_key:'fixture-key'
      }});
      if(url.hostname!=='localhost') return route.abort();
      if(url.pathname==='/expense-fixture/auth/v1/user') return route.fulfill({json:{id:owner}});
      if(url.pathname.startsWith('/expense-fixture/rest/v1/')) {
        const table=url.pathname.split('/').at(-1), search=url.searchParams;
        assert.equal(request.headers().authorization,'Bearer fixture-token');
        if(request.method()!=='POST') assert.equal(search.get('owner_id'),'eq.'+owner);
        const id=search.get('id')?.slice(3);
        if(request.method()==='DELETE') {
          assert.ok(['expenses','inventory'].includes(table));
          const version=Number(search.get('version')?.slice(3));
          const expenseDate=search.get('expense_date')?.slice(3);
          const row=rows[table].find(item=>item.id===id && item.version===version && (table==='inventory'||item.expense_date===expenseDate));
          assert.ok(id && (table==='inventory'||expenseDate) && version>0);
          writes.push({id,version,expenseDate});
          if(id==='offline' && failOffline==='before') return route.fulfill({status:503,json:{code:'fixture-offline'}});
          if(row) { rows[table]=rows[table].filter(item=>item!==row); revision++; }
          return id==='offline' && failOffline==='after' ? route.fulfill({status:503,json:{code:'fixture-lost-reply'}})
            : route.fulfill({json:row?[row]:[]});
        }
        if(request.method()==='PATCH' && table==='orders') {
          const update=request.postDataJSON();
          const version=Number(search.get('version')?.slice(3));
          const row=rows.orders.find(item=>item.id===id&&item.version===version);
          assert.ok(id && version>0);
          orderWrites.push({id,version,change:update.sync_status});
          if(row) { Object.assign(row,update,{version:row.version+1,updated_at:new Date().toISOString()}); revision++; }
          return route.fulfill({json:row?[row]:[]});
        }
        if(request.method()==='POST' && ['orders','prepaid_ledger'].includes(table)) {
          const inserted=[];
          for(const row of request.postDataJSON()) {
            assert.equal(row.owner_id,owner);
            if(table==='prepaid_ledger') ledgerWrites.push(row);
            else orderWrites.push({id:row.id,correctionFor:row.correction_for_order_id});
            if(!rows[table].some(saved=>saved.id===row.id)) { rows[table].push(row); inserted.push(row); revision++; }
          }
          if(table==='prepaid_ledger'&&loseLedgerResponse&&inserted.some(row=>row.source_order_id==='debit'&&row.signed_amount>0)) {
            loseLedgerResponse=false;
            return route.fulfill({status:503,json:{code:'fixture-lost-ledger-reply'}});
          }
          return route.fulfill({json:inserted});
        }
        if(request.method()!=='GET'){writes.push(request.method());return route.abort();}
        if(table==='momo_cloud_sync_markers') return route.fulfill({json:[{owner_id:owner,table_name:'expenses',revision:`00000000-0000-4000-a000-${String(revision).padStart(12,'0')}`}]});
        const lockDate=search.get('closeout_date')?.slice(3);
        const offset=Number(search.get('offset')||0);
        return route.fulfill({json:(rows[table]||[]).filter(row=>(!id||row.id===id)&&(!lockDate||row.closeout_date===lockDate)).slice(offset,offset+1000)});
      }
      if(url.pathname==='/'||/^\/(assets|icons)\/[\w.-]+$/.test(url.pathname)) return route.fulfill({path:path.resolve(__dirname,'..',url.pathname==='/'?'index.html':url.pathname.slice(1))});
      return route.abort();
    });
    await context.addInitScript(()=>{
      Object.defineProperty(window, '__MOMO_QA_APP__', { configurable:true, set(app) { app.manualCloudMode=false; Object.defineProperty(window, '__MOMO_QA_APP__', {value:app, configurable:true}); } });
      if(localStorage.getItem('momo_expense_fixture')) return;
      localStorage.setItem('momo_expense_fixture','1');
      localStorage.setItem('momo_automatic_cloud_backup','off');
      localStorage.setItem('momo_examples_removed_v1','1');
      localStorage.setItem('momo_data_schema_version','4');
      localStorage.setItem('momo_auth_session',JSON.stringify({access_token:'fixture-token',expires_at:Math.floor(Date.now()/1000)+3600}));
    });
    const page=await context.newPage();
    page.setDefaultTimeout(15000);
    await page.goto('http://localhost/');
    const errors=[];
    page.on('console',msg=>{if(msg.type()==='error'||msg.type()==='warning')errors.push(msg.text());});
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.cloudReady===true, null, {timeout:10000}).catch(async error=>{
      const state=await page.evaluate(()=>{
        const app=window.__MOMO_QA_APP__;
        return {status:app?.cloudStatus,auth:app?.authError,message:app?.cloudMessage,recovery:app?.storageRecoveryBlocked,diagnostics:app?.runtimeDiagnosticRows.slice(0,2)};
      });
      throw Error(`${error.message} ${JSON.stringify({state,errors})}`);
    });
    return page;
  }
  try {
    let phone=await openDevice();
    const other=await openDevice();
    const expensesPage=()=>phone.evaluate(()=>Object.assign(window.__MOMO_QA_APP__,{activeTab:'expenses',selectedYear:'2026',selectedMonth:'10'}).activeTab);
    const remove=async id=>{
      await expensesPage();
      const card=phone.locator('.expense-mobile-card').filter({hasText:id});
      await card.locator('.expense-mobile-button').click();
      await card.getByRole('button',{name:'刪除此筆支出',exact:true}).click();
      const ask=phone.getByRole('dialog',{name:'刪除支出紀錄'});
      await ask.getByRole('button',{name:'刪除支出',exact:true}).click();
      return ask;
    };
    // Signed in and online; the unrelated full-book readiness flag is false.
    await phone.evaluate(()=>Object.assign(window.__MOMO_QA_APP__,{cloudReady:false,cloudStatus:'receive_review'}).cloudStatus);
    await remove('online');
    await phone.waitForFunction(()=>!window.__MOMO_QA_APP__?.expenses.some(row=>row.id==='online') && !localStorage.getItem('momo_pending_expense_deletes'));
    assert.deepEqual(writes,[{id:'online',version:1,expenseDate:date}]);
    await other.evaluate(()=>window.__MOMO_QA_APP__.checkRemoteVersions());
    assert.deepEqual(await other.evaluate(()=>({ready:window.__MOMO_QA_APP__.cloudReady,exists:window.__MOMO_QA_APP__.expenses.some(row=>row.id==='online')})),{ready:true,exists:false});

    await phone.evaluate(()=>window.__MOMO_QA_APP__.online=false);
    await remove('offline');
    await phone.waitForFunction(()=>localStorage.getItem('momo_pending_expense_deletes')?.includes('offline'));
    assert.equal(writes.length,1);
    failOffline='after';
    await phone.reload();
    await phone.waitForFunction(()=>window.__MOMO_QA_APP__?.rowDeletionError && !window.__MOMO_QA_APP__?.expenses.some(row=>row.id==='offline'));
    assert.equal(rows.expenses.some(row=>row.id==='offline'),false);
    assert.equal(writes.filter(row=>row.id==='offline').length,1);
    await expensesPage();
    await phone.getByRole('button',{name:'重試',exact:true}).click();
    await phone.waitForFunction(()=>!localStorage.getItem('momo_pending_expense_deletes'));
    assert.equal(writes.filter(row=>row.id==='offline').length,1,'lost cloud reply does not repeat a DELETE');

    await phone.evaluate(()=>window.__MOMO_QA_APP__.online=false);
    await remove('conflict');
    await phone.waitForFunction(()=>localStorage.getItem('momo_pending_expense_deletes')?.includes('conflict'));
    Object.assign(rows.expenses.find(row=>row.id==='conflict'),{version:2,amount:483});
    await phone.evaluate(()=>window.dispatchEvent(new Event('online')));
    await phone.getByRole('button',{name:'取消刪除',exact:true}).waitFor();
    assert.equal(writes.some(row=>row.id==='conflict'),false);
    await phone.getByRole('button',{name:'取消刪除',exact:true}).click();
    await phone.getByRole('button',{name:'保留雲端這筆',exact:true}).click();
    await phone.waitForFunction(()=>window.__MOMO_QA_APP__?.expenses.find(row=>row.id==='conflict')?.amount===483);
    assert.equal(rows.expenses.find(row=>row.id==='conflict').amount,483);

    await phone.evaluate(()=>window.__MOMO_QA_APP__.online=false);
    await remove('locked');
    await phone.waitForFunction(()=>localStorage.getItem('momo_pending_expense_deletes')?.includes('locked'));
    rows.closeouts.push(closeout('2026-10-02'));
    await phone.evaluate(()=>window.dispatchEvent(new Event('online')));
    await phone.getByRole('button',{name:'取消刪除',exact:true}).waitFor();
    assert.equal(writes.some(row=>row.id==='locked'),false);

    const before=await phone.evaluate(()=>[localStorage.getItem('momo_expenses'),localStorage.getItem('momo_pending_expense_deletes')]);
    await phone.evaluate(()=>{
      const put=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){
        if(key==='momo_pending_expense_deletes'&&value.includes('quota')) throw new DOMException('fixture quota','QuotaExceededError');
        return put.call(this,key,value);
      };
    });
    const modal=await remove('quota');
    await modal.getByRole('alert').waitFor();
    assert.deepEqual(await phone.evaluate(()=>[localStorage.getItem('momo_expenses'),localStorage.getItem('momo_pending_expense_deletes')]),before);
    assert.deepEqual(writes.map(row=>row.id),['online','offline']);
    assert.ok(rows.expenses.some(row=>row.id==='untouched'));
    await modal.getByRole('button',{name:'取消',exact:true}).click();

    await phone.evaluate(()=>Object.assign(window.__MOMO_QA_APP__,{activeTab:'inventory',cloudReady:false,cloudStatus:'receive_review'}).activeTab);
    const item=phone.locator('.inventory-mobile-item').filter({hasText:'待刪商品'});
    await item.locator('.inventory-mobile-summary').click();
    await item.getByRole('button',{name:'刪除此商品',exact:true}).click();
    await phone.getByRole('dialog',{name:'刪除庫存品項'}).getByRole('button',{name:'刪除品項',exact:true}).click();
    await phone.waitForFunction(()=>!window.__MOMO_QA_APP__?.inventory.some(row=>row.id==='stock-target') &&
      !window.__MOMO_QA_APP__?.rowDeletionQueue.some(row=>row.id==='stock-target'));
    assert.deepEqual(writes.at(-1),{id:'stock-target',version:1,expenseDate:undefined});
    assert.equal(rows.inventory[0].stock,35);
    await other.evaluate(()=>window.__MOMO_QA_APP__.checkRemoteVersions());
    assert.deepEqual(await other.evaluate(()=>window.__MOMO_QA_APP__.inventory.map(row=>[row.id,row.stock])),[['stock-keep',35],['stock-review',54]]);
    await phone.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      app.online=false;
      app.inventory.find(row=>row.id==='stock-review').minStock=7;
      localStorage.setItem('momo_inventory',JSON.stringify(app.inventory));
      app.deleteInventoryItem('stock-review');
    });
    await phone.getByRole('dialog',{name:'刪除庫存品項'}).getByRole('button',{name:'刪除品項',exact:true}).click();
    await phone.waitForFunction(()=>window.__MOMO_QA_APP__?.rowDeletionQueue.some(row=>row.id==='stock-review'));
    Object.assign(rows.inventory.find(row=>row.id==='stock-review'),{stock:57,version:2});
    revision++;
    await phone.evaluate(()=>window.dispatchEvent(new Event('online')));
    const inventoryReview=phone.getByRole('region',{name:'庫存刪除同步'});
    await inventoryReview.getByRole('button',{name:'取消刪除',exact:true}).click();
    await phone.getByRole('button',{name:'保留雲端這筆',exact:true}).click();
    await phone.waitForFunction(()=>window.__MOMO_QA_APP__?.inventory.some(row=>row.id==='stock-review'&&row.stock===57&&row.minStock===7));
    assert.equal(writes.some(row=>row.id==='stock-review'),false);

    await phone.context().close();
    phone=await openDevice();
    // Real successful upload advances the memory version but not the already committed local JSON.
    await phone.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      app.orders.find(row=>row.id==='regular').amount=800;
      await app.saveOrders();
    });
    await phone.waitForFunction(()=>window.__MOMO_QA_APP__?.orders.find(row=>row.id==='regular')?.version===2);
    assert.equal(await phone.evaluate(()=>JSON.parse(localStorage.getItem('momo_orders')).find(row=>row.id==='regular').version),1);
    const removeOrder=async (id, locked=false)=>{
      await phone.evaluate(id=>{
        const app=window.__MOMO_QA_APP__;
        app.activeTab='orders';
        app.online=false;
        app.deleteOrder(id);
      },id);
      const dialog=phone.getByRole('dialog',{name:locked?'建立刪除沖銷':'刪除業績紀錄'});
      await dialog.getByRole('button',{name:locked?'建立沖銷單':'刪除業績',exact:true}).click();
      await dialog.waitFor({state:'hidden'});
    };
    await removeOrder('regular');
    await removeOrder('debit');
    assert.equal(rows.orders.find(row=>row.id==='regular').sync_status,'active');
    assert.equal(rows.prepaid_ledger.length,1);
    loseLedgerResponse=true;
    await phone.reload();
    await phone.waitForFunction(()=>window.__MOMO_QA_APP__?.cloudStatus==='error');
    assert.equal(rows.orders.find(row=>row.id==='regular').source,'manual_cancelled');
    assert.equal(rows.orders.find(row=>row.id==='debit').sync_status,'cancelled');
    assert.deepEqual(rows.prepaid_ledger.map(row=>row.signed_amount),[-200,200]);
    const lastLedgerAttempt=ledgerWrites.filter(row=>row.id!=='entry-original').length;
    await phone.reload();
    const waitForSettled=()=>phone.waitForFunction(()=>{
      const app=window.__MOMO_QA_APP__;
      return app?.cloudReady && app.cloudStatus==='synced' && !app.authLoading && !app.deviceRecoveryBusy && !app.cloudPendingWrite;
    });
    await waitForSettled();
    assert.equal(ledgerWrites.filter(row=>row.id!=='entry-original').length,lastLedgerAttempt);
    assert.deepEqual(rows.prepaid_ledger.map(row=>row.signed_amount),[-200,200]);

    const calendar=await phone.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      const before=app.orders.find(row=>row.id==='regular');
      const report=app.washAndMergeOrders([{date:'2026-10-01',customerName:'測試顧客',serviceName:'剪髮',amount:800,paymentMethod:'現金',
        sourceEventId:'event-delete',orderId:'DEL123'}],[],{silent:true});
      return {syncStatus:before.syncStatus,updated:report.updated,merged:report.merged};
    });
    assert.deepEqual(calendar,{syncStatus:'cancelled',updated:0,merged:0});

    await removeOrder('locked-order',true);
    await phone.reload();
    await waitForSettled();
    const locked=rows.orders.find(row=>row.id==='locked-order');
    assert.equal(locked.sync_status,'active');
    const corrections=rows.orders.filter(row=>row.correction_for_order_id==='locked-order');
    assert.equal(corrections.length,1);
    assert.equal(corrections[0].amount,-400);
    assert.deepEqual(await phone.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      const original=app.orders.find(row=>row.id==='locked-order');
      return {blocked:app.createLockedOrderDeleteCorrection(original)===false, confirmationShown:app.confirmModal.show,
        correctionCount:app.orders.filter(row=>row.correctionForOrderId==='locked-order').length};
    }),{blocked:true,confirmationShown:false,correctionCount:1});
    assert.equal(rows.orders.filter(row=>row.correction_for_order_id==='locked-order').length,1);
    console.log('Expense, inventory and order deletion: independent sync, rollback, restart, conflict, locked correction and exactly-once fixture reversal passed ('+engineName+')');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
