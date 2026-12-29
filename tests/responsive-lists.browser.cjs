// Exercise both layouts in an isolated browser; no production requests are allowed.
const assert = require('node:assert/strict');
const path = require('node:path');
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];
const expenseFixture = [
  { id:'expense-1', date:'2026-11-06', category:'進貨', notes:'洗髮材料', amount:250, paymentMethod:'現金' },
  { id:'expense-2', date:'2026-11-06', category:'進貨', notes:'染膏測試', amount:300, paymentMethod:'非現金' },
  { id:'expense-3', date:'2026-11-05', category:'其他', notes:'其他材料', amount:700, paymentMethod:'非現金' }
];
const inventoryFixture = [
  { id:'stock-1', name:'洗髮精', notes:'測試補貨', stock:10, minStock:3 },
  { id:'stock-2', name:'護髮品', notes:'未補貨', stock:0, minStock:3 },
  { id:'stock-3', name:'染膏', notes:'染髮專用', stock:7, minStock:3 }
];
const businessKeys = ['momo_expenses','momo_inventory','momo_orders','momo_customers','momo_prepaidLedger'];

(async()=>{
  const browser = await engine.launch({headless:true, executablePath:browserName==='chromium'?process.env.MOMO_CHROMIUM:undefined});
  try {
    const context = await browser.newContext({viewport:{width:390,height:850},serviceWorkers:'block'});
    const unexpectedWrites = [];
    await context.route('**/*', route=>{
      const req=route.request(), url=new URL(req.url());
      if (req.method() !== 'GET') {
        unexpectedWrites.push(req.method());
        return route.abort();
      }
      if (url.pathname === '/api/config' && ['localhost','127.0.0.1'].includes(url.hostname))
        return route.fulfill({headers:{'Access-Control-Allow-Origin':'http://localhost'},json:{auth_required:false,calendar_configured:false}});
      if (url.hostname === 'localhost' && (url.pathname === '/' || /^\/(assets|icons)\/[\w.-]+$/.test(url.pathname)))
        return route.fulfill({path:path.resolve(__dirname,'..',url.pathname === '/'?'index.html':url.pathname.slice(1))});
      return route.abort();
    });
    await context.addInitScript(({expenseFixture,inventoryFixture})=>{
      if (localStorage.getItem('momo_responsive_lists_fixture')) return;
      localStorage.setItem('momo_responsive_lists_fixture','1');
      localStorage.setItem('momo_examples_removed_v1','1');
      localStorage.setItem('momo_expenses',JSON.stringify(expenseFixture));
      localStorage.setItem('momo_inventory',JSON.stringify(inventoryFixture));
    },{expenseFixture,inventoryFixture});
    const page = await context.newPage();
    await page.goto('http://localhost/');
    await page.waitForFunction(()=>window.__MOMO_QA_APP__?.authLoading===false);
    const readBusiness = ()=>page.evaluate(keys=>keys.map(key=>localStorage.getItem(key)),businessKeys);
    const initial = await readBusiness();
    const resize = width=>page.setViewportSize({width,height:850});
    const assertLayout = async (scope, desktop, isDesktop, mobile, rows, rowCount, panelCount)=>{
      const active = scope.locator(isDesktop ? desktop : mobile);
      await active.first().waitFor({timeout:8000});
      assert.equal(await scope.locator(isDesktop ? mobile : desktop).count(),0,'inactive layout must not exist');
      assert.equal(await active.count(),panelCount);
      assert.equal(await active.locator(isDesktop ? rows[0] : rows[1]).count(),rowCount);
    };

    await page.evaluate(()=>{
      Object.assign(window.__MOMO_QA_APP__,{activeTab:'expenses',selectedYear:'2026',selectedMonth:'11'});
    });
    const expenses = page.locator('.momo-expenses-page');
    const verifyExpenses = async (desktop,count=3,days=2)=>{
      await assertLayout(expenses,'.expense-table-shell',desktop,'.expense-mobile-list',['.expense-table-row','.expense-mobile-card'],count,days);
      await expenses.locator('.momo-page-overview').getByText('NT$ 1,250',{exact:true}).waitFor();
      if (count === 3) {
        const dayTotals = await expenses.locator('.expense-day-total').allTextContents();
        const dayCounts = await expenses.locator('.expense-day-count').allTextContents();
        const sum = list=>list.reduce((total,label)=>total+Number(label.replace(/\D/g,'')),0);
        assert.equal(sum(dayTotals),1250);
        assert.equal(sum(dayCounts),3);
      }
    };
    await verifyExpenses(false);
    await page.keyboard.press('Control+k');
    await page.locator('dialog input').fill('進貨');
    await page.locator('.studio-list button').filter({hasText:'300'}).click();
    await verifyExpenses(false,1,1);
    await expenses.locator('[data-expense-match=true]').getByText('染膏測試',{exact:true}).waitFor();
    await expenses.getByRole('button',{name:'清除篩選',exact:true}).click();
    await verifyExpenses(false);
    await expenses.getByRole('button',{name:'搜尋／篩選'}).click();
    const expenseSearch = expenses.getByRole('searchbox',{name:'搜尋支出'});
    await expenseSearch.fill('染膏測試');
    await verifyExpenses(false,1,1);
    await resize(1280);
    await verifyExpenses(true,1,1);
    await expenses.locator('.expense-table-row').click();
    await expenses.locator('.expense-editor-row').getByLabel('備註').fill('染膏測試修正');
    assert.deepEqual(await readBusiness(),initial,'search, resize and unsaved drafts must not write');
    await resize(390);
    await verifyExpenses(false,1,1);
    const expenseEditor = expenses.locator('.expense-mobile-editor');
    assert.equal(await expenseEditor.getByLabel('備註').inputValue(),'染膏測試修正');
    await expenseEditor.getByRole('button',{name:'儲存修正',exact:true}).click();
    const saved = await readBusiness();
    const savedExpenses = JSON.parse(saved[0]);
    assert.equal(savedExpenses.find(row=>row.id==='expense-2').notes,'染膏測試修正');
    assert.deepEqual(savedExpenses.map(({id,amount})=>[id,amount]),expenseFixture.map(({id,amount})=>[id,amount]));
    assert.deepEqual(saved.slice(1),initial.slice(1));
    await expenseSearch.fill('');
    await verifyExpenses(false);
    const dayGroup = expenses.locator('.expense-day-group').first();
    await dayGroup.locator('.expense-day-header').click();
    assert.equal(await dayGroup.locator('.expense-table-shell,.expense-mobile-list').count(),0);
    await dayGroup.locator('.expense-day-header').click();
    await verifyExpenses(false);
    await resize(1280);
    await verifyExpenses(true);

    await resize(390);
    await page.evaluate(()=>{window.__MOMO_QA_APP__.activeTab='inventory';});
    const inventory = page.locator('.momo-inventory-page');
    const verifyInventory = async (desktop,count=3)=>{
      await assertLayout(inventory,'.inventory-table-shell',desktop,'.inventory-mobile-list',['.inventory-table-row','.inventory-mobile-item'],count,1);
      const overview = inventory.locator('.inventory-overview-grid');
      await overview.getByText('3 項',{exact:true}).first().waitFor();
      await overview.getByText('17 件',{exact:true}).waitFor();
      if(count<3) await inventory.getByText(`${count} 項符合條件`,{exact:true}).waitFor();
    };
    await verifyInventory(false);
    const inventorySearch = inventory.getByPlaceholder('搜尋商品或備註...');
    await inventorySearch.fill('測試補貨');
    await verifyInventory(false,1);
    await inventory.locator('.inventory-mobile-summary').click();
    const mobileInventoryEditor = inventory.locator('.inventory-mobile-editor');
    assert.equal(await mobileInventoryEditor.getByLabel('庫存數量').inputValue(),'10');
    await mobileInventoryEditor.getByLabel('商品備註').fill('測試補貨修正');
    await inventory.getByRole('button',{name:'洗髮精 庫存加一'}).click();
    assert.equal(await mobileInventoryEditor.getByLabel('商品備註').inputValue(),'測試補貨修正');
    assert.deepEqual(await readBusiness(),saved,'inventory draft must not write');
    await resize(1280);
    await verifyInventory(true,1);
    const desktopInventoryRow = inventory.locator('.inventory-table-row');
    assert.equal(await desktopInventoryRow.getByText(/補到安全/).count(),0);
    assert.equal(await desktopInventoryRow.locator('td').nth(2).locator('input[type=text]').inputValue(),'測試補貨修正');
    await desktopInventoryRow.getByRole('button',{name:'儲存',exact:true}).click();
    const inventorySaved = await readBusiness();
    const savedItems = JSON.parse(inventorySaved[1]);
    assert.equal(savedItems.find(row=>row.id==='stock-1').notes,'測試補貨修正');
    assert.deepEqual(savedItems.map(({id,stock})=>[id,stock]),inventoryFixture.map(({id,stock})=>[id,stock]));
    assert.equal(inventorySaved[0],saved[0]);
    assert.deepEqual(inventorySaved.slice(2),initial.slice(2));
    await inventorySearch.fill('');
    await verifyInventory(true);
    await resize(390);
    await verifyInventory(false);
    assert.deepEqual(await readBusiness(),inventorySaved,'layout changes must not write');
    const stocked = inventory.locator('.inventory-mobile-item').filter({hasText:'洗髮精'});
    assert.equal(await stocked.getByText(/補到安全/).count(),0);
    await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      await app.refillInventoryToSafety(app.inventory.find(row=>row.id==='stock-1'));
    });
    assert.deepEqual(await readBusiness(),inventorySaved,'refill must never reduce stock');
    await inventory.getByRole('button',{name:'查看待補貨'}).click();
    assert.equal(await inventory.locator('.inventory-mobile-item').count(),1,'out-of-stock items need replenishment too');
    await inventory.locator('.inventory-mobile-item').getByRole('button',{name:/補到安全量/}).click();
    assert.equal(await inventory.locator('.inventory-replenishment-panel').count(),0);
    const afterRefill=await readBusiness();
    assert.deepEqual(JSON.parse(afterRefill[1]).map(row=>row.stock),[10,3,7]);
    assert.deepEqual(afterRefill.slice(2),inventorySaved.slice(2));
    assert.equal(afterRefill[0],inventorySaved[0]);
    await page.evaluate(()=>{
      const app=window.__MOMO_QA_APP__;
      app.inventoryFilterMode='all';
      app.inventory=Array.from({length:95},(_,i)=>({
        id:'rapid'+i,name:'QA'+String(i).padStart(2,'0'),stock:0,minStock:3,notes:''
      }));
      window.scrollTo(0,0);
    });
    const cards=inventory.locator('.inventory-mobile-item');
    assert.equal(await cards.count(),30);
    const plus=inventory.getByRole('button',{name:'QA00 庫存加一'});
    await plus.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    const b=await plus.boundingBox();
    for(let i=0;i<2;i++)await page.mouse.click(b.x+b.width/2,b.y+b.height/2);
    assert.deepEqual(await page.evaluate(()=>window.__MOMO_QA_APP__.inventory.slice(0,2).map(r=>r.stock)),[2,0]);
    await page.waitForFunction(()=>window.__MOMO_QA_APP__.pinnedStock===null);
    assert.equal(await plus.count(),0,'resorted after idle');
    await inventorySearch.fill('QA94');
    assert.equal(await cards.count(),1,'search includes unmounted rows');
    assert.match(await cards.innerText(),/QA94/);
    const persisted=await readBusiness();
    await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      app.expenses=Array.from({length:180},(_,i)=>({
        id:'long'+i,date:'2026-11-10',amount:250,category:'進貨',paymentMethod:'現金',notes:'測試'+i
      }));
      app.activeTab='expenses';
      app.expenseSearchQuery='';
      app.expenseFilterCategory='All';
      await app.$nextTick();
      app.expenseLimit=180;
      window.scrollTo(0,0);
    });
    assert.equal(await expenses.locator('.expense-mobile-card').count(),180);
    await page.evaluate(async()=>{
      const app=window.__MOMO_QA_APP__;
      app.shiftMonth(-1);
      await app.$nextTick();
      app.shiftMonth(1);
    });
    assert.equal(await expenses.locator('.expense-mobile-card').count(),30,'new month starts with one batch');
    assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.groupedExpenses[0].dayTotal),45000);
    assert.deepEqual(await readBusiness(),persisted,'browsing does not edit the ledger');
    assert.deepEqual(unexpectedWrites,[]);
    console.log('Responsive lists: single layout, search, drafts, expense totals and stock verified in '+browserName);
  } finally {
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
