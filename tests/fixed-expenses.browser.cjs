const assert=require('node:assert/strict');
const path=require('node:path');
const engine=require('playwright-core')[process.env.MOMO_BROWSER||'chromium'];
(async()=>{
  const browser=await engine.launch({headless:true});
  let saved=null;
  try {
    async function device(width) {
      const page=await browser.newPage({viewport:{width,height:850},serviceWorkers:'block'});
      page.setDefaultTimeout(6000);
      await page.route('**/*',route=>{
        const req=route.request(),url=new URL(req.url());
        if (url.hostname==='localhost' && url.pathname==='/rest/v1/fixed_expense_settings') {
          if(req.method()==='POST' && saved) return route.fulfill({status:409,json:{}});
          if(req.method()==='PATCH' && url.searchParams.get('revision')!=='eq.'+saved.revision) return route.fulfill({json:[]});
          if(req.method()!=='GET') saved={...saved,...req.postDataJSON()};
          return route.fulfill({json:saved?[saved]:[]});
        }
        if(url.pathname==='/api/config') return route.fulfill({headers:{'Access-Control-Allow-Origin':'http://localhost'},json:{auth_required:false,calendar_configured:false}});
        if(url.hostname==='localhost' && (url.pathname==='/'||url.pathname.startsWith('/assets/')))
          return route.fulfill({path:path.resolve(__dirname,'..',url.pathname==='/'?'index.html':url.pathname.slice(1))});
        return route.abort();
      });
      await page.goto('http://localhost/');
      await page.waitForFunction(()=>window.__MOMO_QA_APP__?.authLoading===false);
      await page.evaluate(()=>{
        const a=window.__MOMO_QA_APP__;
        Object.assign(a,{authConfig:{configured:true,supabaseUrl:'http://localhost',publishableKey:'fixture'},
          authSession:{access_token:'fixture'},authUser:{id:'test-owner'},selectedYear:'2026',selectedMonth:'12',
          activeTab:'expenses',operatingToday:'2026-12-20',expenses:[],orders:[{id:'test',date:'2026-12-02',serviceName:'剪髮',amount:94800,customerName:'Test',paymentMethod:'現金'}]});
      });
      await page.waitForFunction(()=>window.__MOMO_QA_APP__.fixedReady);
      return page;
    }
    const phone=await device(390),desktop=await device(1280);
    await phone.locator('.momo-expenses-page').getByRole('button',{name:'更多',exact:true}).click();
    await phone.locator('.fixed-manager summary').click();
    await phone.getByText('＋ 新增固定支出',{exact:true}).click();
    await phone.getByLabel('項目名稱',{exact:true}).fill('工作室房租');
    await phone.getByLabel('金額（NT$）',{exact:true}).fill('12000');
    await phone.getByText('儲存並同步',{exact:true}).click();
    await phone.getByText('已同步固定支出設定').waitFor();
    const state=page=>page.evaluate(()=>{const a=window.__MOMO_QA_APP__;return [a.expensesSummary.total,a.monthlySettlementSummary.expenses,a.annualMonthlyData[11].expenses,a.expenses.length]});
    assert.deepEqual(await state(phone),[54660,54660,54660,0]);
    assert.deepEqual(await phone.evaluate(()=>{
      const a=window.__MOMO_QA_APP__;
      const original=a.expenses;
      a.expenses=[{id:'misc',category:'其他',notes:'工作室房租',date:'2026-12-01',amount:250}];
      const result=[a.expensesSummary.total,a.monthlyReportCompleteness.label,a.annualCostStatus,
        a.backupComparableCounts().fixedRules,a.backupComparableCounts({}).fixedRules];
      a.expenses=original;
      return result;
    }),[54910,'同名支出待核對','同名支出待核對',1,null]);
    const backup=await phone.evaluate(()=>JSON.parse(JSON.stringify(window.__MOMO_QA_APP__.buildBackupData())));
    assert.equal(backup.momo_fixedSettings.rules.length,1);
    await desktop.evaluate(async()=>{const a=window.__MOMO_QA_APP__; await a.requestFixed();await a.requestFixed();});
    assert.deepEqual(await state(desktop),await state(phone));
    await desktop.evaluate(async()=>{const a=window.__MOMO_QA_APP__;a.editFixed(a.currentFixedRules[0]);a.fixedDraft.amount=10000;await a.saveFixed();});
    assert.equal(saved.revision,2);
    await phone.evaluate(async()=>{const a=window.__MOMO_QA_APP__;a.editFixed(a.currentFixedRules[0]);await a.saveFixed(true);});
    assert.equal(saved.revision,2);
    assert.ok(await phone.evaluate(()=>window.__MOMO_QA_APP__.fixedError));
    assert.deepEqual(await phone.evaluate(()=>{const a=window.__MOMO_QA_APP__;return [a.monthlyReportCompleteness.ready,a.expensesSummary.total]}),[false,54660]);
    await phone.evaluate(async()=>{const a=window.__MOMO_QA_APP__;await a.requestFixed();a.editFixed(a.currentFixedRules[0]);await a.saveFixed(true);});
    assert.equal(saved.revision,3);
    assert.deepEqual(await state(phone),[42660,42660,42660,0]);
    await phone.evaluate(async data=>{
      const a=window.__MOMO_QA_APP__;
      a.fixedDraft=null;
      await a.restoreBackupOnThisDevice(data,'json_import_restore');
      a.activeTab='safety';
    },backup);
    await phone.getByText('只補回缺少的設定並同步').click();
    await phone.waitForFunction(()=>window.__MOMO_QA_APP__.fixedRevision===4);
    assert.deepEqual(await state(phone),[54660,54660,54660,0]);
    assert.equal(await phone.evaluate(async data=>{
      const a=window.__MOMO_QA_APP__;
      await a.restoreBackupOnThisDevice(data,'json_import_restore');
      return a.missingFixed.length;
    },backup),0);
    assert.deepEqual(await state(phone),[54660,54660,54660,0]);
    // Waivers travel only with the recurring settings. Never create an expense or change another month.
    const ledger=page=>page.evaluate(()=>JSON.stringify([window.__MOMO_QA_APP__.orders,
      window.__MOMO_QA_APP__.expenses,localStorage.getItem('momo_orders'),localStorage.getItem('momo_expenses')]));
    const beforeWaiver=await ledger(phone);
    await phone.evaluate(()=>{window.__MOMO_QA_APP__.activeTab='expenses';});
    await phone.locator('.momo-expenses-page:not(.fade-enter-active) .auto-costs > button').click();
    await phone.getByRole('button',{name:'本月免繳',exact:true}).click();
    await phone.locator('.restore-fixed').waitFor();
    assert.deepEqual(await state(phone),[42660,42660,42660,0]);
    assert.equal(await ledger(phone),beforeWaiver);
    assert.deepEqual(await phone.evaluate(()=>window.__MOMO_QA_APP__.buildBackupData().momo_fixedSettings.rules[0].waivedMonths),['2026-12']);
    await desktop.evaluate(async()=>{const a=window.__MOMO_QA_APP__;await a.requestFixed();});
    assert.deepEqual(await state(desktop),await state(phone));
    await desktop.locator('.auto-costs > button').click();
    await desktop.locator('.restore-fixed').click();
    await desktop.locator('.waive-fixed').waitFor();
    assert.deepEqual(await state(desktop),[54660,54660,54660,0]);
    await phone.evaluate(async()=>{const a=window.__MOMO_QA_APP__;await a.requestFixed();});
    assert.deepEqual(await state(phone),await state(desktop));
    assert.equal(await ledger(phone),beforeWaiver);
    for(const page of [phone,desktop]){
      const result=await page.evaluate(async()=>{
        const a=window.__MOMO_QA_APP__,files=[];
        a.customers=[{id:'a',name:'小花 AAA123'},{id:'b',name:'小花 BBB456'}];
        a.crmFormulas={a:{color:'一'},b:{color:'二'}};
        a.orders=Array.from({length:22},(_,i)=>({id:'r'+i,customerId:i<2?'a':null,customerName:i<2?'小花':'小雪',
          date:'2026-12-02',serviceName:'剪髮',amount:2200,paymentMethod:'現金'}));
        a.orders.push({...a.orders[0],id:'prior',date:'2026-11-12',customerName:'小雪',customerId:null});
        a.crmProfileByTitleGroup[a.crmList[0].id]='b';
        a.openCustomerOrders('a');
        a.activeTab='expenses';
        const salary=a.ledgerKpis.momoSalary;
        a.downloadCSV=(name,h,rows)=>files.push(rows);
        a.exportCSV();a.exportCSV(true);a.exportCrmCSV();
        a.expenseSearchQuery='薪資';a.exportExpensesCSV();a.exportExpensesCSV(true);
        a.studioPick({kind:'order',item:a.orders[0]});
        await a.$nextTick();
        const single=a.filteredOrders.length;
        a.selectedMonth='11';await a.$nextTick();
        const crm=files[2][0];
        return [salary,files[0].length,files[0].reduce((n,r)=>n+r[5],0),files[1].length,
          crm[0],crm[3],crm[20],crm.at(-1),files[3].length,files[4].length,single,a.filteredOrders.length];
      });
      assert.deepEqual(result,[21780,22,48400,2,'b',1,'二',2,2,1,1,1]);
      await page.bringToFront();
      await page.waitForFunction(()=>!window.__MOMO_QA_APP__.fixedBusy);
      await page.evaluate(async()=>{const a=window.__MOMO_QA_APP__;await a.requestFixed();a.selectedMonth='12';a.activeTab='expenses';a.expenseSearchQuery='';});
      await page.waitForFunction(()=>window.__MOMO_QA_APP__.currentFixedRules[0]?.amount===12000);
      await page.locator('.momo-expenses-page:not(.fade-enter-active) .auto-costs > button[aria-expanded=true]').waitFor();
      await page.locator('.pay-fixed').first().click();
      await page.locator('.payment-choice select').waitFor();
      const amount=page.locator('.expense-form-sheet input[type=number]');
      await amount.fill('0');
      assert.equal(await amount.evaluate(el=>el.validity.rangeUnderflow),true);
      await page.evaluate(async()=>{await window.__MOMO_QA_APP__.addExpense();});
      assert.deepEqual(await state(page),[33780,33780,33780,0]);
      await amount.fill('11900');
      if(page===desktop) {
        // Enter through regular +支出 (not 登記付款) and change a template after hand editing.
        await page.evaluate(()=>{const a=window.__MOMO_QA_APP__;a.resetNewExpenseDraft();a.showExpenseForm=false;});
        await page.locator('.expense-form-sheet').waitFor({state:'hidden'});
        await page.getByRole('button',{name:'＋記支出',exact:true}).click();
        const preset=text=>page.locator('.expense-form-template-card').filter({hasText:text}).click();
        await preset('房租');
        await preset('水電瓦斯');
        const draft=()=>page.evaluate(()=>{const d=window.__MOMO_QA_APP__.newExpense;return [d.category,d.notes,d.amount,d.date]});
        assert.deepEqual(await draft(),['水電費','水電費',null,'2026-12-20']);
        await amount.fill('11900');
        await page.locator('.expense-form-sheet input[type=date]').fill('2026-12-12');
        await page.locator('.expense-form-sheet input[type=text]').fill('保留這段');
        await preset('房租');
        assert.deepEqual(await draft(),['房租','保留這段',11900,'2026-12-12']);
        const link=page.locator('.payment-choice select');
        assert.equal(await link.inputValue(),'');
        await page.evaluate(async()=>{await window.__MOMO_QA_APP__.addExpense();});
        assert.deepEqual(await state(page),[33780,33780,33780,0]);
        await link.selectOption('fixed:'+saved.rules[0].id+':2026-12');
      }
      await page.getByRole('button',{name:'新增支出',exact:true}).click();
      await page.locator('.payment-choice').waitFor({state:'hidden'});
      assert.deepEqual(await page.evaluate(()=>{const a=window.__MOMO_QA_APP__;return [a.expensesSummary.total,a.expenses.length,a.autoExpenses.length]}),[33680,1,1]);
      const review=await page.evaluate(async()=>{
        const a=window.__MOMO_QA_APP__;
        a.activeTab='report';a.reportViewMode='annual';a.reportAnalysisTab='monthly';
        a.orders=[{id:'q',customerName:'測試',amount:8000,date:'2026-10-01',paymentMethod:'現金',serviceName:'剪髮'}];
        a.expenses=[{id:'e',category:'材料費',amount:250,date:'2026-09-02',paymentMethod:'現金'}];
        a.prepaidLedger=[];
        await a.$nextTick();
        const backup=JSON.parse(JSON.stringify(a.buildBackupData()));
        backup.momo_orders[0].amount+=5000;
        backup.momo_expenses[0].amount-=100;
        const cloud=a.buildCloudRestorePreview({payload:backup});
        const delta=cloud.moneyRows.map(r=>r.delta);
        backup.momo_prepaidLedger=[{signedAmount:900},{signedAmount:-400}];
        const balance=a.restoreMoneyRows(backup)[2].delta;
        let csv;
        a.downloadSectionedCSV=(name,sections)=>csv=sections[0].rows;
        a.exportAnnualReport();
        return [csv[8][4],csv[9][4],delta,balance,a.orders[0].amount,a.expenses[0].amount];
      });
      await page.locator('.report-monthly-table tbody tr').first().waitFor();
      const cells=await page.locator('.report-monthly-table tbody tr td:nth-child(5)').allTextContents();
      assert.deepEqual([cells.slice(0,2),...review],[['—','待確認'],'—','待確認',[5000,-100,0],500,8000,250]);
    }
    console.log('Fixed settings, monthly costs and stale-write protection passed');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
