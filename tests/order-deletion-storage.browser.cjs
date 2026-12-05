// Phone-sized deletion regression with isolated fixture accounts and a simulated storage quota.
const assert = require('node:assert/strict');
const path = require('node:path');
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];
const keys = ['momo_orders','momo_customers','momo_prepaidLedger','momo_operation_logs',
  'momo_cloud_pending_write','momo_data_schema_version','momo_closeoutRecords'];

(async()=>{
  const browser=await engine.launch({executablePath:browserName==='chromium'?process.env.MOMO_CHROMIUM:undefined,headless:true});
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
    await context.addInitScript(()=>{
      if(localStorage.getItem('momo_deletion_fixture')) {
        const set=Storage.prototype.setItem;
        window.legacyRecoveryWrites=0;
        Storage.prototype.setItem=function(key,value){
          if(key==='momo_restore_in_progress'&&JSON.parse(value).version===1) {
            window.legacyRecoveryWrites++;
            throw new DOMException('No room for a legacy journal during recovery','QuotaExceededError');
          }
          return set.call(this,key,value);
        };
        return;
      }
      localStorage.setItem('momo_deletion_fixture','1');
      localStorage.setItem('momo_examples_removed_v1','1');
      localStorage.setItem('momo_data_schema_version','4');
      const common={date:'2026-10-01',customerId:'customer-a',customerName:'儲值測試',gender:'女'};
      const orders=[
        {...common,id:'debit-a',serviceName:'第一筆待刪項目',amount:200,paymentMethod:'儲值扣款'},
        {...common,id:'debit-b',serviceName:'第二筆待刪項目',amount:150,paymentMethod:'儲值扣款'},
        {...common,id:'credit',serviceName:'儲值進帳',amount:1000,paymentMethod:'儲值進帳',topupChannel:'現金'},
        {id:'locked',date:'2026-10-02',customerName:'鎖帳測試',amount:450,paymentMethod:'現金',serviceName:'鎖帳待沖銷項目'},
        ...Array.from({length:420},(_,i)=>({id:'cash-'+i,date:'2026-10-01',customerName:'舊帳',amount:600,paymentMethod:'現金',serviceName:'剪髮'}))
      ];
      localStorage.setItem('momo_orders',JSON.stringify(orders));
      localStorage.setItem('momo_customers',JSON.stringify([{id:'customer-a',name:'儲值測試',gender:'女'}]));
      localStorage.setItem('momo_closeoutRecords',JSON.stringify({'2026-10-02':{date:'2026-10-02',note:'測試鎖帳',countedCash:450}}));
    });
    const page=await context.newPage();
    const ready=()=>page.waitForFunction(()=>window.__MOMO_QA_APP__?.calendarSyncConfigured===false);
    await page.goto('http://localhost/');
    await ready();
    const read=()=>page.evaluate(keys=>Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)])),keys);
    const balance=()=>page.evaluate(()=>window.__MOMO_QA_APP__.prepaidTotalsByCustomer['customer-a'].balance);
    const configure=()=>page.evaluate(keys=>{
      const app=window.__MOMO_QA_APP__;
      Object.assign(app,{activeTab:'orders',selectedMonth:'10',selectedYear:'2026',cloudLastSync:'2026-10-01T00:00:00Z'});
      window.effects=[];
      window.markers=[];
      window.writeMode='';
      window.protectedWritesBlocked=false;
      const marker=()=>localStorage.getItem('momo_restore_in_progress');
      app.queueCloudSync=(_,options)=>window.effects.push(['sync',!marker(),!!options.pendingStored]);
      app.maybeCreateAutoSnapshotForOperation=log=>window.effects.push(['snapshot',!marker(),log.action]);
      app.maybeCreateCloudBackupForOperation=log=>window.effects.push(['backup',!marker(),log.action]);
      const {setItem,removeItem}=Storage.prototype;
      const size=store=>Object.values(store).reduce((sum,value)=>sum+value.length,0);
      const quota=size(localStorage)+5000;
      Storage.prototype.setItem=function(key,value){
        if(this!==localStorage)return setItem.call(this,key,value);
        if(window.protectedWritesBlocked&&keys.includes(key))throw Error('simulated aborted rollback');
        if(key==='momo_restore_in_progress'){
          const journal=JSON.parse(value);
          window.markers.push([journal.version,value.length]);
        }
        if(size(this)-(this.getItem(key)?.length||0)+value.length>quota)
          throw new DOMException('synthetic site quota','QuotaExceededError');
        setItem.call(this,key,value);
        if(key==='momo_orders'&&window.writeMode&&JSON.parse(value).some(row=>
          (row.id==='debit-b'&&row.syncStatus==='cancelled')||row.correctionForOrderId==='locked')) {
          if(window.writeMode==='interrupted')window.protectedWritesBlocked=true;
          throw new DOMException('synthetic failure after writing orders','QuotaExceededError');
        }
      };
      Storage.prototype.removeItem=function(key){
        if(this===localStorage&&window.protectedWritesBlocked&&keys.includes(key))throw Error('simulated aborted rollback');
        return removeItem.call(this,key);
      };
    },keys);
    await configure();
    const original=await read();
    assert.equal(await balance(),650);
    const open=async(name,locked=false)=>{
      const card=page.locator('.orders-mobile-card').filter({hasText:name});
      if (await card.locator('.orders-mobile-button').getAttribute('aria-expanded')!=='true')
        await card.locator('.orders-mobile-button').click();
      await card.getByRole('button',{name:'刪除此筆業績',exact:true}).click();
      return page.getByRole('dialog',{name:locked?'建立刪除沖銷':'刪除業績紀錄'});
    };
    const confirm=(dialog,locked=false)=>dialog.getByRole('button',{name:locked?'建立沖銷單':'刪除業績',exact:true}).click();
    let dialog=await open('第一筆待刪項目');
    await confirm(dialog);
    await page.getByText('業績已刪除',{exact:true}).waitFor();
    const cancelled=await read();
    const cancelledOrders=JSON.parse(cancelled.momo_orders);
    const removed=cancelledOrders.find(row=>row.id==='debit-a');
    assert.equal(removed.syncStatus,'cancelled');
    assert.ok(removed.deletedAt);
    assert.deepEqual(cancelledOrders.filter(row=>row.id!=='debit-a'),JSON.parse(original.momo_orders).filter(row=>row.id!=='debit-a'));
    assert.equal(await balance(),850);
    const previousLedger=JSON.parse(original.momo_prepaidLedger);
    const nextLedger=JSON.parse(cancelled.momo_prepaidLedger);
    assert.deepEqual(nextLedger.slice(0,-1),previousLedger);
    assert.equal(nextLedger.at(-1).sourceOrderId,'debit-a');
    assert.equal(nextLedger.at(-1).signedAmount,200);
    assert.equal(nextLedger.at(-1).kind,'adjustment');
    assert.equal(JSON.parse(cancelled.momo_operation_logs)[0].action,'order_delete');
    assert.equal(JSON.parse(cancelled.momo_operation_logs)[0].meta.orderId,'debit-a');
    const initialEffects=await page.evaluate(()=>window.effects);
    assert.deepEqual(initialEffects,[['sync',true,true],['snapshot',true,'order_delete'],['backup',true,'order_delete']]);
    assert.equal(await page.evaluate(()=>window.markers.length===1&&window.markers.every(([version,length])=>version===2&&length<512)),true);

    await page.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      window.originalRecoveryStore=app.deviceRecoveryStore;
      app.deviceRecoveryStore=()=>Promise.reject(new DOMException('synthetic IndexedDB failure','QuotaExceededError'));
    });
    dialog=await open('第二筆待刪項目');
    await confirm(dialog);
    await dialog.getByRole('alert').filter({hasText:/沒有更動本機帳目/}).waitFor();
    assert.deepEqual(await read(),cancelled);
    assert.deepEqual(await page.evaluate(()=>window.effects),initialEffects);
    await dialog.getByRole('button',{name:'取消',exact:true}).click();
    await page.evaluate(()=>{window.__MOMO_QA_APP__.deviceRecoveryStore=window.originalRecoveryStore;});

    await page.evaluate(()=>{window.writeMode='rollback';});
    dialog=await open('第二筆待刪項目');
    await confirm(dialog);
    await dialog.getByRole('alert').filter({hasText:/原資料已回復/}).waitFor();
    assert.deepEqual(await read(),cancelled);
    assert.equal(await balance(),850);
    assert.deepEqual(await page.evaluate(()=>window.effects),initialEffects);
    await dialog.getByRole('button',{name:'取消',exact:true}).click();

    await page.evaluate(()=>{window.writeMode='interrupted';});
    dialog=await open('第二筆待刪項目');
    await confirm(dialog);
    await dialog.getByRole('alert').filter({hasText:/保護副本仍在/}).waitFor();
    const marker=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      const marker=JSON.parse(localStorage.getItem('momo_restore_in_progress'));
      const archive=await app.deviceRecoveryStore('readonly',store=>store.get(marker.id));
      return {id:marker.id,version:marker.version,reason:archive.reason,blocked:!!app.storageRecoveryBlocked,snapshot:Object.fromEntries(archive.previous)};
    });
    assert.equal(marker.version,2);
    assert.equal(marker.reason,'order_delete');
    assert.equal(marker.blocked,true);
    assert.notEqual((await read()).momo_orders,cancelled.momo_orders);
    for(const [key,value] of Object.entries(marker.snapshot))assert.equal(value,cancelled[key]);
    assert.deepEqual(await page.evaluate(()=>window.effects),initialEffects);
    await page.reload();
    await ready();
    await page.waitForFunction(async id=>!(await window.__MOMO_QA_APP__.deviceRecoveryStore('readonly',store=>store.get(id))),marker.id);
    assert.deepEqual(await read(),cancelled);
    assert.deepEqual(await page.evaluate(()=>[localStorage.getItem('momo_restore_in_progress'),!!window.__MOMO_QA_APP__.storageRecoveryBlocked,window.legacyRecoveryWrites]),[null,false,0]);
    assert.equal(await balance(),850);

    await configure();
    await page.evaluate(()=>{window.writeMode='rollback';});
    dialog=await open('鎖帳待沖銷項目',true);
    await confirm(dialog,true);
    await dialog.getByRole('alert').filter({hasText:/原資料已回復/}).waitFor();
    assert.deepEqual(await read(),cancelled);
    assert.deepEqual(await page.evaluate(()=>window.effects),[]);
    await page.evaluate(()=>{window.writeMode='';});
    await confirm(dialog,true);
    await page.getByText('已建立 1 筆刪除沖銷更正單',{exact:true}).waitFor();
    const corrected=await read();
    const correctedOrders=JSON.parse(corrected.momo_orders);
    assert.deepEqual(correctedOrders.slice(0,-1),cancelledOrders);
    assert.equal(correctedOrders.at(-1).amount,-450);
    assert.equal(correctedOrders.at(-1).correctionForOrderId,'locked');
    assert.equal(corrected.momo_closeoutRecords,cancelled.momo_closeoutRecords);
    assert.equal(corrected.momo_prepaidLedger,cancelled.momo_prepaidLedger);
    assert.equal(JSON.parse(corrected.momo_operation_logs)[0].action,'locked_order_delete_correction_slip');
    assert.deepEqual(networkWrites,[]);
    console.log('Order deletion under quota, prepaid reversal, rollback, restart and locked-order correction passed in '+browserName);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
