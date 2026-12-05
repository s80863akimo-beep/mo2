// Exercises real app startup against a fully mocked, read-only Supabase instance.
const assert = require('node:assert/strict');
const path = require('node:path');
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];
const owner='test-owner', time='2026-10-01T00:00:00Z';
const tables=['orders','customers','prepaid_ledger','expenses','inventory','crm_profiles','closeouts','service_configs'];
const tableRows={
  orders:[{id:'fixture-order',owner_id:owner,customer_id:'fixture-customer',customer_name_snapshot:'測試顧客',
    order_date:'2026-10-01',service_name:'剪髮',amount:650,payment_method:'現金',source:'manual',created_at:time,updated_at:time,version:1}],
  customers:[{id:'fixture-customer',owner_id:owner,name:'測試顧客',gender:'女',version:1,created_at:time,updated_at:time}],
  service_configs:[{owner_id:owner,name:'剪髮',duration_minutes:30,price:650,updated_at:time,version:1}]
};
let revision='00000000-0000-4000-a000-000000000001', markerUnavailable=false;

(async()=>{
  const browser=await engine.launch({executablePath:browserName==='chromium'?process.env.MOMO_CHROMIUM:undefined,headless:true});
  try {
    const context=await browser.newContext({viewport:{width:390,height:850},serviceWorkers:'block'});
    const reads=[], writes=[];
    await context.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=='GET'){writes.push(req.method());return route.abort();}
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
        return route.fulfill({json:(tableRows[table]||[]).slice(offset,offset+1000)});
      }
      if(url.pathname==='/'||/^\/(assets|icons)\/[\w.-]+$/.test(url.pathname))
        return route.fulfill({path:path.resolve(__dirname,'..',url.pathname==='/'?'index.html':url.pathname.slice(1))});
      return route.abort();
    });
    await context.addInitScript(()=>{
      if(localStorage.getItem('momo_startup_fixture')) return;
      localStorage.setItem('momo_startup_fixture','1');
      localStorage.setItem('momo_examples_removed_v1','1');
      localStorage.setItem('momo_data_schema_version','4');
      localStorage.setItem('momo_last_cloud_backup_at',new Date().toISOString());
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
    assert.deepEqual(reads.filter(name=>name!=='data_backups'),['auth','momo_cloud_sync_markers']);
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
    await page.waitForFunction(async()=>{
      const app=window.__MOMO_QA_APP__,p=await app.cloudStartupProofStore('readonly',s=>s.get(app.cloudStartupProofId(app.authUser.id)));
      return p?.baseline.orders['fixture-order'].version===2;
    });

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
    console.log('Verified startup skips business reads only for matching owner, cloud marker and clean local books in '+browserName);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
