// All requests stay in this fixture. The fake server can commit a backup and lose its reply.
const assert = require('node:assert/strict');
const path = require('node:path');
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];

async function wireFixture(page) {
  await page.waitForFunction(() => window.__MOMO_QA_APP__?.calendarSyncConfigured === false);
  await page.evaluate(() => {
    const app = window.__MOMO_QA_APP__;
    Object.assign(app,{authUser:{id:'test-owner'},authSession:{access_token:'fixture-only'},
      cloudReady:true,cloudStatus:'synced',online:true,activeTab:'safety'});
    const key='fixture_server';
    const server=()=>JSON.parse(sessionStorage.getItem(key)||'{"uploads":0,"calls":[],"backups":{},"posts":0}');
    const save=state=>sessionStorage.setItem(key,JSON.stringify(state));
    window.fixtureServer=server;
    app.syncVersionedChanges=async()=>{
      const state=server(); state.uploads++;
      save(state);
      if (window.rejectUpload) throw Error('simulated upload failure');
    };
    app.pruneCloudBackups=async()=>{throw Error('simulated maintenance failure after confirmed backup');};
    app.fetchCloudBackupList=async()=>[];
    app.cloudRequest=async (table, options={})=>{
      if (table!=='data_backups') throw Error('Unexpected cloud table: '+table);
      const state=server();
      const method=options.method || 'GET';
      state.calls.push(method);
      if (method==='POST') {
        state.posts++;
        const payload=options.body[0], requestId=payload.integrity.backup_request_id;
        if (payload.owner_id!=='test-owner' || !requestId) throw Error('Wrong owner or missing retry token');
        if (state.posts===1) {save(state);throw Error('simulated backup rejected');}
        const result={id:1,created_at:payload.created_at,payload:payload.payload};
        state.backups[requestId]=result;
        save(state);
        if (state.posts===2) throw Error('simulated response lost after backup commit');
        return [result];
      }
      const params=new URLSearchParams(options.query);
      if (params.get('owner_id')!=='eq.test-owner') throw Error('Wrong retry owner');
      const requestId=params.get('integrity->>backup_request_id').slice(3);
      const match=state.backups[requestId];
      save(state);
      return match?[{id:match.id,created_at:match.created_at}]:[];
    };
  });
}

(async()=>{
  const browser=await engine.launch({executablePath:browserName==='chromium'?process.env.MOMO_CHROMIUM:undefined,headless:true});
  try {
    const context=await browser.newContext({viewport:{width:390,height:850},serviceWorkers:'block'});
    const blockedWrites=[];
    await context.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url());
      if(request.method()!=='GET'){blockedWrites.push(request.method());return route.abort();}
      if(url.origin==='http://127.0.0.1:8000' && url.pathname==='/api/config')
        return route.fulfill({headers:{'Access-Control-Allow-Origin':'http://localhost'},json:{auth_required:false,calendar_configured:false}});
      if(url.hostname==='localhost' && (url.pathname==='/' || /^\/(assets|icons)\/[\w.-]+$/.test(url.pathname)))
        return route.fulfill({path:path.resolve(__dirname,'..',url.pathname==='/'?'index.html':url.pathname.slice(1))});
      return route.abort();
    });
    await context.addInitScript(()=>{
      if(localStorage.getItem('fixture_cloud_backup')) return;
      localStorage.setItem('fixture_cloud_backup','1');
      localStorage.setItem('momo_data_schema_version','4');
      localStorage.setItem('momo_examples_removed_v1','1');
      localStorage.setItem('momo_orders',JSON.stringify([{id:'fixture-order',date:'2026-10-03',customerName:'假帳',
        serviceName:'剪髮',amount:650,paymentMethod:'現金',gender:'女'}]));
    });
    const page=await context.newPage();
    await page.clock.install({time:new Date('2026-12-05T08:00:00Z')});
    await page.goto('http://localhost/');
    await wireFixture(page);
    const uploaded=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      app.cloudLastSync=new Date().toISOString();
      app.markCloudPendingWrite('test-order');
      const raw=localStorage.getItem('momo_orders');
      const ok=await app.pushCloudSnapshot();
      const state=window.fixtureServer();
      return {ok,pending:localStorage.getItem('momo_cloud_pending_write'),status:app.cloudStatus,busy:app.cloudSyncInFlight,
        backup:app.backupStatus,uploads:state.uploads,posts:state.posts,same:raw===localStorage.getItem('momo_orders'),
        job:JSON.parse(localStorage.getItem('momo_cloud_backup_work_test-owner'))};
    });
    const {job,...result}=uploaded;
    assert.deepEqual(result,{ok:true,pending:null,status:'synced',busy:false,backup:'queued',uploads:1,posts:0,same:true});
    assert.deepEqual(Object.keys(job).sort(),['attempts','dueAt','id','owner']);
    await page.getByText(/^已同步 ·/).first().waitFor();
    await page.clock.fastForward(3000);
    await page.waitForFunction(()=>window.__MOMO_QA_APP__.backupStatus==='retrying');
    await page.getByText('雲端備份將自動重試',{exact:true}).first().waitFor();
    assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.cloudStatus),'synced');

    // An app restart keeps only retry metadata, not another copy of the accounts.
    await page.reload();
    await wireFixture(page);
    await page.evaluate(()=>window.__MOMO_QA_APP__.runStartupCloudBackup());
    await page.clock.fastForward(16000);
    await page.waitForFunction(()=>window.fixtureServer().posts===2 && window.__MOMO_QA_APP__.backupStatus==='retrying');
    await page.clock.fastForward(61000);
    await page.waitForFunction(()=>window.__MOMO_QA_APP__.backupStatus==='ready' && !localStorage.getItem('momo_cloud_backup_work_test-owner'));
    const retried=await page.evaluate(()=>{
      const app=window.__MOMO_QA_APP__,state=window.fixtureServer();
      return {uploads:state.uploads,posts:state.posts,calls:state.calls,backups:Object.keys(state.backups).length,status:app.cloudStatus,
        amount:JSON.parse(localStorage.getItem('momo_orders'))[0].amount,pending:localStorage.getItem('momo_cloud_pending_write')};
    });
    assert.deepEqual(retried,{uploads:1,posts:2,calls:['POST','GET','POST','GET'],backups:1,status:'synced',amount:650,pending:null});

    const failed=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      window.rejectUpload=true;
      app.markCloudPendingWrite('later-edit');
      const ok=await app.pushCloudSnapshot();
      return {ok,status:app.cloudStatus,pending:JSON.parse(localStorage.getItem('momo_cloud_pending_write'))?.reason,
        backup:localStorage.getItem('momo_cloud_backup_work_test-owner')};
    });
    assert.deepEqual(failed,{ok:false,status:'error',pending:'later-edit',backup:null});
    assert.deepEqual(blockedWrites,[]);
    console.log('Confirmed accounting upload precedes backup; retries survive reload and do not repeat confirmed writes in '+browserName);
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
