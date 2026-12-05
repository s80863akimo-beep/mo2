// Use a disposable browser profile and fixture data only.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];

const order = (id, amount) => ({
  id, date:'2026-10-02', customerName:'測試來店', serviceName:'剪髮', amount, paymentMethod:'現金', gender:'女'
});
const payload = {
  schemaVersion:4, createdAt:'2026-10-03T00:00:00Z', momo_orders:[order('historical-order',1200)],
  momo_customers:[], momo_prepaidLedger:[], momo_expenses:[], momo_inventory:[], momo_crmNotes:{}
};
const legacy = [
  {id:'old-1', reason:'manual', createdAt:payload.createdAt, counts:{orders:1}, payload},
  {id:'old-2', reason:'closeout', createdAt:'2026-10-01T00:00:00Z', counts:{orders:1},
    payload:{...payload,momo_orders:[order('another-historical-order',800)]}}
];

(async()=>{
  const browser = await engine.launch({executablePath:browserName==='chromium' ? process.env.MOMO_CHROMIUM : undefined,headless:true});
  try {
    const context = await browser.newContext({viewport:{width:390,height:850},serviceWorkers:'block',acceptDownloads:true});
    const outgoingWrites = [];
    await context.route('**/*',route=>{
      const request=route.request(), url=new URL(request.url());
      if (request.method()!=='GET') {
        outgoingWrites.push([request.method(),url.pathname]);
        return route.abort();
      }
      if (url.origin==='http://127.0.0.1:8000' && url.pathname==='/api/config')
        return route.fulfill({headers:{'Access-Control-Allow-Origin':'http://localhost'},
          json:{auth_required:false,calendar_configured:false}});
      if (url.hostname==='localhost' && (url.pathname==='/' || /^\/(assets|icons)\/[\w.-]+$/.test(url.pathname)))
        return route.fulfill({path:path.resolve(__dirname,'..',url.pathname==='/'?'index.html':url.pathname.slice(1))});
      return route.abort();
    });
    await context.addInitScript(({legacy,current})=>{
      if(localStorage.getItem('momo_snapshots_fixture')) return;
      localStorage.setItem('momo_snapshots_fixture','1');
      localStorage.setItem('momo_data_schema_version','4');
      localStorage.setItem('momo_examples_removed_v1','1');
      localStorage.setItem('momo_orders',JSON.stringify([current]));
      localStorage.setItem('momo_backup_snapshots',JSON.stringify(legacy));
      window.blockSnapshotWrite = true;
      const add=IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add=function(record) {
        if(this.name==='payloads' && window.blockSnapshotWrite)
          throw new DOMException('Simulated snapshot quota', 'QuotaExceededError');
        return add.call(this,record);
      };
    },{legacy,current:order('current-order',1500)});
    const page=await context.newPage();
    await page.goto('http://localhost/');
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.localSnapshotIssue.includes('舊快照仍已保留'));
    const result=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      const keys=['momo_orders','momo_customers','momo_prepaidLedger','momo_expenses','momo_cloud_pending_write'];
      window.businessBefore=Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)]));
      const original=localStorage.getItem('momo_backup_snapshots');
      const old=app.backupSnapshots.find(row=>row.id==='old-1');
      const fallback=await app.readLocalSnapshotPayload(old);
      const partial=await app.localSnapshotStore('readonly',(meta,data)=>[meta.count(),data.count()]);
      window.blockSnapshotWrite=false;
      const store=app.localSnapshotStore;
      app.localSnapshotStore=async (...args)=>{
        const output=await store(...args);
        if (Array.isArray(output) && output[1]?.id==='old-1') return [output[0],{...output[1],json:'{}'}];
        return output;
      };
      const corruptAccepted=await app.refreshLocalBackupSnapshots();
      const unchangedAfterBadRead=localStorage.getItem('momo_backup_snapshots')===original;
      app.localSnapshotStore=store;
      const migrated=await app.refreshLocalBackupSnapshots();
      const currentUntouched=Object.entries(window.businessBefore).every(([key,value])=>localStorage.getItem(key)===value);
      return {original,fallback,partial,corruptAccepted,unchangedAfterBadRead,migrated,currentUntouched,
        legacyGone:localStorage.getItem('momo_backup_snapshots')===null, metadataOnly:app.backupSnapshots.every(row=>!row.payload)};
    });
    assert.deepEqual(result,{original:JSON.stringify(legacy),fallback:payload,partial:[0,0],corruptAccepted:false,
      unchangedAfterBadRead:true,migrated:true,currentUntouched:true,legacyGone:true,metadataOnly:true});

    await page.reload();
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.backupSnapshots.some(row=>row.id==='old-2'));
    const postReload=await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      const oldPayloads=await Promise.all(['old-1','old-2'].map(id=>app.readLocalSnapshotPayload(app.backupSnapshots.find(row=>row.id===id))));
      const account=localStorage.getItem('momo_orders');
      const normalSet=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value) {
        if(key==='momo_backup_snapshots' || key==='momo_last_backup_at')
          throw new DOMException('Simulated LocalStorage quota', 'QuotaExceededError');
        return normalSet.call(this,key,value);
      };
      try {
        for (let i=0; i<4; i++) {
          if(!await app.createLocalBackupSnapshot('manual',{silent:true})) throw Error('Independent backup write failed');
        }
      } finally {
        Storage.prototype.setItem=normalSet;
      }
      app.activeTab='safety';
      app.safetyLocalSnapshotLimit=30;
      return {oldPayloads, count:app.backupSnapshots.length, accountUnchanged:localStorage.getItem('momo_orders')===account,
        legacyGone:localStorage.getItem('momo_backup_snapshots')===null};
    });
    assert.deepEqual(postReload,{oldPayloads:legacy.map(row=>row.payload),count:6,accountUnchanged:true,legacyGone:true});
    const panel=page.locator('.safety-local-panel');
    if (!(await panel.isVisible())) await page.getByRole('button',{name:/備份與還原/}).click();
    const oldRow=panel.locator('.safety-backup-row').filter({hasText:/手動快照/}).last();
    const pendingDownload=page.waitForEvent('download');
    await oldRow.getByRole('button',{name:'下載',exact:true}).click();
    const downloaded=await pendingDownload;
    assert.deepEqual(JSON.parse(await fs.readFile(await downloaded.path(),'utf8')),payload);
    await oldRow.getByRole('button',{name:'還原',exact:true}).click();
    const confirm=page.getByRole('dialog',{name:'還原本機快照'});
    await confirm.getByRole('button',{name:'確認還原',exact:true}).click();
    await page.getByText(/本機快照已還原；雲端同步已暫停/).waitFor();
    assert.deepEqual(await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      const archives=await app.deviceRecoveryStore('readonly',store=>store.getAll());
      const guard=JSON.parse(localStorage.getItem('momo_cloud_restore_pending'));
      return {orders:JSON.parse(localStorage.getItem('momo_orders')).map(row=>[row.id,row.amount]), source:guard?.source,
        rollback:archives.some(item=>item.reason==='local_snapshot_restore'&&item.payload.momo_orders[0].id==='current-order'),
        snapshots:app.backupSnapshots.length};
    }),{orders:[['historical-order',1200]], source:'local_snapshot_restore', rollback:true, snapshots:6});
    assert.deepEqual(outgoingWrites,[]);
    console.log('Mobile snapshot migration, verification failures, quota isolation, reload, download and guarded restore passed in '+browserName);
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
