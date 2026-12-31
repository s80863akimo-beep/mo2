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
      return 1;
    };
    app.fetchCloudBackupList=async()=>[];
    app.cloudRequest=async (table, options={})=>{
      if (table!=='data_backups') throw Error('Unexpected cloud table: '+table);
      const state=server();
      const method=options.method || 'GET';
      state.calls.push(method);
      if(method==='DELETE') throw Error('No automatic deletion is allowed');
      if (method==='POST') {
        state.posts++;
        const payload=options.body[0], requestId=payload.integrity.backup_request_id;
        if (payload.owner_id!=='test-owner' || !requestId) throw Error('Wrong owner or missing retry token');
        if (state.posts===1) {save(state);throw Error('simulated backup rejected');}
        const automatic=payload.integrity.backup_kind==='automatic-daily-v1';
        const id=1+Object.keys(state.backups).length;
        const result={id,created_at:payload.created_at, backup_date:payload.backup_date, integrity:payload.integrity};
        if(automatic && Object.values(state.backups).some(row=>row.backup_date===payload.backup_date&&row.integrity.backup_kind==='automatic-daily-v1'))
          throw Object.assign(Error('automatic backup already exists'),{code:'23505'});
        if(window.raceOtherDevice && automatic){
          window.raceOtherDevice=false;
          state.backups['other-device']={...result,integrity:{...result.integrity,backup_request_id:'other-device'}};
          save(state);
          throw Object.assign(Error('second device won the daily key'),{code:'23505'});
        }
        state.backups[requestId]=result;
        save(state);
        if(window.onBackupPost) window.onBackupPost();
        if (state.posts===2) throw Error('simulated response lost after backup commit');
        return [result];
      }
      const params=new URLSearchParams(options.query);
      if (params.get('owner_id')!=='eq.test-owner') throw Error('Wrong retry owner');
      const requestId=params.get('integrity->>backup_request_id')?.slice(3);
      const digested=params.get('integrity->>business_digest')==='not.is.null';
      const backupDay=params.get('backup_date')?.slice(3);
      const backupKind=params.get('integrity->>backup_kind')?.slice(3);
      const match=requestId?state.backups[requestId]:Object.values(state.backups).reverse().find(row=>
        (!digested||row.integrity?.business_digest)&&(!backupDay||row.backup_date===backupDay)&&(!backupKind||row.integrity?.backup_kind===backupKind));
      save(state);
      return match?[match]:[];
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
      Object.defineProperty(window, '__MOMO_QA_APP__', { configurable:true, set(app) { app.manualCloudMode=false; Object.defineProperty(window, '__MOMO_QA_APP__', {value:app, configurable:true}); } });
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
    assert.deepEqual(Object.keys(job).sort(),['attempts','dueAt','id','kind','owner']);
    assert.equal(job.kind,'auto');
    const overview=page.locator('.safety-overview-panel');
    await overview.getByText('雲端已同步',{exact:true}).waitFor();
    assert.equal(await overview.locator('dl').isVisible(), false);
    await overview.locator('.stage-history summary').click();
    await overview.locator('dl').waitFor();
    const syncedAt=await page.evaluate(()=>{const a=window.__MOMO_QA_APP__;return a.formatDateTime(a.cloudLastSync)});
    assert.equal(await overview.locator('dl > div').filter({hasText:'上次雲端同步成功'}).locator('dd').innerText(),syncedAt);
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
    assert.deepEqual(retried,{uploads:1,posts:2,calls:['GET','GET','POST','GET','GET','GET','POST','GET'],backups:1,status:'synced',amount:650,pending:null});

    const failed=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      window.rejectUpload=true;
      app.markCloudPendingWrite('later-edit');
      const ok=await app.pushCloudSnapshot();
      return {ok,status:app.cloudStatus,pending:JSON.parse(localStorage.getItem('momo_cloud_pending_write'))?.reason,
        backup:localStorage.getItem('momo_cloud_backup_work_test-owner')};
    });
    assert.deepEqual(failed,{ok:false,status:'error',pending:'later-edit',backup:null});

    const quiet=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      app.clearCloudPendingWrite();
      app.cloudStatus='synced';
      app.runStartupCloudBackup();
      const startupQueue=app.readCloudBackupWork();
      app.recordOperation('monthly_settlement_export','匯出月結','fixture');
      app.recordOperation('service_config_update','調整價目表','fixture');
      const logQueue=app.readCloudBackupWork();
      // Restart and sync with the same data, including harmless diagnostic metadata differences.
      app.orders[0].lastSyncedAt=new Date().toISOString();
      app.queueCloudBackup();
      await app.runQueuedCloudBackup({now:true});
      const posts=window.fixtureServer().posts;
      return {startupQueue,logQueue,queue:app.readCloudBackupWork(),posts,reminder:app.backupReminder.due};
    });
    assert.deepEqual(quiet,{startupQueue:null,logQueue:null,queue:null,posts:2,reminder:false});
    assert.equal(await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      return (await app.localSnapshotStore('readonly',store=>store.getAll())).length;
    }),0,'routine operations should not create full local snapshots');

    const deferred=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      app.orders[0].amount=800;
      app.queueCloudBackup();
      await app.runQueuedCloudBackup({now:true});
      return {posts:window.fixtureServer().posts,status:app.backupStatus,next:new Date(app.readCloudBackupWork().dueAt).toISOString(),reminder:app.backupReminder.due};
    });
    assert.deepEqual(deferred,{posts:2,status:'deferred',next:'2026-12-05T16:00:02.000Z',reminder:false});
    await page.evaluate(()=>{ window.raceOtherDevice=true; });
    await page.clock.fastForward(new Date(deferred.next).getTime()-await page.evaluate(()=>Date.now())+250);
    await page.waitForFunction(()=>!window.__MOMO_QA_APP__.readCloudBackupWork()&&window.fixtureServer().posts===3);
    const manual=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      app.setAutomaticCloudBackup(false);
      const disabled=app.queueCloudBackup();
      await app.handleBackupReminderAction();
      await app.createLocalBackupSnapshot('manual',{silent:true});
      return {disabled,rows:Object.values(window.fixtureServer().backups).map(row=>[row.backup_date,row.integrity.backup_kind]),
        local:app.backupSnapshotRows.length,deletes:window.fixtureServer().calls.filter(call=>call==='DELETE').length};
    });
    assert.deepEqual(manual,{disabled:false,rows:[['2026-12-05','automatic-daily-v1'],['2026-12-06','automatic-daily-v1'],['2026-12-06','manual-v1']],local:1,deletes:0});
    await page.reload();
    await wireFixture(page);
    await page.getByRole('button',{name:/備份與還原/}).click();
    const settings=page.getByRole('region',{name:'儲存與備份設定'});
    await settings.waitFor();
    assert.equal(await settings.getByRole('switch',{name:'這台裝置的自動雲端備份'}).getAttribute('aria-checked'),'false');
    await page.clock.fastForward(24*60*60*1000);
    const duringBackup=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      app.setAutomaticCloudBackup(true);
      app.orders[0].amount=900;
      app.queueCloudBackup();
      const first=app.readCloudBackupWork().id;
      window.onBackupPost=()=>{
        window.onBackupPost=null;
        app.orders[0].amount=910;
        app.queueCloudBackup();
      };
      const ok=await app.runQueuedCloudBackup({now:true});
      const followUp=app.readCloudBackupWork()?.id;
      await app.runQueuedCloudBackup({now:true});
      return {ok,newRequest:!!followUp&&followUp!==first,posts:window.fixtureServer().posts,status:app.backupStatus};
    });
    assert.deepEqual(duringBackup,{ok:true,newRequest:true,posts:5,status:'deferred'});
    assert.deepEqual(blockedWrites,[]);
    console.log('Confirmed accounting upload precedes backup; retries survive reload and do not repeat confirmed writes in '+browserName);
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
