// Simulates both devices and the exact Supabase filter; never contacts production.
const assert = require('node:assert/strict');
const path = require('node:path');
const engineName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[engineName];
const owner = 'fixture-owner';
const date = '2026-10-01';
const at = '2026-10-01T00:00:00Z';
const rows = {
  expenses: ['online','offline','conflict','quota','locked','untouched'].map((id,i) => ({
    id, owner_id:owner, expense_date:id==='locked'?'2026-10-02':date, amount:100+i,
    category:'進貨', notes:id, payment_method:'現金', version:1, created_at:at, updated_at:at
  })),
  service_configs: [{owner_id:owner,name:'剪髮',duration_minutes:30,price:600,version:1,updated_at:at}],
  closeouts: []
};
const writes = [];
let revision = 1;
let failOffline = '';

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
        assert.equal(search.get('owner_id'),'eq.'+owner);
        const id=search.get('id')?.slice(3);
        if(request.method()==='DELETE') {
          assert.equal(table,'expenses');
          const version=Number(search.get('version')?.slice(3));
          const expenseDate=search.get('expense_date')?.slice(3);
          const row=rows.expenses.find(item=>item.id===id && item.version===version && item.expense_date===expenseDate);
          assert.ok(id && expenseDate && version>0);
          writes.push({id,version,expenseDate});
          if(id==='offline' && failOffline==='before') return route.fulfill({status:503,json:{code:'fixture-offline'}});
          if(row) { rows.expenses=rows.expenses.filter(item=>item!==row); revision++; }
          return id==='offline' && failOffline==='after' ? route.fulfill({status:503,json:{code:'fixture-lost-reply'}})
            : route.fulfill({json:row?[row]:[]});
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
      if(localStorage.getItem('momo_expense_fixture')) return;
      localStorage.setItem('momo_expense_fixture','1');
      localStorage.setItem('momo_automatic_cloud_backup','off');
      localStorage.setItem('momo_examples_removed_v1','1');
      localStorage.setItem('momo_data_schema_version','4');
      localStorage.setItem('momo_auth_session',JSON.stringify({access_token:'fixture-token',expires_at:Math.floor(Date.now()/1000)+3600}));
    });
    const page=await context.newPage();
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
    const phone=await openDevice();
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
    await phone.waitForFunction(()=>window.__MOMO_QA_APP__?.expenseDeletionError && !window.__MOMO_QA_APP__?.expenses.some(row=>row.id==='offline'));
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
    rows.closeouts=[{owner_id:owner,closeout_date:'2026-10-02',version:1}];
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
    console.log('Expense deletion: online without full-book readiness, second device, offline/reopen, lost reply, version conflict, lock, and local rollback passed ('+engineName+')');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
