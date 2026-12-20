// Exercises real app startup and per-row uploads against a disposable Supabase fixture.
const assert = require('node:assert/strict');
const path = require('node:path');
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];
const owner='test-owner', time='2026-10-01T00:00:00Z';
const tables=['orders','customers','prepaid_ledger','expenses','inventory','crm_profiles','closeouts','service_configs'];
const tableRows={
  orders:[{id:'fixture-order',owner_id:owner,customer_id:'fixture-customer',customer_name_snapshot:'測試顧客',
    order_date:'2026-10-01',service_name:'剪髮',amount:650,payment_method:'現金',source:'manual',created_at:time,updated_at:time,version:1}],
  customers:[{id:'fixture-customer',owner_id:owner,name:'測試顧客',gender:'女',archived_at:null,merged_into_customer_id:null,
    version:1,created_at:time,updated_at:time}],
  expenses:[{id:'fixture-expense',owner_id:owner,expense_date:'2026-10-01',category:'進貨',amount:100,
    payment_method:'現金',notes:'',created_at:time,updated_at:time,version:1}],
  service_configs:[{owner_id:owner,name:'剪髮',duration_minutes:30,price:650,updated_at:time,version:1}]
};
let revision='00000000-0000-4000-a000-000000000001', markerUnavailable=false, allowEdits=false;

