// Browser-origin storage pressure with made-up data; no real API requests.
const assert = require('node:assert/strict');
const path = require('node:path');
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];
const keys = ['momo_orders','momo_expenses','momo_inventory','momo_prepaidLedger','momo_customers',
  'momo_cloud_last_sync','momo_cloud_pending_write','momo_operation_logs','momo_data_schema_version'];
const reviewKey='momo_cloud_review_fixture-owner_fixture-row';
const badReviewKey='momo_cloud_review_fixture-owner_corrupt';
const review=JSON.stringify({table:'orders',key:'test',localRow:{amount:300},cloudRow:{amount:400}});

(async()=>{
  const browser=await engine.launch({headless:true,executablePath:browserName==='chromium'?process.env.MOMO_CHROMIUM:undefined});
  try {
    const context=await browser.newContext({viewport:{width:390,height:850},serviceWorkers:'block'});
    const networkWrites=[];
    await context.route('**/*',route=>{
      const req=route.request(), url=new URL(req.url());
      if(req.method()!=='GET'){networkWrites.push(req.method());return route.abort();}
      if(url.pathname==='/api/config'&&['localhost','127.0.0.1'].includes(url.hostname))
        return route.fulfill({headers:{'Access-Control-Allow-Origin':'http://localhost'},json:{auth_required:false,calendar_configured:false}});
      if(url.hostname==='localhost'&&(url.pathname==='/'||/^\/(assets|icons)\/[\w.-]+$/.test(url.pathname)))
        return route.fulfill({path:path.resolve(__dirname,'..',url.pathname==='/'?'index.html':url.pathname.slice(1))});
      return route.abort();
    });
    await context.addInitScript(({reviewKey,badReviewKey,review})=>{
      if(localStorage.getItem('momo_pressure_fixture')){
        const set=Storage.prototype.setItem;
        window.legacyWrites=0;
        Storage.prototype.setItem=function(key,value){
          if(key==='momo_restore_in_progress'&&JSON.parse(value).version===1){
            window.legacyWrites++;
            throw new DOMException('No room for a second copy','QuotaExceededError');
          }
          if(sessionStorage.getItem('block-startup')&&(key==='momo_restore_in_progress'||key==='momo_data_schema_version'))
            throw new DOMException('Device cannot write even a small key','QuotaExceededError');
          return set.call(this,key,value);
        };
        return;
      }
      localStorage.setItem('momo_pressure_fixture','1');
      localStorage.setItem('momo_examples_removed_v1','1');
      localStorage.setItem('momo_data_schema_version','4');
      localStorage.setItem(reviewKey,review);
      localStorage.setItem(badReviewKey,'{bad');
      localStorage.setItem('momo_orders',JSON.stringify(Array.from({length:60},(_,i)=>({
        id:'order-'+i,date:'2026-10-01',customerName:'測試客人',gender:'女',serviceName:'剪髮',amount:600,paymentMethod:'現金'
      }))));
      localStorage.setItem('momo_expenses',JSON.stringify(Array.from({length:45},(_,i)=>({
        id:'expense-'+i,date:'2026-10-03',category:'進貨',amount:250,paymentMethod:'現金',notes:'x'.repeat(512)
      }))));
      localStorage.setItem('momo_inventory',JSON.stringify([{id:'stock',name:'庫存測試',stock:7,minStock:3}]));
    },{reviewKey,badReviewKey,review});
    const page=await context.newPage();
    await page.goto('http://localhost/');
    const ready=()=>page.waitForFunction(()=>window.__MOMO_QA_APP__?.authLoading===false);
    await ready();
    const snapshot = ()=>page.evaluate(keys=>Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)])),keys);
    await page.waitForFunction(key=>localStorage.getItem(key)===null,reviewKey);
    const archived=await page.evaluate(async ({reviewKey,badReviewKey})=>{
      const app=window.__MOMO_QA_APP__;
      const row=await app.cloudReviewStore('readonly',store=>store.get(reviewKey));
      const report=app.runDataSafetyCheck(false);
      return {json:row.json,bad:localStorage.getItem(badReviewKey),breakdown:report.storageBreakdown};
    },{reviewKey,badReviewKey});
    assert.equal(archived.json,review);
    assert.equal(archived.bad,'{bad');
    assert.ok(archived.breakdown.businessBytes>20000);
    assert.ok(archived.breakdown.legacyBytes>0);
    assert.ok(archived.breakdown.totalBytes>archived.breakdown.businessBytes);
    const initial=await page.evaluate(async keys=>{
      const app=window.__MOMO_QA_APP__;
      app.authUser={id:'fixture-owner'};
      app.queueCloudSync=()=>{};
      const first=app.buildCloudPayloads();
      await app.receiveCloudSnapshot(first,{establishAt:'2026-10-04T00:00:00Z'});
      window.storageMarkers=[];
      window.failure='';
      window.locked=false;
      const {setItem,removeItem}=Storage.prototype;
      const size=store=>Object.values(store).reduce((sum,v)=>sum+v.length,0);
      const quota=size(localStorage)+5000;
      Storage.prototype.setItem=function(key,value){
        if(this!==localStorage)return setItem.call(this,key,value);
        if(window.locked&&keys.includes(key)) throw Error('simulated unavailable storage during rollback');
        if(key==='momo_restore_in_progress')window.storageMarkers.push([JSON.parse(value).version,value.length]);
        if((window.failure==='single'&&key==='momo_expenses')
          ||size(this)-(this.getItem(key)?.length||0)+value.length>quota)
          throw new DOMException('synthetic quota','QuotaExceededError');
        return setItem.call(this,key,value);
      };
      Storage.prototype.removeItem=function(key){
        if(this===localStorage&&key==='momo_restore_in_progress'&&window.failure==='interrupted'){
          window.failure='';
          window.locked=true;
          throw Error('simulated interruption before commit marker cleared');
        }
        if(this===localStorage&&window.locked&&keys.includes(key))throw Error('simulated unavailable storage during rollback');
        return removeItem.call(this,key);
      };
      return { orders:localStorage.getItem('momo_orders'), ledger:localStorage.getItem('momo_prepaidLedger') };
    },keys);

    const expense=await page.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      app.expenses[0].amount=251;
      app.saveExpenses();
      const saved=localStorage.getItem('momo_expenses');
      window.failure='single';
      app.expenses[0].amount=999;
      try { app.saveExpenses(); } catch (_) {}
      window.failure='';
      return { same:localStorage.getItem('momo_expenses')===saved,amount:app.expenses[0].amount,markers:window.storageMarkers };
    });
    assert.deepEqual(expense,{same:true,amount:251,markers:[]});
    assert.equal((await snapshot()).momo_orders,initial.orders);

    const received=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      const next=app.buildCloudPayloads();
      next.orders[0].amount=875;
      next.expenses[0].amount=325;
      const ok=await app.receiveCloudSnapshot(next,{establishAt:'2026-10-05T00:00:00Z'});
      return {ok,order:app.orders[0].amount,expense:app.expenses[0].amount,
        time:localStorage.getItem('momo_cloud_last_sync'),marker:localStorage.getItem('momo_restore_in_progress'),
        markers:window.storageMarkers};
    });
    assert.deepEqual({...received,markers:null},{ok:true,order:875,expense:325,time:'2026-10-05T00:00:00Z',marker:null,markers:null});
    assert.ok(received.markers.length===1&&received.markers[0][0]===2&&received.markers[0][1]<512);
    const confirmed=await snapshot();
    assert.equal(confirmed.momo_prepaidLedger,initial.ledger);
    const interrupted=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      const next=app.buildCloudPayloads();
      next.orders[0].amount=1800;
      next.expenses[0].amount=1200;
      window.failure='interrupted';
      let failure='';
      try { await app.receiveCloudSnapshot(next,{establishAt:'2026-10-06T00:00:00Z'}); }
      catch (error) { failure=error.message; }
      const marker=JSON.parse(localStorage.getItem('momo_restore_in_progress'));
      const archive=await app.deviceRecoveryStore('readonly',s=>s.get(marker.id));
      return {id:marker.id,reason:archive.reason,failure,order:app.orders[0].amount,expense:app.expenses[0].amount};
    });
    assert.equal(interrupted.reason,'business_write');
    assert.match(interrupted.failure,/保護副本仍在/);
    assert.equal(interrupted.order,875);
    assert.equal(interrupted.expense,325);
    await page.reload();
    await ready();
    await page.evaluate(async id=>{
      const deadline=Date.now()+7000;
      do {
        if(!await window.__MOMO_QA_APP__.deviceRecoveryStore('readonly',s=>s.get(id))) return;
        await new Promise(resolve=>setTimeout(resolve,25));
      }while(Date.now()<deadline);
      throw new Error('The verified journal was not released after recovery');
    },interrupted.id);
    assert.deepEqual(await snapshot(),confirmed);
    assert.equal(await page.evaluate(()=>window.legacyWrites),0);
    assert.equal(await page.evaluate(()=>!!window.__MOMO_QA_APP__.storageRecoveryBlocked),false);

    await page.evaluate(()=>{
      sessionStorage.setItem('block-startup','1');
      localStorage.removeItem('momo_data_schema_version');
    });
    await page.reload();
    await ready();
    const fallback=await page.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      return {blocked:app.storageRecoveryBlocked?.reason,orders:app.orders.length,order:app.orders[0].amount,expense:app.expenses[0].amount};
    });
    assert.deepEqual(fallback,{blocked:'startup_write_failed',orders:60,order:875,expense:325});
    assert.equal((await snapshot()).momo_orders,confirmed.momo_orders);
    assert.deepEqual(networkWrites,[]);
    console.log('Storage pressure: one-key writes, verified archives, cloud recovery and read-only startup passed in '+browserName);
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
