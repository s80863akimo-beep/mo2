// Phone-sized browser with fixture accounts and a simulated, nearly-full LocalStorage budget.
const assert = require('node:assert/strict');
const path = require('node:path');
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];
const protectedKeys = ['momo_orders','momo_customers','momo_prepaidLedger','momo_data_schema_version',
  'momo_operation_logs','momo_cloud_pending_write'];

(async()=>{
  const browser=await engine.launch({executablePath:browserName==='chromium'?process.env.MOMO_CHROMIUM:undefined,headless:true});
  try {
    const context=await browser.newContext({viewport:{width:390,height:850},serviceWorkers:'block'});
    const blockedWrites=[];
    await context.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=='GET'){blockedWrites.push(req.method());return route.abort();}
      if(url.origin==='http://127.0.0.1:8000'&&url.pathname==='/api/config')
        return route.fulfill({headers:{'Access-Control-Allow-Origin':'http://localhost'},json:{auth_required:false,calendar_configured:false}});
      if(url.hostname==='localhost'&&(url.pathname==='/'||/^\/(assets|icons)\/[\w.-]+$/.test(url.pathname)))
        return route.fulfill({path:path.resolve(__dirname,'..',url.pathname==='/'?'index.html':url.pathname.slice(1))});
      return route.abort();
    });
    await context.addInitScript(()=>{
      if(localStorage.getItem('momo_manual_order_fixture')) {
        window.legacyRecoveryWrites=0;
        const set=Storage.prototype.setItem;
        Storage.prototype.setItem=function(key,value){
          if (key==='momo_restore_in_progress' && JSON.parse(value).version===1) {
            window.legacyRecoveryWrites++;
            throw new DOMException('No room for a second copy during restart','QuotaExceededError');
          }
          return set.call(this,key,value);
        };
        return;
      }
      localStorage.setItem('momo_manual_order_fixture','1');
      localStorage.setItem('momo_examples_removed_v1','1');
      localStorage.setItem('momo_data_schema_version','4');
      localStorage.setItem('momo_orders',JSON.stringify(Array.from({length:1846},(_,i)=>({
        id:'fixture-'+i,date:'2026-10-01',customerName:'舊帳',gender:'女',amount:600,paymentMethod:'現金',serviceName:'剪髮'
      }))));
    });
    const page=await context.newPage();
    await page.goto('http://localhost/');
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.calendarSyncConfigured===false&&window.__MOMO_QA_APP__.orders.length===1846);
    await page.evaluate(keys=>{
      const app=window.__MOMO_QA_APP__;
      app.activeTab='orders';
      app.selectedMonth='10';
      app.selectedYear='2026';
      app.cloudLastSync='2026-10-01T00:00:00Z';
      window.queued=[];
      window.legacyWrites=0;
      window.markers=[];
      window.makeDraft=name=>Object.assign(app.newOrder,{
        date:'2026-10-03',customerId:'',customerName:name,gender:'女',serviceName:'儲值進帳',
        amount:700,paymentMethod:'儲值進帳',topupChannel:'現金',cashAmount:null
      });
      app.queueCloudSync=(_,options)=>window.queued.push({
        pending:options.pendingStored&&!!localStorage.getItem('momo_cloud_pending_write'),
        journalCleared:!localStorage.getItem('momo_restore_in_progress')
      });
      const set=Storage.prototype.setItem,remove=Storage.prototype.removeItem;
      const size=store=>Object.values(store).reduce((sum,value)=>sum+value.length,0);
      const quota=size(localStorage)+6000;
      Storage.prototype.setItem=function(key,value){
        if (this!==localStorage) return set.call(this,key,value);
        if (window.rollbackBlocked&&keys.includes(key)) throw Error('simulated aborted rollback');
        if (key==='momo_restore_in_progress') {
          const journal=JSON.parse(value);
          if(journal.version!==2||value.length>512) window.legacyWrites++;
          window.markers.push(journal);
        }
        if (size(this)-(this.getItem(key)?.length||0)+value.length>quota)
          throw new DOMException('fixture LocalStorage quota','QuotaExceededError');
        set.call(this,key,value);
        if ((window.mode==='rollback'||window.mode==='interrupted')&&key==='momo_orders'&&value.includes('中斷測試')) {
          if(window.mode==='interrupted') window.rollbackBlocked=true;
          throw new DOMException('fixture interrupted right after order write','QuotaExceededError');
        }
      };
      Storage.prototype.removeItem=function(key){
        if(this===localStorage&&window.rollbackBlocked&&keys.includes(key)) throw Error('simulated aborted rollback');
        return remove.call(this,key);
      };
      window.originalOrders=JSON.parse(localStorage.getItem('momo_orders'));
    },protectedKeys);
    await page.getByRole('button',{name:'＋記業績',exact:true}).click();
    await page.evaluate(()=>window.makeDraft('成功測試'));
    await page.locator('.daily-form-dialog').getByRole('button',{name:'新增業績',exact:true}).click();
    await page.locator('.momo-toast').getByText('已存本機，待上傳',{exact:true}).waitFor();
    await page.locator('.studio-upload-bar').getByRole('button',{name:'上傳',exact:true}).waitFor();
    const successful=await page.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      const orders=JSON.parse(localStorage.getItem('momo_orders'));
      const added=orders.at(-1);
      return {count:orders.length, oldSame:JSON.stringify(orders.slice(0,-1))===JSON.stringify(window.originalOrders),
        name:added.customerName, balance:app.prepaidTotalsByCustomer[added.customerId]?.balance,
        operation:JSON.parse(localStorage.getItem('momo_operation_logs'))[0].meta.orderId===added.id,
        legacyWrites:window.legacyWrites,queued:window.queued,marker:localStorage.getItem('momo_restore_in_progress')};
    });
    assert.deepEqual(successful,{count:1847,oldSame:true,name:'成功測試',balance:700,operation:true,legacyWrites:0,
      queued:[{pending:true,journalCleared:true}],marker:null});
    const rollback=await page.evaluate(async keys=>{
      const app=window.__MOMO_QA_APP__;
      const original=Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)]));
      const beforeState=JSON.stringify([app.orders,app.customers,app.prepaidLedger]);
      window.makeDraft('中斷測試');
      window.mode='rollback';
      const ok=await app.addOrder();
      return {ok,unchanged:Object.entries(original).every(([key,value])=>localStorage.getItem(key)===value),
        state:JSON.stringify([app.orders,app.customers,app.prepaidLedger])===beforeState,draft:app.newOrder.customerName,
        marker:localStorage.getItem('momo_restore_in_progress'),queued:window.queued.length,busy:app.formActionBusy.order};
    },protectedKeys);
    assert.deepEqual(rollback,{ok:false,unchanged:true,state:true,draft:'中斷測試',marker:null,queued:1,busy:false});
    const mixed=await page.evaluate(async keys=>{
      const app=window.__MOMO_QA_APP__;
      const original=Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)]));
      window.mode='interrupted';
      const ok=await app.addOrder();
      const marker=JSON.parse(localStorage.getItem('momo_restore_in_progress'));
      const archive=await app.deviceRecoveryStore('readonly',store=>store.get(marker.id));
      return {ok,original,version:marker.version,id:marker.id,reason:archive.reason,queued:window.queued.length,
        partial:localStorage.getItem('momo_orders')!==original.momo_orders,blocked:!!app.storageRecoveryBlocked};
    },protectedKeys);
    assert.deepEqual({...mixed,original:null,id:null},{ok:false,original:null,version:2,id:null,
      reason:'manual_order_entry',queued:1,partial:true,blocked:true});
    await page.reload();
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.calendarSyncConfigured===false);
    await page.waitForFunction(async id=>!(await window.__MOMO_QA_APP__.deviceRecoveryStore('readonly',store=>store.get(id))),mixed.id);
    const recovered=await page.evaluate(async ({original,id})=>{
      const app=window.__MOMO_QA_APP__;
      const archived=await app.deviceRecoveryStore('readonly',store=>store.get(id));
      const differences=Object.entries(original).filter(([k,v])=>localStorage.getItem(k)!==v).map(([k,v])=>{
        const a=JSON.parse(v),b=JSON.parse(localStorage.getItem(k));
        if(!Array.isArray(a)||!Array.isArray(b)) return [k,a,b];
        const row=a.findIndex((item,i)=>JSON.stringify(item)!==JSON.stringify(b[i]));
        return [k,a.length,b.length,row,a[row],b[row]];
      });
      return {same:Object.entries(original).every(([k,v])=>localStorage.getItem(k)===v),differences,
        orders:app.orders.length,marker:localStorage.getItem('momo_restore_in_progress'),blocked:!!app.storageRecoveryBlocked,
        released:!archived,legacyWrites:window.legacyRecoveryWrites,
        logsMatch:JSON.stringify(app.operationLogs)===original.momo_operation_logs};
    },{original:mixed.original,id:mixed.id});
    assert.deepEqual(recovered,{same:true,differences:[],orders:1847,marker:null,blocked:false,released:true,legacyWrites:0,logsMatch:true});
    assert.deepEqual(blockedWrites,[]);
    console.log('Manual order under quota, guarded rollback and interrupted restart recovery passed in '+browserName);
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