(async()=>{
  const browser=await engine.launch({executablePath:browserName==='chromium'?process.env.MOMO_CHROMIUM:undefined,headless:true});
  try {
    const context=await browser.newContext({viewport:{width:390,height:850},serviceWorkers:'block'});
    const reads=[], writes=[];
    const routeFixture = route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=='GET'){
        const table=url.pathname.split('/').at(-1);
        if(allowEdits && req.method()==='POST' && ['expenses','orders','customers','inventory'].includes(table) && url.pathname.startsWith('/cloud-fixture/rest/v1/')) {
          assert.equal(req.headers().authorization,'Bearer fixture-access');
          assert.equal(url.searchParams.get('on_conflict'),'id');
          assert.match(req.headers().prefer,/ignore-duplicates/);
          const confirmed=[];
          for(const row of req.postDataJSON()) {
            assert.equal(row.owner_id,owner);
            const existing=(tableRows[table]||[]).some(item=>item.id===row.id);
            writes.push({table,id:row.id,amount:row.amount,method:'POST',changed:!existing});
            if(!existing) { (tableRows[table] ||= []).push(row); confirmed.push(row); }
          }
          return route.fulfill({json:confirmed});
        }
        if(allowEdits && req.method()==='PATCH' && url.pathname==='/cloud-fixture/rest/v1/orders'){
          assert.equal(url.searchParams.get('owner_id'),'eq.'+owner);
          const row=tableRows.orders.find(row=>url.searchParams.get('id')==='eq.'+row.id);
          assert.ok(row);
          const expected=Number(url.searchParams.get('version')?.slice(3));
          const changed=expected===row.version;
          writes.push({table:'orders',version:expected,amount:req.postDataJSON().amount,changed});
          if(changed) Object.assign(row,req.postDataJSON(),{version:row.version+1});
          return route.fulfill({json:changed?[row]:[]});
        }
        if(allowEdits && req.method()==='PATCH' && url.pathname==='/cloud-fixture/rest/v1/expenses'){
          assert.equal(url.searchParams.get('owner_id'),'eq.'+owner);
          const id=url.searchParams.get('id')?.slice(3), version=Number(url.searchParams.get('version')?.slice(3));
          const matched=tableRows.expenses.find(row=>row.id===id && row.version===version);
          writes.push({table:'expenses',id,version,amount:req.postDataJSON().amount,method:'PATCH',changed:!!matched});
          if(matched) Object.assign(matched,req.postDataJSON(),{version:version+1});
          return route.fulfill({json:matched?[matched]:[]});
        }
        writes.push(req.method());return route.abort();
      }
      if(url.origin==='http://127.0.0.1:8000' && url.pathname==='/api/config')
        return route.fulfill({headers:{'Access-Control-Allow-Origin':'http://localhost'},json:{
          auth_configured:true,auth_required:true,calendar_configured:false,
          supabase_url:'http://localhost/cloud-fixture',supabase_publishable_key:'fixture-publishable'
        }});
      if(url.hostname!=='localhost') return route.abort();
      if(url.pathname==='/cloud-fixture/auth/v1/user'){
        reads.push('auth');
        return route.fulfill({json:{id:owner}});
      }
      if(url.pathname.startsWith('/cloud-fixture/rest/v1/')){
        const table=url.pathname.split('/').at(-1);
        assert.equal(req.headers().authorization,'Bearer fixture-access');
        assert.equal(url.searchParams.get('owner_id'),'eq.'+owner);
        reads.push(table);
        if(table==='momo_cloud_sync_markers') return markerUnavailable
          ? route.fulfill({status:404,json:{code:'PGRST205'}})
          : route.fulfill({json:[{owner_id:owner,table_name:'orders',revision}]});
        const offset=Number(url.searchParams.get('offset')||0);
        const id=url.searchParams.get('id');
        return route.fulfill({json:(tableRows[table]||[]).filter(row=>!id||id==='eq.'+row.id).slice(offset,offset+1000)});
      }
      if(url.pathname==='/'||/^\/(assets|icons)\/[\w.-]+$/.test(url.pathname))
        return route.fulfill({path:path.resolve(__dirname,'..',url.pathname==='/'?'index.html':url.pathname.slice(1))});
      return route.abort();
    };
    await context.route('**/*',routeFixture);
    await context.addInitScript(()=>{
      Object.defineProperty(window, '__MOMO_QA_APP__', { configurable:true, set(app) { app.manualCloudMode=false; Object.defineProperty(window, '__MOMO_QA_APP__', {value:app, configurable:true}); } });
      if(localStorage.getItem('momo_startup_fixture')) return;
      localStorage.setItem('momo_startup_fixture','1');
      localStorage.setItem('momo_examples_removed_v1','1');
      localStorage.setItem('momo_data_schema_version','4');
      localStorage.setItem('momo_last_cloud_backup_at',new Date().toISOString());
      localStorage.setItem('momo_automatic_cloud_backup','off');
      localStorage.setItem('momo_auth_session',JSON.stringify({access_token:'fixture-access',expires_at:Math.floor(Date.now()/1000)+3600}));
    });
    const page=await context.newPage();
    const ready=()=>page.waitForFunction(()=>window.__MOMO_QA_APP__?.cloudReady===true&&window.__MOMO_QA_APP__.authLoading===false);
    const waitProof=()=>page.evaluate(async expectedRevision=>{
      // waitForFunction treats a returned Promise as truthy, even if it resolves to an empty record.
      const deadline=Date.now()+7000;
      do {
        const app=window.__MOMO_QA_APP__;
        if(app?.cloudReady){
          const proof=await app.cloudStartupProofStore('readonly',store=>store.get(app.cloudStartupProofId(app.authUser.id)));
          if(proof?.marker.includes(expectedRevision)) return;
        }
        await new Promise(resolve=>setTimeout(resolve,25));
      }while(Date.now()<deadline);
      throw new Error('The expected verified startup proof was not persisted');
    },revision);
    const businessReads=()=>reads.filter(table=>tables.includes(table));
    await page.goto('http://localhost/');
    await ready();
    await waitProof();
    assert.deepEqual([...new Set(businessReads())].sort(),[...tables].sort());
    const prior=await page.evaluate(()=>localStorage.getItem('momo_orders'));

    reads.length=0;
    await page.reload();
    await ready();
    assert.deepEqual(businessReads(),[]);
    // Fixed settings have a separate revision, not part of the accounting snapshot.
    assert.deepEqual(reads.filter(name=>name!=='data_backups').sort(),['auth','fixed_expense_settings','momo_cloud_sync_markers']);
    assert.deepEqual(await page.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      return {amount:app.orders[0].amount,same:localStorage.getItem('momo_orders'),version:app.cloudBaseline.orders['fixture-order'].version,
        unuploaded:app.hasLocalVersionedChanges(),message:app.cloudMessage};
    }),{amount:650,same:prior,version:1,unuploaded:false,message:'已確認雲端無新變更'});

    reads.length=0;
    revision='00000000-0000-4000-a000-000000000002';
    Object.assign(tableRows.orders[0],{amount:900,version:2});
    await page.reload();
    await ready();
    assert.ok(businessReads().includes('orders'));
    assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.orders[0].amount),900);
    await waitProof();

    // A missing cloud marker is not equivalent to a matching marker.
    reads.length=0;
    markerUnavailable=true;
    await page.reload();
    await ready();
    assert.ok(businessReads().includes('orders'));
    markerUnavailable=false;

    // A mismatch in local books should not be hidden just because the cloud marker stayed still.
    reads.length=0;
    await page.evaluate(()=>{
      const orders=JSON.parse(localStorage.getItem('momo_orders'));
      orders[0].amount=920;
      localStorage.setItem('momo_orders',JSON.stringify(orders));
    });
    await page.reload();
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.cloudStatus==='receive_review');
    assert.ok(businessReads().includes('orders'));
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('momo_orders'))[0].amount),920);

    reads.length=0;
    await page.evaluate(()=>localStorage.setItem('momo_cloud_pending_write',JSON.stringify({ownerId:'test-owner',reason:'fixture-edit'})));
    await page.reload();
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.cloudStatus==='receive_review');
    assert.ok(businessReads().includes('orders')&&!reads.includes('momo_cloud_sync_markers'));
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('momo_orders'))[0].amount),920);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('momo_cloud_pending_write')).reason),'fixture-edit');
    assert.deepEqual(writes,[]);

    // A normal save uploads without presenting a choice. The stored version then allows restart-safe uploads.
    allowEdits=true;
    await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      const orders=JSON.parse(localStorage.getItem('momo_orders'));
      orders[0].amount=900;
      localStorage.setItem('momo_orders',JSON.stringify(orders));
      localStorage.removeItem('momo_cloud_pending_write');
      await app.cloudStartupProofStore('readwrite',store=>store.delete(app.cloudStartupProofId(app.authUser.id)));
    });
    await page.reload();
    await ready();
    const awaitCheckpoint=()=>page.evaluate(async()=>{
      for(let i=0;i<150;i++){
        const app=window.__MOMO_QA_APP__;
        const checkpoint=await app.cloudStartupProofStore('readonly',store=>store.get(app.cloudStartupProofId(app.authUser.id)));
        if(checkpoint?.syncAt===app.cloudLastSync && !app.cloudPendingWrite) return;
        await new Promise(resolve=>setTimeout(resolve,25));
      }
      throw Error('Missing restart baseline');
    });
    await awaitCheckpoint();
    await page.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      app.orders[0].amount=930;
      return app.saveOrders();
    });
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.cloudStatus==='synced' && !window.__MOMO_QA_APP__?.cloudPendingWrite);
    assert.deepEqual(writes,[{table:'orders',version:2,amount:930,changed:true}]);
    await awaitCheckpoint();

    const saveOffline=amount=>page.evaluate(async amount=>{
      const app=window.__MOMO_QA_APP__;
      app.online=false;
      app.orders[0].amount=amount;
      await app.saveOrders();
      if(!app.cloudPendingWrite || app.cloudSyncTimer) throw Error('Offline edit did not stay pending');
    },amount);
    await saveOffline(970);
    assert.equal(tableRows.orders[0].amount,930);
    Object.assign(tableRows.expenses[0],{amount:175,version:2});
    await page.reload();
    await page.waitForFunction(()=>{
      const app=window.__MOMO_QA_APP__;
      return app?.cloudReady && app.cloudStatus==='synced' && !app.cloudPendingWrite && app.expenses[0]?.amount===175;
    });
    assert.deepEqual(writes.slice(1),[{table:'orders',version:3,amount:970,changed:true}]);
    assert.equal(tableRows.expenses[0].amount,175);
    await awaitCheckpoint();

    // A genuinely concurrent change must not take the current cloud version as permission to overwrite.
    await saveOffline(990);
    Object.assign(tableRows.orders[0],{amount:1080,version:5});
    await page.reload();
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.cloudConflict?.key==='fixture-order');
    assert.deepEqual(writes.at(-1),{table:'orders',version:4,amount:990,changed:false});
    assert.equal(tableRows.orders[0].amount,1080);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('momo_orders'))[0].amount),990);
    assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.showLocalOrdersDuringReview),true);
    await page.getByRole('button',{name:'用這台的版本覆蓋雲端這一筆'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'使用雲端覆蓋這台'}).count(),0);
    await page.getByRole('button',{name:'用這台的版本覆蓋雲端這一筆'}).click();
    await page.getByRole('button',{name:'確認，只處理這筆'}).click();
    await page.waitForFunction(()=>{
      const app=window.__MOMO_QA_APP__;
      return app?.cloudReady && app.cloudStatus==='synced' && !app.cloudPendingWrite && !app.cloudConflict;
    });
    assert.deepEqual(writes.at(-1),{table:'orders',version:5,amount:990,changed:true});
    await awaitCheckpoint();

    // Upgrade from a device without a new checkpoint: use only the original unchanged version of its existing row.
    await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      await app.cloudStartupProofStore('readwrite',store=>store.delete(app.cloudStartupProofId(app.authUser.id)));
    });
    await saveOffline(1010);
    await page.reload();
    await page.waitForFunction(()=>{
      const app=window.__MOMO_QA_APP__;
      return (app?.cloudReady && app.cloudStatus==='synced' && !app.cloudPendingWrite && app.orders[0]?.amount===1010)
        || app?.cloudReceiveReview;
    });
    assert.deepEqual(await page.evaluate(snapshot=>{
      const app=window.__MOMO_QA_APP__;
      return {review:!!app.cloudReceiveReview, status:app.cloudStatus, differences:Object.entries(app.buildCloudPayloads()).filter(([table])=>table!=='crm_profiles').flatMap(([table, rows])=>
        rows.filter(row=>!app.comparableCloudRow(table,row,snapshot[table]?.find(other=>app.cloudRowKey(table,row)===app.cloudRowKey(table,other))))
          .map(row=>[table,row.id||row.name]))};
    },tableRows),{review:false,status:'synced',differences:[]});
    assert.deepEqual(writes.at(-1),{table:'orders',version:6,amount:1010,changed:true});
    assert.ok(writes.every(write=>write.table==='orders'),'No ledger, unrelated row, or backup writes');
    assert.equal(tableRows.expenses[0].amount,175);
    const newExpense=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      app.online=false;
      await app.cloudStartupProofStore('readwrite',store=>store.delete(app.cloudStartupProofId(app.authUser.id)));
      Object.assign(app.newExpense,{date:'2026-11-05',category:'進貨',amount:360,paymentMethod:'現金',notes:'手機離線支出'});
      await app.addExpense();
      return app.expenses.find(row=>row.notes==='手機離線支出').id;
    });
    assert.ok(!tableRows.expenses.some(row=>row.id===newExpense));
    await page.reload();
    await page.waitForFunction(()=>{
      const app=window.__MOMO_QA_APP__;
      return app?.cloudReady && app.cloudStatus==='synced' && !app.authLoading && !app.cloudPendingWrite;
    });
    assert.equal(tableRows.expenses.find(row=>row.id===newExpense).amount,360);
    assert.deepEqual(writes.filter(row=>row.id===newExpense),[{table:'expenses',id:newExpense,amount:360,method:'POST',changed:true}]);

    const newOrder=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      app.online=false;
      await app.cloudStartupProofStore('readwrite',store=>store.delete(app.cloudStartupProofId(app.authUser.id)));
      const expense=app.expenses.find(row=>row.id==='fixture-expense');
      app.beginExpenseDraft(expense).amount=205;
      if(!app.saveExpenseDraft(expense)) throw Error('Ordinary expense edit did not save');
      Object.assign(app.newOrder,{date:'2026-11-05',customerId:'',customerName:'新測試顧客',gender:'女',serviceName:'剪髮',paymentMethod:'現金'});
      await app.$nextTick();
      app.newOrder.amount=23000;
      const saved=await app.addOrder();
      if(!saved || app.confirmModal.show) throw Error('Ordinary cash entry did not save directly: '+app.toast.message);
      return app.orders.find(row=>row.amount===23000).id;
    });
    Object.assign(tableRows.orders.find(row=>row.id==='fixture-order'),{amount:1320,version:8});
    await page.reload();
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.cloudReceiveReview?.otherEditsPending===true);
    assert.equal(tableRows.orders.find(row=>row.id===newOrder).amount,23000);
    assert.equal(tableRows.orders.find(row=>row.id==='fixture-order').amount,1320);
    assert.equal(tableRows.expenses.find(row=>row.id==='fixture-expense').amount,205);
    assert.deepEqual(writes.filter(row=>row.id==='fixture-expense'),[{table:'expenses',id:'fixture-expense',version:2,amount:205,method:'PATCH',changed:true}]);
    assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.orders.find(row=>row.id==='fixture-order').amount),1010);
    assert.equal(tableRows.customers.filter(row=>row.name==='新測試顧客').length,1);
    await page.evaluate(()=>window.__MOMO_QA_APP__.retryDeviceCloudSync());
    assert.equal(writes.filter(row=>row.id===newOrder).length,1);
    assert.equal(tableRows.orders.filter(row=>row.id===newOrder).length,1);
    assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.cloudReceiveReview.pendingConflict),null,
      'Do not offer overwrite choices for an old difference with no evidence of a local edit');

    // Set up a previously synced Calendar row. There is a real disagreement on an expense,
    // but it must not hold up the Calendar order edit or an unrelated inventory creation.
    tableRows.orders.push({...tableRows.orders[0],id:'fixture-calendar',source:'google_calendar',source_event_id:'fixture-event',
      external_order_id:'CAL123',sync_status:'active',amount:650,version:1});
    const inventoryId=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      while(app.cloudStatus==='loading') await new Promise(resolve=>setTimeout(resolve,30));
      const at=new Date().toISOString();
      const fixture=await app.fetchCloudSnapshot();
      if(!await app.receiveCloudSnapshot(fixture,{establishAt:at})) throw Error('Fixture baseline not established');
      Object.assign(app,{cloudReceiveReview:null,cloudReady:true,cloudLastSync:at,online:false});
      await app.cloudStartupProofStore('readwrite',store=>store.delete(app.cloudStartupProofId(app.authUser.id)));
      const calendar=app.orders.find(row=>row.id==='fixture-calendar');
      app.orderEditDraft(calendar).amount=720;
      if(!await app.saveOrderDraft(calendar)) throw Error('Calendar edit did not save: '+app.toast.message);
      const expense=app.expenses.find(row=>row.id==='fixture-expense');
      app.beginExpenseDraft(expense).amount=280;
      if(!app.saveExpenseDraft(expense)) throw Error('Conflicting local edit did not save');
      Object.assign(app.newInventory,{name:'手機新增測試品',stock:2,notes:''});
      await app.addInventoryItem();
      return app.inventory.find(row=>row.name==='手機新增測試品').id;
    });
    Object.assign(tableRows.expenses[0],{amount:390,version:4});
    const beforeIndependent=writes.length;
    await page.reload();
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.cloudReceiveReview?.pendingConflict?.key==='fixture-expense');
    assert.deepEqual(writes.slice(beforeIndependent),[
      {table:'inventory',id:inventoryId,amount:undefined,method:'POST',changed:true},
      {table:'orders',version:1,amount:720,changed:true}
    ]);
    assert.equal(tableRows.orders.find(row=>row.id==='fixture-calendar').external_order_id,'CAL123');
    assert.equal(tableRows.expenses[0].amount,390);
    assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.expenses.find(row=>row.id==='fixture-expense').amount),280);
    await page.evaluate(()=>{window.__MOMO_QA_APP__.activeTab='orders';});
    await page.getByRole('button',{name:'比較這一筆'}).click();
    await page.getByRole('button',{name:'採用雲端這一筆'}).click();
    await page.getByRole('button',{name:'確認，只處理這筆'}).click();
    await page.waitForFunction(()=>{
      const app=window.__MOMO_QA_APP__;
      return app?.cloudReady && !app.cloudPendingWrite && !app.cloudConflict && app.expenses.find(row=>row.id==='fixture-expense')?.amount===390;
    });
    assert.equal(writes.length,beforeIndependent+2);

    // In a running app, encountering a conflicting order first must still send another row.
    Object.assign(tableRows.orders[0],{amount:1110,version:9});
    const beforeOnline=writes.length;
    await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      app.orders.find(row=>row.id==='fixture-order').amount=1100;
      await app.saveOrders();
      const expense=app.expenses.find(row=>row.id==='fixture-expense');
      app.beginExpenseDraft(expense).amount=410;
      if(!app.saveExpenseDraft(expense)) throw Error('Online expense edit did not save');
      app.clearQueuedCloudSync();
      await app.pushCloudSnapshot();
    });
    assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.cloudConflict?.key), 'fixture-order', JSON.stringify(writes.slice(beforeOnline)));
    assert.deepEqual(writes.slice(beforeOnline),[
      {table:'orders',version:8,amount:1100,changed:false},
      {table:'expenses',id:'fixture-expense',version:4,amount:410,method:'PATCH',changed:true}
    ]);
    assert.equal(tableRows.orders[0].amount,1110);
    assert.equal(tableRows.expenses[0].amount,410);

    const openDevice=async()=>{
      const client=await browser.newContext({viewport:{width:390,height:850},serviceWorkers:'block'});
      await client.route('**/*',routeFixture);
      await client.addInitScript(()=>{
        localStorage.setItem('momo_examples_removed_v1','1');
        localStorage.setItem('momo_data_schema_version','4');
        localStorage.setItem('momo_automatic_cloud_backup','off');
        localStorage.setItem('momo_auth_session',JSON.stringify({access_token:'fixture-access',expires_at:Math.floor(Date.now()/1000)+3600}));
      });
      const device=await client.newPage();
      await device.goto('http://localhost/');
      await device.waitForFunction(()=>window.__MOMO_QA_APP__?.cloudReady && !window.__MOMO_QA_APP__.authLoading);
      return device;
    };
    const sending=await openDevice(), receiving=await openDevice();
    const beforeManual=writes.length;
    await sending.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      const row=app.expenses.find(item=>item.id==='fixture-expense');
      app.beginExpenseDraft(row).amount=460;
      app.saveExpenseDraft(row);
    });
    await receiving.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      const row=app.orders.find(item=>item.id==='fixture-order');
      row.amount=1120;
      await app.saveOrders();
    });
    await sending.reload();
    await sending.waitForFunction(()=>window.__MOMO_QA_APP__?.cloudReceiveReview && !window.__MOMO_QA_APP__.authLoading);
    assert.equal(writes.length,beforeManual,'Saving and reopening must not write cloud data');
    assert.equal(tableRows.expenses[0].amount,410);
    await sending.evaluate(()=>{window.__MOMO_QA_APP__.activeTab='safety';});
    const safety = sending.locator('.momo-safety-page');
    await safety.getByText('已存本機，待上傳',{exact:true}).waitFor();
    assert.doesNotMatch(await safety.innerText(),/本機與雲端資料不同|已處理可安全上傳|項待確認/);
    assert.ok(await safety.getByRole('button',{name:'上傳',exact:true}).isEnabled());
    await sending.evaluate(()=>{window.__MOMO_QA_APP__.activeTab='expenses';});
    const quickUpload=sending.locator('.studio-upload-bar');
    await quickUpload.getByRole('button',{name:'上傳',exact:true}).click();
    await sending.waitForFunction(()=>window.__MOMO_QA_APP__?.manualUploadReceipt?.count===1 && !window.__MOMO_QA_APP__.manualUpload);
    await quickUpload.waitFor({state:'detached',timeout:5000});
    await sending.getByText(/^已上傳 \d\d:\d\d · 雲端確認 1 筆/).waitFor({timeout:5000});
    assert.equal(tableRows.expenses[0].amount,460);
    assert.equal(writes.length,beforeManual+1);
    revision='00000000-0000-4000-a000-000000000020';
    await receiving.evaluate(()=>window.__MOMO_QA_APP__.checkRemoteVersions());
    assert.deepEqual(await receiving.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      return [app.expenses.find(row=>row.id==='fixture-expense').amount,app.orders.find(row=>row.id==='fixture-order').amount,!!app.cloudPendingWrite];
    }),[460,1120,true]);
    assert.equal(tableRows.orders[0].amount,1110);
    console.log('Verified independent uploads and single-row decisions in '+browserName);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
