// Isolated phone fixture: never connects to production or writes to live accounts.
const assert = require('node:assert/strict');
const path = require('node:path');
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];
const prefix='momo_precloud_backup_';
const keys=[prefix+'latest',prefix+'2026-10-01'];
const order=(id,amount)=>({id,date:'2026-10-03',customerName:'測試來店',serviceName:'剪髮',
  amount,paymentMethod:'現金',gender:'女'});
const raw=keys.map((_,i)=>JSON.stringify({schemaVersion:4,createdAt:`2026-10-0${3-i}T00:00:00Z`,
  orders:[order('saved-'+i,1600-i*400)],customers:[],expenses:[],prepaidLedger:[],inventory:[],
  crmNotes:{},crmFormulas:{},closeoutRecords:{}},null,2));

(async()=>{
  const browser=await engine.launch({executablePath:browserName==='chromium'?process.env.MOMO_CHROMIUM:undefined,headless:true});
  try {
    const context=await browser.newContext({viewport:{width:390,height:850},serviceWorkers:'block'});
    const writes=[];
    await context.route('**/*',route=>{
      const request=route.request(), u=new URL(request.url());
      if(request.method()!=='GET'){writes.push(request.method());return route.abort();}
      if(u.origin==='http://127.0.0.1:8000'&&u.pathname==='/api/config')
        return route.fulfill({headers:{'Access-Control-Allow-Origin':'http://localhost'},json:{auth_required:false,calendar_configured:false}});
      if(u.hostname==='localhost'&&(u.pathname==='/'||/^\/(assets|icons)\/[\w.-]+$/.test(u.pathname)))
        return route.fulfill({path:path.resolve(__dirname,'..',u.pathname==='/'?'index.html':u.pathname.slice(1))});
      return route.abort();
    });
    await context.addInitScript(({keys,raw,current})=>{
      if(localStorage.getItem('momo_precloud_crm_fixture'))return;
      localStorage.setItem('momo_precloud_crm_fixture','1');
      localStorage.setItem('momo_examples_removed_v1','1');
      localStorage.setItem('momo_data_schema_version','4');
      localStorage.setItem('momo_orders',JSON.stringify([current]));
      keys.forEach((key,i)=>localStorage.setItem(key,raw[i]));
      window.blockPreCloud=true;
      const add=IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add=function(record){
        if(this.name==='payloads'&&String(record.id).startsWith('precloud:')&&window.blockPreCloud)
          throw new DOMException('snapshot storage full','QuotaExceededError');
        return add.call(this,record);
      };
    },{keys,raw,current:order('current',750)});
    const page=await context.newPage();
    await page.goto('http://localhost/');
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.localSnapshotIssue.includes('舊版雲端連線副本未搬移'));
    const result=await page.evaluate(async keys=>{
      const app=window.__MOMO_QA_APP__;
      const saved=keys.map(key=>localStorage.getItem(key));
      const business=app.buildBusinessStorageEntries().map(([k])=>[k,localStorage.getItem(k)]);
      const first=app.backupSnapshots.find(row=>row.sourceKey===keys[0]);
      const fallback=(await app.readLocalSnapshotPayload(first)).momo_orders[0].amount;
      window.blockPreCloud=false;
      const store=app.localSnapshotStore;
      app.localSnapshotStore=async (...args)=>{
        const output=await store(...args);
        return Array.isArray(output)&&output[1]?.id===first.id?[output[0],{...output[1],json:'{}'}]:output;
      };
      const badRead=await app.refreshLocalBackupSnapshots();
      const protectedAfterMismatch=localStorage.getItem(keys[0])===saved[0];
      app.localSnapshotStore=store;
      const moved=await app.refreshLocalBackupSnapshots();
      const records=await app.localSnapshotStore('readonly',(_,data)=>data.getAll());
      return {saved,fallback,badRead,protectedAfterMismatch,moved,
        exact:keys.map(key=>records.find(record=>record.id.includes(key)).json),
        remaining:keys.map(key=>localStorage.getItem(key)),
        untouched:business.every(([k,v])=>localStorage.getItem(k)===v)};
    },keys);
    assert.deepEqual(result,{saved:raw,fallback:1600,badRead:false,protectedAfterMismatch:true,moved:true,exact:raw,
      remaining:[null,null],untouched:true});
    await page.reload();
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.backupSnapshots.filter(row=>row.format==='precloud-v1').length===2);
    const archives=await page.evaluate(async keys=>{
      const app=window.__MOMO_QA_APP__;
      const original=localStorage.getItem('momo_orders');
      const normalized=await app.readLocalSnapshotPayload(app.backupSnapshots.find(row=>row.sourceKey===keys[0]));
      const valid=app.validateDeviceBackup(normalized).ok;
      await app.createPreCloudBackup();
      const snapshots=app.backupSnapshots.filter(row=>row.reason==='pre_cloud_connect');
      const fresh=await app.readLocalSnapshotPayload(snapshots.find(row=>!row.format));
      return {valid,legacy:normalized.momo_orders[0].id,newest:fresh.momo_orders[0].id,count:snapshots.length,
        noLegacyWrite:keys.every(key=>localStorage.getItem(key)===null),unchanged:original===localStorage.getItem('momo_orders')};
    },keys);
    assert.deepEqual(archives,{valid:true,legacy:'saved-0',newest:'current',count:3,noLegacyWrite:true,unchanged:true});
    const guardedReload=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      const before=localStorage.getItem('momo_orders');
      const originals={authUser:app.authUser,authSession:app.authSession,cloudReady:app.cloudReady,cloudStatus:app.cloudStatus,
        restoreSupabaseSession:app.restoreSupabaseSession,fetchCloudSnapshot:app.fetchCloudSnapshot,
        findCloudReceiveConflict:app.findCloudReceiveConflict,applyCloudSnapshot:app.applyCloudSnapshot,
        createLocalBackupSnapshot:app.createLocalBackupSnapshot};
      let applied=false;
      try {
        Object.assign(app,{authUser:{id:'fake-owner'},authSession:{access_token:'fixture-only'},cloudReady:true,cloudStatus:'synced',
          restoreSupabaseSession:async()=>true, fetchCloudSnapshot:async()=>({orders:[]}),findCloudReceiveConflict:()=>false,
          createLocalBackupSnapshot:async()=>null,applyCloudSnapshot:()=>{applied=true;}});
        const ok=await app.reloadCloudData();
        return {ok,applied,unchanged:localStorage.getItem('momo_orders')===before};
      } finally {Object.assign(app,originals);}
    });
    assert.deepEqual(guardedReload,{ok:false,applied:false,unchanged:true});

    await page.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      window.detailBuilds=[];
      const detail=app.buildCrmCustomerDetails;
      app.buildCrmCustomerDetails=cust=>{window.detailBuilds.push(cust.id);return detail(cust);};
      app.customers=Array.from({length:60},(_,i)=>({id:'cust-'+i,name:'顧客測試'+i,gender:'女'}));
      app.orders=app.customers.map((cust,i)=>({id:'order-'+i,date:'2026-10-01',customerId:cust.id,customerName:cust.name,
        serviceName:'染髮',amount:800+i,paymentMethod:'現金',actualDurationMinutes:60}));
      app.prepaidLedger=[
        {id:'credit-a',customerId:'cust-1',date:'2026-10-01',signedAmount:500,bucket:'topup'},
        {id:'debit-a',customerId:'cust-1',date:'2026-10-02',signedAmount:-200,bucket:'debit'},
        {id:'credit-b',customerId:'cust-2',date:'2026-10-02',signedAmount:900,bucket:'topup'}
      ];
      app.crmFormulas={'cust-1':{color:'染膏 6A'}};
      app.activeTab='crm';
      app.crmViewMode='customers';
      app.crmSearchQuery='顧客測試1';
      window.beforeCrm=app.buildBusinessStorageEntries().map(([key])=>localStorage.getItem(key));
    });
    const card=page.locator('.crm-customer-card').filter({has:page.getByRole('heading',{name:'顧客測試1',exact:true})}).first();
    await card.waitFor();
    const summary=await page.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      const c=app.crmList.find(c=>c.id==='cust-1');
      return [app.crmList.length,c.count,c.totalSpent,c.prepaidBalance,app.expandedCrmDetails,window.detailBuilds];
    });
    assert.deepEqual(summary,[60,1,801,300,null,[]]);
    await card.locator('button[aria-expanded]').first().click();
    await card.getByText('顧客完整檔案',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>[window.detailBuilds.length,Object.keys(window.__MOMO_QA_APP__.crmEditDrafts).length]),[0,0]);
    const panel=page.locator('.crm-profile-panel');
    const openPane=label=>panel.getByRole('button',{name:label,exact:true}).click();
    await openPane('配方筆記');
    await panel.locator('textarea').fill('暫存偏好');
    await openPane('觀察');
    await openPane('配方筆記');
    assert.equal(await panel.locator('textarea').inputValue(),'暫存偏好');
    await openPane('還原');
    assert.equal(await panel.locator('textarea').inputValue(),'');
    assert.equal(await page.evaluate(()=>window.detailBuilds.length),0);
    await openPane('消費紀錄');
    await panel.getByText('消費時間線',{exact:true}).waitFor();
    const crm=await page.evaluate(()=>{
      const app=window.__MOMO_QA_APP__,d=app.expandedCrmDetails;
      return {builders:window.detailBuilds.slice(),orders:d.orderTimeline.map(o=>[o.id,o.amount,o.yieldPerHour]),
        prepaid:d.prepaidTimeline.map(e=>[e.id,e.balanceAfter]),
        formula:d.formulaTimeline.map(row=>row.title),services:d.servicePreferenceRows.length};
    });
    assert.deepEqual(crm,{builders:['cust-1'],orders:[['order-1',801,801]],
      prepaid:[['debit-a',300],['credit-a',500]],formula:['目前配方','染髮'],services:1});
    await page.getByRole('button',{name:'關閉 顧客測試1 的完整顧客檔案'}).click();
    assert.deepEqual(await page.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      return [app.expandedCrmDetails,window.detailBuilds,app.buildBusinessStorageEntries().map(([key])=>localStorage.getItem(key))];
    }),[null,['cust-1'],await page.evaluate(()=>window.beforeCrm)]);
    const find=page.getByRole('searchbox',{name:'搜尋顧客、服務或配方'});
    await find.fill('6a');
    assert.equal(await page.locator('.client-row').count(),1);
    await page.getByRole('button',{name:'重設條件'}).click();
    await page.evaluate(()=>{
      const a=window.__MOMO_QA_APP__;
      const example=a.orders.find(o=>o.customerId==='cust-1');
      a.orders.push(...[2,3].map(i=>({...example,id:'same-day-'+i})));
      a.orders.push({...a.orders.find(o=>o.customerId==='cust-2'),id:'other-day',date:'2026-10-04'});
      a.crmSortMode='visits';
    });
    assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.filteredCrmList[0].id),'cust-2');
    await page.evaluate(()=>{
      const a=window.__MOMO_QA_APP__;
      a.prepaidLedger.push(...Array.from({length:70},(_,i)=>({
        id:'more-'+i,customerId:'cust-3',date:'2026-10-10',signedAmount:10,bucket:'topup'
      })));
    });
    await page.getByRole('button',{name:'儲值帳本',exact:true}).click();
    assert.equal(await page.locator('.crm-ledger-row').count(),30);
    assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.prepaidLedgerSummary.balance),1900);
    await page.getByLabel('搜尋儲值顧客或服務').fill('顧客測試2');
    assert.equal(await page.locator('.crm-ledger-row').count(),1);
    assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.ledgerDisplay.balance),900);
    await page.evaluate(()=>{
      const a=window.__MOMO_QA_APP__;
      a.prepaidLedger.push({id:'qa-out',date:'2026-12-15',customerId:'cust-3',signedAmount:-100,kind:'debit',bucket:'debit',serviceName:'QA扣款',note:'=1+1'});
      window.originalLedger=JSON.stringify(a.prepaidLedger);
      window.exportFiles=[];
      const save=URL.createObjectURL.bind(URL);
      URL.createObjectURL=blob=>{window.exportFiles.push(blob);return save(blob)};
      HTMLAnchorElement.prototype.click=function(){window.exportName=this.download};
    });
    const exportRows=async()=>{
      await page.getByRole('button',{name:'匯出異動 CSV'}).click();
      const csv=await page.evaluate(()=>window.exportFiles.pop().text());
      assert.doesNotMatch(csv,/配方|喜好|回流狀態/);
      return csv.trim().split(/\r?\n/);
    };
    assert.equal((await exportRows()).length,2);
    const search=page.getByLabel('搜尋儲值顧客或服務');
    await search.fill('');
    const full=await exportRows();
    assert.equal(full.length,await page.evaluate(()=>JSON.parse(window.originalLedger).length+1));
    await search.fill('QA扣款');
    const filtered=await exportRows();
    assert.deepEqual(await page.evaluate(()=>{
      const a=window.__MOMO_QA_APP__;
      return [a.ledgerScope,a.ledgerDisplay.balance,a.ledgerSubtotal];
    }),[null,1800,-100]);
    assert.equal(filtered.length,2);
    assert.ok(full.includes(filtered[1]));
    assert.match(filtered[1],/"0","100","600","'=1\+1","qa-out"/);
    assert.match(await page.evaluate(()=>window.exportName),/儲值帳本.*篩選/);
    assert.ok(await page.evaluate(()=>JSON.stringify(window.__MOMO_QA_APP__.prepaidLedger)===window.originalLedger));
    assert.deepEqual(await page.evaluate(()=>window.__MOMO_QA_APP__.buildBusinessStorageEntries().map(([key])=>localStorage.getItem(key))),await page.evaluate(()=>window.beforeCrm));
    assert.deepEqual(await page.evaluate(async()=>{
      const a=window.__MOMO_QA_APP__;
      a.crmSearchQuery='顧客測試2';
      a.openCrmSegment('all');
      const cleared=a.crmSearchQuery;
      a.switchDirectory('insights');
      const restored=a.crmSearchQuery;
      a.selectedYear='2026';
      a.selectedMonth='11';
      a.openCustomerOrders('cust-2');
      await a.$nextTick();
      const all=a.periodCaption;
      a.shiftMonth(-1);
      const month=a.customerPeriod;
      const found=a.periodOrders.some(o=>o.id==='other-day');
      a.openPeriodPicker();
      await a.$nextTick();
      a.choosePeriod('09');
      const calls=[];
      a.syncFromApi=options=>calls.push(options.period);
      a.requestCalendarImport();
      await a.$nextTick();
      if(!a.$refs.calendarPicker.open || calls.length)throw Error('Expected a month prompt');
      a.calendarPickerYear='2025';
      a.pickCalendarMonth('03');
      return [cleared,restored,all,month,found,a.customerPeriod,a.selectedMonth,calls];
    }),['','顧客測試2','全部年份','2026-10',true,'2026-09','11',['2025-03']]);
    assert.deepEqual(writes,[]);
    console.log('Verified legacy pre-cloud archive migration and per-customer lazy CRM details in '+browserName);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
