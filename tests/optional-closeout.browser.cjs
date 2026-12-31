// Run with playwright-core and Chromium available (or point the two environment
// variables below at local installations). All requests stay in this fixture.
const browserName = process.env.MOMO_BROWSER || 'chromium';
const engine = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core')[browserName];
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const date = '2025-01-02';
const record = { date, openingCash: 100, actualCashIn: 600, cashExpenses: 0, countedCash: 800, expectedCash: 800, difference: 0, note: '測試舊紀錄',
  cash:600, transfer:0, prepaidOut:0, prepaidIn:0, cashPrepaidIn:0, transferPrepaidIn:0,
  serviceRevenue:600, expenses:0, netProfit:600, ordersCount:1, completedAt:'2025-01-02T10:00:00Z' };
const legacyLedger = [
  {id:'legacy-topup',customerId:'cust-a',sourceOrderId:'missing-order',signedAmount:500,kind:'topup',bucket:'topup',date:'2025-01-31'},
  {id:'legacy-reversal',customerId:'cust-a',sourceOrderId:'missing-order',signedAmount:-500,kind:'reversal',bucket:'topup',date:'2025-02-01'}
];

(async () => {
  const browser = await engine.launch({ executablePath: browserName === 'chromium' ? process.env.MOMO_CHROMIUM : undefined, headless: true });
  try {
    for (const width of [320, 390, 1280]) {
      const ctx = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
      await ctx.route('**/*', async route => {
        const u = new URL(route.request().url());
        if ((u.hostname === 'localhost' || u.origin === 'http://127.0.0.1:8000') && u.pathname === '/api/config') {
          return route.fulfill({headers:{'Access-Control-Allow-Origin':'http://localhost'},
            json:{auth_required:false,calendar_configured:false}});
        }
        if (u.hostname !== 'localhost') return route.abort();
        if (u.pathname.startsWith('/api/')) return route.fulfill({json: {}});
        if (u.pathname === '/' || /^\/(assets|icons)\/[\w.-]+$/.test(u.pathname))
          return route.fulfill({path: path.join(root, u.pathname === '/' ? 'index.html' : u.pathname.slice(1))});
        return route.abort();
      });
      await ctx.addInitScript(({date, record}) => {
        if (localStorage.getItem('momo_fixture_initialized')) return;
        localStorage.setItem('momo_fixture_initialized', '1');
        localStorage.setItem('momo_closeoutRecords', JSON.stringify({[date]: record}));
        localStorage.setItem('momo_orders', JSON.stringify([{id:'fixture', date:'2026-07-02', customerName:'測試', serviceName:'剪髮', paymentMethod:'現金', amount:600}]));
        localStorage.setItem('momo_expenses', JSON.stringify([{id:'expense-fixture', date:'2026-07-02', category:'進貨', notes:'測試材料', paymentMethod:'非現金', amount:250}]));
      }, {date, record});
      const page = await ctx.newPage();
      page.on('pageerror', error => console.error('Test app page error:', error.message));
      page.on('console', message => {
        if (message.type() === 'error' && /TypeError|ReferenceError/.test(message.text())) console.error(message.text());
      });
      await page.goto('http://localhost/');
      await page.waitForFunction(() => !!window.__MOMO_QA_APP__);
      await verifyPeriodTools(page);
      await page.reload();
      await page.waitForFunction(() => !!window.__MOMO_QA_APP__);
      const beforeStudio = await page.evaluate(()=>[localStorage.momo_orders,localStorage.momo_expenses]);
      const originalDates = await page.evaluate(()=>{
        const app=window.__MOMO_QA_APP__;
        const {selectedMonth,selectedYear,operatingToday}=app;
        Object.assign(app,{selectedMonth:'07',selectedYear:'2026',operatingToday:'2026-07-10'});
        return {selectedMonth,selectedYear,operatingToday};
      });
      const homeDays=page.locator('.day-stats');
      assert.equal(await page.locator('.revenue-spark i:nth-child(10).today-bar').count(),1);
      await homeDays.getByText('8 天',{exact:true}).waitFor();
      assert.deepEqual(await homeDays.locator('b').allTextContents(),['1 天','8 天','NT$ 600']);
      const trend=page.locator('.home-trend');
      assert.equal(await trend.count(),1);
      assert.ok(await trend.isVisible());
      await trend.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}));
      const chartOutput=page.locator('.trend-controls output');
      const points=await page.locator('.studio-bars i').evaluateAll(bars=>bars.map(bar=>bar.getBoundingClientRect().left+bar.offsetWidth/2));
      const plot=await page.locator('.studio-bars').boundingBox();
      await page.mouse.move(points[0],plot.y+plot.height/2);
      await page.mouse.down();
      await page.mouse.move(points[30],plot.y+plot.height/2,{steps:8});
      await page.mouse.up();
      assert.equal(await page.locator('.studio-bars input').inputValue(),'9');
      assert.ok(await page.getByRole('button',{name:'下一格'}).isDisabled());
      await page.evaluate(()=>{window.__MOMO_QA_APP__.operatingToday='2026-07-31'});
      for(const day of [29,30,3,2]) {
        await page.mouse.click(points[day-1],plot.y+plot.height/2);
        assert.equal(await page.locator('.studio-bars input').inputValue(),String(day-1));
      }
      assert.match(await chartOutput.innerText(),/2 日 · NT\$ 600 · 1 筆/);
      await page.getByRole('button',{name:'下一格'}).click();
      assert.match(await chartOutput.innerText(),/3 日 · NT\$ 0 · 0 筆/);
      await page.getByRole('button',{name:'上一格'}).click();
      await page.locator('.home-drill').click();
      await page.locator('.momo-orders-page').waitFor();
      assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.ordersSearchQuery),'2026-07-02');
      await page.locator('.flow-back').click();
      await trend.waitFor();
      await page.evaluate(()=>{window.__MOMO_QA_APP__.toggleAnnualView()});
      await page.locator('.studio-recent li button').first().click();
      await page.locator('.flow-back').click();
      await trend.waitFor();
      assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.selectedMonth),'All');
      const overviewCheck=await page.evaluate(()=>{
        const a=window.__MOMO_QA_APP__,original=a.closeoutRecords;
        const date='2026-07-02';
        try{
          a.closeoutRecords={...original,[date]:{date,serviceRevenue:500,expenses:100,netProfit:400,ordersCount:1}};
          const annual=a.homeMonthSummary;
          const yearMatches=annual.revenue===a.annualSummary.totalRevenue &&
            annual.profit===a.annualSummary.netProfit && annual.expenses===a.annualSummary.totalExpenses;
          a.selectedMonth='07';
          const month=a.homeMonthSummary;
          return [yearMatches,annual.revenue,month.revenue,month.profit,a.homeDifferences.length,
            month.revenue===a.monthlySettlementSummary.serviceRevenue && month.profit===a.monthlySettlementSummary.netProfit];
        }finally{a.closeoutRecords=original;}
      });
      assert.deepEqual(overviewCheck,[true,600,500,400,1,true]);
      await page.evaluate(()=>{window.__MOMO_QA_APP__.selectedMonth='07'});
      await page.evaluate(()=>{
        const app=window.__MOMO_QA_APP__;
        window.originalChartOrders=app.orders;
        app.orders=Array.from({length:34},(_,i)=>({...app.orders[0],id:'demo-'+i}));
      });
      await page.keyboard.press('Control+k');
      await page.locator('dialog input').fill('剪髮');
      const resultTools=page.locator('.result-tools');
      await resultTools.getByText('共 34 筆').waitFor();
      await resultTools.getByText('查看全部').click();
      await resultTools.getByText('下一頁').click();
      assert.equal(await page.locator('.studio-list button').count(),4);
      assert.doesNotMatch(await page.locator('.studio-list').innerText(),/demo-/);
      await page.keyboard.press('Escape');
      await page.locator('dialog').waitFor({state:'hidden'});
      await page.evaluate(()=>{window.__MOMO_QA_APP__.orders=window.originalChartOrders;delete window.originalChartOrders;});
      await page.evaluate(original=>{Object.assign(window.__MOMO_QA_APP__,original);},originalDates);
      const initialPeriod = await page.evaluate(()=> {
        const {selectedYear,selectedMonth}=window.__MOMO_QA_APP__;
        return {selectedYear,selectedMonth};
      });
      if(width<640) {
        const box = await page.locator('.studio-plus').boundingBox();
        const arrow = await page.locator('.mobile-month-nav-button').first().boundingBox();
        assert.ok(arrow.width>=44 && arrow.height>=44);
        assert.ok(box.width>=44 && box.height>=44);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
      if (width >= 960) {
        await page.getByRole('button',{name:'收合側欄'}).click();
        await page.getByRole('button',{name:'展開側欄'}).click();
      }
      await page.getByRole('button',{name:'快速新增',exact:true}).click();
      assert.equal(await page.locator('dialog input:visible').count(),width>=1024?1:0);
      await page.locator('dialog').getByText('顧客儲值',{exact:true}).click();
      await page.locator('dialog input[placeholder="輸入名稱篩選"]').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('dialog').waitFor({state:'hidden'});
      await page.keyboard.press('Control+k');
      const paletteInput = page.locator('dialog input');
      await paletteInput.fill('測');
      await paletteInput.blur();
      await page.waitForFunction(()=>!window.__MOMO_QA_APP__.searchWaiting);
      assert.ok(await paletteInput.evaluate(el=>el!==document.activeElement),'search must not reopen keyboard');
      await paletteInput.fill('fixture');
      await paletteInput.dispatchEvent('keydown',{key:'Enter',isComposing:true});
      assert.equal(await page.locator('dialog[open]').count(),1);
      await paletteInput.press('Enter');
      await page.locator('.orders-ledger-toolbar').waitFor();
      await page.locator('.flow-back').click();
      assert.equal(await paletteInput.inputValue(),'fixture');
      await paletteInput.press('Escape');
      await page.locator('dialog').waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.filteredOrders.length),1);
      if(width<640){
        const row=page.locator('.orders-mobile-button').first();
        await row.scrollIntoViewIfNeeded();
        const r=await row.boundingBox();
        await page.mouse.move(r.x+r.width-28,r.y+24);
        await page.mouse.down();
        await page.mouse.move(r.x+18,r.y+24,{steps:6});
        await page.mouse.up();
        await page.locator('.swipe-actions .danger').waitFor({timeout:3500});
        // The row is translated left; tap inside its visible, unclipped area.
        await page.mouse.click(r.x+32,r.y+24);
        assert.equal(await page.locator('.swipe-actions').count(),0,'first tap folds the actions');
        await page.mouse.move(r.x+r.width-28,r.y+24);
        await page.mouse.down();
        await page.mouse.move(r.x+60,r.y+24,{steps:4});
        await page.locator('.row-dragging').waitFor({timeout:3500});
        await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
        await page.mouse.up();
        assert.equal(await page.locator('.row-dragging,.swipe-actions').count(),0,'interrupted swipe must reset');
        assert.equal(await page.locator('.orders-mobile-editor').count(),0);
        assert.equal(await page.locator('.momo-confirm-overlay').count(),0);
        assert.deepEqual(await page.evaluate(()=>[localStorage.momo_orders,localStorage.momo_expenses]),beforeStudio);
      }
      await page.emulateMedia({colorScheme:'dark'});
      await page.locator('#app.studio-dark').waitFor();
      if(width>=1024) assert.ok(await page.locator('.orders-service-name').first().evaluate(el=>parseInt(getComputedStyle(el).color.match(/\d+/)[0])>180));
      await page.evaluate(()=>{window.__MOMO_QA_APP__.activeTab='report';});
      await page.locator('[data-metric="revenue"]').getByText('NT$ 600',{exact:true}).waitFor();
      assert.equal(await page.locator('.studio-compare').count(),0);
      assert.match(await page.evaluate(()=>window.__MOMO_QA_APP__.ordersSearchQuery),/測試.*剪髮.*2026-07-02/);
      for (const selector of ['.report-operations-metric','.report-operations-panel']) {
        const color = await page.locator(selector).first().evaluate(el=>getComputedStyle(el).backgroundColor);
        assert.match(color,/^rgb\((35, 35, 34|23, 23, 22)\)$/);
      }
      if(width<640){
        assert.equal(await page.locator('.report-month-strip').count(),0);
        assert.ok(await page.locator('.mobile-month-label').isVisible());
        await page.locator('.mobile-primary-nav button').last().click();
        assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).overflowY),'hidden');
        assert.ok(await page.locator('.momo-more-title').first().evaluate(el=>parseInt(getComputedStyle(el).color.match(/\d+/)[0])>180));
        await page.getByRole('button',{name:'系統設定'}).click();
        assert.ok(await page.locator('.more-tools .momo-settings-title').first().evaluate(el=>parseInt(getComputedStyle(el).color.match(/\d+/)[0])>180));
        await page.getByRole('button',{name:'返回更多'}).click();
        const header=page.locator('.momo-more-header');
        await header.scrollIntoViewIfNeeded();
        const b=await header.boundingBox();
        await page.mouse.move(b.x+40,b.y+24);
        await page.mouse.down();
        await page.mouse.move(b.x+40,b.y+140,{steps:5});
        await page.mouse.up();
        await header.waitFor({state:'hidden',timeout:3500});
      }
      await page.emulateMedia({colorScheme:'light'});
      await page.evaluate(period=>{const app=window.__MOMO_QA_APP__;app.clearOrdersFilters();Object.assign(app,period,{activeTab:'dashboard'});},initialPeriod);
      assert.deepEqual(await page.evaluate(()=>[localStorage.momo_orders,localStorage.momo_expenses]),beforeStudio);
      const home = page.locator('.momo-dashboard-page');
      assert.doesNotMatch(await home.innerText(), /待打烊|去打烊|尚未打烊|完成打烊|每日打烊對帳/);
      await home.getByRole('heading', { name: '工作室近況' }).waitFor();
      await home.getByText('本月服務營業額').waitFor();
      await home.getByRole('heading', { name: '最近 3 筆入帳' }).waitFor();
      const daily = home.locator('details.momo-daily-home');
      assert.equal(await daily.getAttribute('open'), null);
      await daily.locator('summary').click();
      assert.notEqual(await daily.getAttribute('open'), null);
      await daily.getByText('今日營收').waitFor();
      await page.evaluate(()=>{Object.assign(window.__MOMO_QA_APP__,{selectedYear:'2026',selectedMonth:'07'});});
      await home.getByText('2026 年 7 月',{exact:true}).waitFor();
      assert.equal(await home.locator('.studio-recent li').count(),1);
      await page.getByRole('button',{name:'下一個月',exact:true}).click();
      await home.getByText('2026 年 8 月',{exact:true}).waitFor();
      assert.equal(await home.locator('.studio-recent li').count(),0);
      assert.match(await home.locator('.momo-today-overview').innerText(),/NT\$ 0/);
      await page.evaluate(()=>{window.__MOMO_QA_APP__.selectedMonth='12';});
      await home.getByRole('button', { name: /查看月報/ }).click();
      await page.locator('.momo-report-page').getByRole('heading', { name: /^本月營運.*2026\/12/ }).waitFor();
      await page.locator(width<768?'.mobile-month-label':'.desktop-month-label').click();
      await page.locator('.period-picker[open]').waitFor();
      await page.evaluate(()=>document.querySelector('.period-picker').close());
      await page.evaluate(()=>{
        const a=window.__MOMO_QA_APP__;
        a.selectedMonth='03';
        a.setReportViewMode('yield');
        a.toggleAnnualView();
        a.setReportViewMode('monthly');
      });
      assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.selectedMonth),'03');
      await page.getByRole('button',{name:'年度分析',exact:true}).click();
      await page.locator('.report-annual-panel').waitFor();
      await page.emulateMedia({colorScheme:'dark'});
      await page.locator('#app.studio-dark').waitFor();
      assert.equal(await page.locator('.curve-months span').count(),12);
      assert.ok(await page.locator('.report-trend-scroll').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
      const chart=page.locator('.annual-curves');
      await chart.press('ArrowRight');
      assert.equal(await chart.getAttribute('aria-valuenow'),'4');
      assert.match(await page.locator('.curve-readout').innerText(),/4 月/);
      const chartCheck=await page.evaluate(()=>{
        const a=window.__MOMO_QA_APP__;
        const {operatingToday,closeoutRecords,curveIndex}=a;
        try{
          a.operatingToday='2026-06-12';
          const snapshot='2026-03-14';
          a.closeoutRecords={[snapshot]:{date:snapshot,serviceRevenue:500,expenses:100,netProfit:400}};
          const svg=document.querySelector('.annual-curves');
          const box=svg.getBoundingClientRect();
          const target={setPointerCapture(){},getBoundingClientRect:()=>box};
          for(const [type,x] of [['pointerdown',30],['pointermove',150],['pointerup',30]])
            a.inspectCurve({type,isPrimary:true,pointerId:1,currentTarget:target,clientX:box.left+x,clientY:box.top+20});
          const diff=a.reportLockDifferences.find(row=>row.date===snapshot);
          return [a.reportViewMode,a.reportTrendChart.visible.length,diff?.locked.netProfit,diff?.live.netProfit];
        }finally{Object.assign(a,{operatingToday,closeoutRecords,curveIndex});}
      });
      assert.deepEqual(chartCheck,['annual',6,400,0]);
      assert.deepEqual(await page.locator('.chart-key span').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n,'::before').backgroundColor)),
        await page.locator('.annual-curves polyline').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).stroke)));
      await page.locator('.report-analysis-tab').filter({hasText:'結構'}).click();
      await page.locator('.report-breakdown-panel button').filter({hasText:'支出分類'}).click();
      await page.locator('.share-track .expense').first().waitFor();
      assert.ok(await page.locator('.share-track .expense').first().evaluate(n=>getComputedStyle(n).backgroundColor!==getComputedStyle(n.parentElement).backgroundColor));
      assert.equal(await page.locator('.report-breakdown-panel button').evaluateAll(nodes=>new Set(nodes.map(n=>getComputedStyle(n).backgroundColor)).size),2);
      await page.locator('.report-analysis-tab').filter({hasText:'趨勢'}).click();
      await page.emulateMedia({colorScheme:'light'});
      await page.locator('.heat-panel summary').click();
      await page.locator('.heat-grid button').first().waitFor();
      if(width<1024){
        await page.locator('.heat-quarters button').first().click();
        assert.equal(await page.locator('.heat-grid button').count(),90);
        await page.locator('.heat-quarters button').last().click();
        assert.equal(await page.locator('.heat-grid button').count(),92);
      }else assert.equal(await page.locator('.heat-grid button').count(),365);
      await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
      await page.locator('.report-view-button').nth(1).click();
      await page.locator('.report-view-button').nth(2).click();
      assert.equal(await page.locator('.heat-grid button').count(),0);
      await page.evaluate(()=>{window.__MOMO_QA_APP__.selectedMonth='12'});
      await page.locator('.report-annual-panel .day-panel summary').click();
      await page.locator('.report-annual-panel .day-row').first().waitFor();
      assert.equal(await page.locator('.report-yield-panel').count(),0);
      await checkReportScopes(page, width);
      assert.deepEqual(await page.evaluate(()=>[localStorage.momo_orders,localStorage.momo_expenses]),beforeStudio);
      const originalYieldStorage = await page.evaluate(() => [localStorage.getItem('momo_orders'),localStorage.getItem('momo_servicesConfig')]);
      await page.evaluate(() => {
        const app = window.__MOMO_QA_APP__;
        window.__originalYieldFixture = { orders: app.orders, servicesConfig: app.servicesConfig };
        app.servicesConfig = [{name:'剪髮',duration:30,price:600},{name:'燙髮',duration:90,price:2200}];
        const base = {date:'2026-07-03',customerName:'測試工時',amount:600,paymentMethod:'現金'};
        app.orders = [
          {...base,id:'time-actual',serviceName:'剪髮',actualDurationMinutes:20},
          {...base,id:'time-standard',serviceName:'剪髮'},
          {...base,id:'time-space-combo',serviceName:'剪髮 燙髮',amount:2400},
          {...base,id:'time-missing-1',serviceName:'剪髮 ＋ 熱療',calendarDurationMinutes:70},
          {...base,id:'time-missing-2',serviceName:'剪髮+熱療',amount:800},
          {...base,id:'time-combo-actual',serviceName:'剪髮+熱療',actualDurationMinutes:40},
          {...base,id:'time-missing-3',serviceName:'未知單做'},
          {...base,id:'time-topup',serviceName:'儲值進帳',paymentMethod:'儲值進帳'}
        ];
        app.selectedYear = '2026';
        app.selectedMonth = '07';
        app.reportYieldMinCount = 2;
      });
      await page.getByRole('button',{name:'服務產值',exact:true}).click();
      const durationPanel = page.locator('.report-yield-panel');
      await durationPanel.getByRole('heading',{name:'服務產值明細'}).waitFor();
      await durationPanel.getByText('實際記錄 2 筆 · 標準估算 2 筆 · 未納入 3 筆',{exact:true}).waitFor();
      await durationPanel.getByText(/營業額照算/).waitFor();
      const standardList = durationPanel.locator('.report-missing-standard');
      assert.equal(await standardList.getAttribute('open'),null);
      await standardList.locator('summary').click();
      await standardList.getByText('組合缺少：熱療',{exact:true}).waitFor();
      assert.deepEqual(await standardList.locator('li > div > p:first-child').allTextContents(),['剪髮+熱療','未知單做']);
      await standardList.getByRole('button',{name:'查看價目表'}).click();
      await page.getByRole('dialog',{name:/服務價目表/}).waitFor();
      await page.getByRole('button',{name:'關閉服務價目表'}).click();
      assert.equal(await durationPanel.locator('.report-yield-row').count(),1);
      const average = await durationPanel.locator('.yield-overview strong').innerText();
      await durationPanel.getByRole('button',{name:/^篩選/}).click();
      await durationPanel.getByRole('combobox',{name:'排行最少有工時筆數'}).selectOption('1');
      assert.equal(await durationPanel.locator('.report-yield-row').count(),3);
      await durationPanel.getByRole('button',{name:/^收合 ·/}).click();
      // Rankings (unlike missing-standard hints) keep exact service names.
      // The two services tied at two visits use revenue as a tie breaker.
      for (const [label,name,metric] of [['時薪排行','剪髮','NT$ 1,440 / 時'],['筆數排行','剪髮+熱療','2 筆'],['營收排行','剪髮 燙髮','NT$ 2,400']]) {
        const sort = durationPanel.getByRole('button',{name:label,exact:true});
        await sort.click();
        assert.equal(await sort.getAttribute('aria-pressed'),'true');
        const first = durationPanel.locator('.report-yield-row').first();
        assert.equal(await first.locator('.yield-name').innerText(),name);
        assert.equal(await first.locator('strong').innerText(),metric);
        assert.equal(await first.locator('.yield-meter i').evaluate(el=>el.style.width),'100%');
        assert.equal(await durationPanel.locator('.yield-overview strong').innerText(),average);
      }
      const combo = durationPanel.locator('.report-yield-row').first();
      assert.equal(await durationPanel.locator('.yield-facts').count(),0);
      assert.equal(await combo.getAttribute('open'),null);
      await combo.locator('summary').click();
      await combo.getByText('平均工時 120 分',{exact:true}).waitFor();
      assert.ok(await durationPanel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      const exported = await page.evaluate(()=>{
        const app=window.__MOMO_QA_APP__, download=app.downloadCSV;
        let result;
        app.downloadCSV=(filename,headers,rows)=>{result=rows.map(row=>row.slice(0,4));};
        try { app.exportServiceYieldCSV(); } finally { app.downloadCSV=download; }
        return result;
      });
      assert.deepEqual(exported,[[1,'剪髮 燙髮',1,2400],[2,'剪髮+熱療',2,1400],[3,'剪髮',2,1200]]);
      assert.deepEqual(await page.evaluate(() => [localStorage.getItem('momo_orders'),localStorage.getItem('momo_servicesConfig')]),originalYieldStorage);
      await page.evaluate(() => {
        Object.assign(window.__MOMO_QA_APP__,window.__originalYieldFixture,{ reportViewMode:'monthly',reportYieldMinCount:2 });
        window.__originalYieldFixture = null;
      });
      const nav = page.locator(width < 640 ? '.mobile-primary-nav' : '.desktop-full-nav');
      await page.evaluate(()=>{window.__MOMO_QA_APP__.activeTab='crm';});
      const directory=page.getByRole('searchbox',{name:'搜尋顧客、服務或配方'});
      await directory.waitFor();
      assert.ok((await directory.boundingBox()).y<500);
      assert.equal(await page.locator('.customer-operation-kpi-panel').count(),0);
      assert.equal(await page.locator('.mobile-month-selector,.desktop-month-selector').count(),0);
      await page.getByRole('button',{name:'經營分析',exact:true}).click();
      await page.locator('.customer-operation-kpi-panel').waitFor();
      assert.equal(await directory.count(),0);
      const kpiGrid = page.locator('.customer-operation-kpi-grid');
      assert.deepEqual(await kpiGrid.locator('article > div:first-child span:first-child').allTextContents(),
        ['再次來店人數','跨期回流率','舊客貢獻營收','固定客比例','沉睡率']);
      assert.ok(await kpiGrid.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await page.locator('.customer-operation-kpi-source summary').click();
      await page.getByText(/同一天做多項服務只算一天/).waitFor();
      await page.evaluate(() => {
        Object.assign(window.__MOMO_QA_APP__, {activeTab:'expenses', selectedYear:'2026', selectedMonth:'07'});
      });
      const expenses = page.locator('.momo-expenses-page');
      await expenses.getByText('本月總支出').waitFor();
      await expenses.getByRole('heading', {name:'支出明細'}).waitFor();
      await expenses.getByText('測試材料', {exact:true}).filter({visible:true}).first().waitFor();
      const originalExpenses = await page.evaluate(() => localStorage.getItem('momo_expenses'));
      assert.equal(await expenses.getByText('常用支出模板').count(), 0);
      assert.equal(await expenses.getByRole('button', {name:'匯入薪資'}).count(), 0);
      await expenses.getByRole('button', {name:'更多',exact:true}).click();
      await expenses.getByRole('heading', {name:'分類小計'}).waitFor();
      await expenses.getByRole('button', {name:'匯入薪資'}).waitFor();
      await expenses.getByRole('button', {name:'搜尋／篩選'}).click();
      await expenses.getByRole('searchbox', {name:'搜尋支出'}).fill('不存在');
      await expenses.getByText('找不到符合條件的支出').waitFor();
      await expenses.getByRole('button', {name:'清除篩選',exact:true}).click();
      await expenses.getByRole('button', {name:'＋記支出'}).click();
      await expenses.getByText('常用支出模板').waitFor();
      assert.equal(await expenses.getByRole('button', {name:'匯入薪資'}).count(), 0);
      await expenses.getByRole('button', {name:'關閉新增支出'}).click();
      assert.equal(await page.evaluate(() => localStorage.getItem('momo_expenses')), originalExpenses);
      await nav.getByRole('button', { name: '業績', exact: false }).first().click();
      const orderPage = page.locator('.momo-orders-page');
      const accountingKeys = ['momo_orders','momo_customers','momo_prepaidLedger','momo_expenses'];
      const originalOrderStorage = await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), accountingKeys);
      await page.evaluate(() => {
        const app = window.__MOMO_QA_APP__;
        window.__originalOrdersForLayoutTest = app.orders;
        app.orders = [...app.orders, ...Array.from({length:16}, (_,i) => ({
          id:'list-'+i,date:`2026-07-${10+i}`,customerName:'列表測試',serviceName:i===0?'較早的剪髮':'剪髮',
          amount:100,paymentMethod:'現金'
        })), {id:'list-topup',date:'2026-07-25',customerName:'列表測試',serviceName:'儲值進帳',amount:500,paymentMethod:'儲值進帳'}];
      });
      await orderPage.getByRole('heading',{name:'業績',exact:true}).waitFor();
      const overview = orderPage.locator('.orders-overview-card');
      await overview.getByText('NT$ 2,200',{exact:true}).waitFor();
      await overview.getByText('17 筆服務 · 來自 2 位顧客',{exact:true}).waitFor();
      assert.equal(await page.evaluate(() => {
        const root = document.querySelector('.momo-orders-page');
        return root.scrollWidth <= root.clientWidth + 1;
      }), true);
      const stats = overview.locator('details');
      assert.equal(await stats.getAttribute('open'),null);
      await stats.locator('summary').click();
      await stats.getByText('平均每筆服務',{exact:true}).waitFor();
      await stats.locator('summary').click();
      await overview.getByRole('button',{name:'＋記業績'}).click();
      await orderPage.getByRole('heading',{name:'新增業績'}).waitFor();
      await orderPage.getByRole('button',{name:'關閉新增業績'}).click();
      const dayGroups = orderPage.locator('.orders-day-group');
      assert.equal(await dayGroups.count(),14);
      const search = orderPage.getByRole('searchbox',{name:'搜尋顧客或服務'});
      await search.fill('較早的剪髮');
      await orderPage.getByText('較早的剪髮',{exact:true}).filter({visible:true}).first().waitFor();
      assert.equal(await dayGroups.count(),1);
      await orderPage.getByRole('button',{name:'清除篩選',exact:true}).click();
      assert.equal(await dayGroups.count(),14);
      const filter = orderPage.getByRole('button',{name:'篩選',exact:true});
      assert.equal(await filter.getAttribute('aria-expanded'),'false');
      await filter.click();
      await orderPage.getByRole('combobox',{name:'付款方式篩選',exact:true}).selectOption('儲值進帳');
      await orderPage.getByText('NT$ 500',{exact:true}).filter({visible:true}).first().waitFor();
      await overview.getByText('NT$ 2,200',{exact:true}).waitFor();
      await orderPage.getByRole('button',{name:'篩選 · 1',exact:true}).click();
      assert.equal(await orderPage.getByRole('combobox',{name:'付款方式篩選',exact:true}).isVisible(),false);
      await orderPage.getByRole('button',{name:'清除篩選',exact:true}).click();
      await orderPage.getByRole('button',{name:'顯示更早的明細'}).click();
      assert.equal(await dayGroups.count(),17);
      const tables = orderPage.locator('.orders-table-shell');
      const cards = orderPage.locator('.orders-mobile-list');
      const assertLedgerLayout = async desktop => {
        await (desktop ? tables : cards).first().waitFor({timeout:8000}).catch(async error => {
          console.error('Orders layout state:', await page.evaluate(() => ({
            viewport:window.innerWidth, client:document.documentElement.clientWidth,
            media:window.matchMedia('(min-width: 1024px)').matches,
            app:window.__MOMO_QA_APP__.desktopListLayout,
            panels:[...document.querySelectorAll('.orders-table-shell, .orders-mobile-list')]
              .slice(0,2).map(node=>[node.className,getComputedStyle(node).display])
          })));
          throw error;
        });
        await (desktop ? cards : tables).first().waitFor({state:'detached'});
        assert.equal(await (desktop ? tables : cards).count(),17);
        assert.equal(await orderPage.locator(desktop ? '.orders-table-row' : '.orders-mobile-card').count(),18);
        await overview.getByText('NT$ 2,200',{exact:true}).waitFor();
        await overview.getByText('17 筆服務 · 來自 2 位顧客',{exact:true}).waitFor();
        const dailyAmounts = await orderPage.locator('.orders-day-total').allTextContents();
        assert.equal(dailyAmounts.reduce((total,value) => total+Number(value.replace(/[^\d]/g,'')),0),2700);
      };
      await assertLedgerLayout(width >= 1024);
      const firstDay = dayGroups.first();
      await firstDay.locator('.orders-day-header').click();
      assert.equal(await firstDay.locator('.orders-table-shell, .orders-mobile-list').count(),0);
      await firstDay.locator('.orders-day-header').click();
      if (width === 390) {
        await page.setViewportSize({width:1023,height:850});
        await assertLedgerLayout(false);
        await page.setViewportSize({width:1024,height:850});
        // WebKit can exclude the vertical scrollbar from the media-query width.
        await assertLedgerLayout(await page.evaluate(() => window.matchMedia('(min-width: 1024px)').matches));
        await page.setViewportSize({width:1060,height:850});
        await assertLedgerLayout(true);
        await page.setViewportSize({width,height:850});
        await assertLedgerLayout(false);
      }
      assert.deepEqual(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), accountingKeys), originalOrderStorage);
      await page.evaluate(() => {
        window.__MOMO_QA_APP__.orders = window.__originalOrdersForLayoutTest;
        window.__originalOrdersForLayoutTest = null;
      });
      if(width<640){
        await nav.getByRole('button', { name: /更多/ }).click();
        const sheet = page.locator('.momo-more-sheet');
        await sheet.waitFor();
        assert.equal(await sheet.getByText(/打烊/).count(),0);
        assert.equal(await page.locator('.mobile-tools-button').count(),0);
        await sheet.getByRole('button',{name:'系統設定'}).click();
        await sheet.locator('summary').filter({hasText:'資料匯出'}).click();
        assert.ok(await sheet.getByRole('button',{name:'業績',exact:true}).isVisible());
        await sheet.getByRole('button',{name:'返回更多'}).click();
        await sheet.getByRole('button',{name:/資料安全/}).click();
      }else{
        assert.equal(await nav.getByRole('button',{name:'更多'}).count(),0);
        assert.ok(await page.getByLabel('開啟設定').isVisible());
        await nav.getByRole('button',{name:'安全',exact:true}).click();
      }
      const history = page.locator('.lock-history');
      await history.locator('summary').click();
      await history.getByText('備註：'+record.note).waitFor();
      assert.equal(await history.locator('select').inputValue(),date);
      assert.equal(await history.locator('input,button,textarea').count(),0);
      assert.deepEqual(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), accountingKeys), originalOrderStorage);
      await history.locator('summary').click();
      assert.equal(await page.evaluate(d => window.__MOMO_QA_APP__.isDateLocked(d), date), true);
      assert.deepEqual(await page.evaluate(d => JSON.parse(localStorage.getItem('momo_closeoutRecords'))[d], date), record);
      await page.evaluate(() => {
        const app = window.__MOMO_QA_APP__;
        app.setCloudReceiveReview({
          orders:[{id:'cloud-new', order_date:'2026-07-03', service_name:'雲端測試剪髮', amount:750}],
          expenses:[]
        });
        app.activeTab = 'safety';
        app.selectedYear = '2026';
        app.selectedMonth = '07';
      });
      await page.getByRole('heading',{name:'本機與雲端資料不同'}).waitFor();
      const safety = page.locator('.momo-safety-page');
      // The status check can still be showing 檢查中… after the heading mounts.
      await safety.getByRole('button',{name:'重新檢查',exact:true}).waitFor();
      assert.equal(await safety.getByRole('button',{name:'重新檢查'}).count(),1);
      assert.equal(await safety.getByRole('button',{name:'從檔案還原',exact:true}).count(),0);
      await safety.getByRole('button',{name:/備份與還原/}).click();
      await safety.getByRole('button',{name:'下載備份檔',exact:true}).waitFor();
      await safety.getByRole('button',{name:'從檔案還原',exact:true}).waitFor();
      const preImport = await page.evaluate(() => localStorage.getItem('momo_orders'));
      const filePayload = JSON.stringify({
        schemaVersion:4, createdAt:'2026-07-06T12:00:00Z',
        momo_orders:[{id:'restore-fixture',date:'2026-07-06',customerId:'cust-a',customerName:'備份測試 ABC123',serviceName:'剪髮',amount:600,paymentMethod:'現金'},
          {id:'restore-second',date:'2026-07-07',customerId:'cust-z',customerName:'備份測試（XY7890）',serviceName:'剪髮',amount:300,paymentMethod:'轉帳'},
          {id:'restore-unlinked',date:'2026-07-08',customerId:null,customerName:'備份測試 XY7890',serviceName:'剪髮',amount:100,paymentMethod:'現金'}],
        momo_customers:[{id:'cust-a',name:'備份測試 ABC123'},{id:'cust-z',name:'備份測試（XY7890）'}],
        momo_expenses:[], momo_inventory:[], momo_prepaidLedger:legacyLedger, momo_crmNotes:{'cust-a':'原始配方 A','cust-z':'原始配方 Z'}
      });
      await safety.locator('input[type=file]').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(filePayload)});
      await page.getByRole('heading',{name:'預覽備份檔'}).waitFor();
      await page.getByText('fixture.json', {exact:false}).waitFor();
      assert.equal(await page.evaluate(() => localStorage.getItem('momo_orders')),preImport);
      await page.getByRole('button',{name:'取消',exact:true}).click();
      assert.equal(await page.evaluate(() => localStorage.getItem('momo_orders')),preImport);
      await safety.getByRole('button',{name:/進階工具/}).click();
      await safety.getByRole('button',{name:'版本與診斷'}).click();
      await safety.getByRole('button',{name:'下載診斷報告'}).waitFor();
      await page.getByText('查看雲端最新明細（唯讀）').click();
      await page.getByText('2026-07-03 · 雲端測試剪髮').waitFor();
      assert.equal(await page.evaluate(() => window.__MOMO_QA_APP__.orders.some(row => row.id === 'cloud-new')),false);
      const localOrders = await page.evaluate(() => localStorage.getItem('momo_orders'));
      await page.getByRole('button',{name:'打開雲端業績'}).click();
      await page.getByRole('heading',{name:'雲端業績（唯讀）'}).waitFor();
      await page.getByText('雲端測試剪髮',{exact:true}).waitFor();
      await page.evaluate(() => {
        const app = window.__MOMO_QA_APP__;
        app.cloudConflict = app.makeVersionConflict('expenses',
          {id:'expense-fixture', amount:250, expense_date:'2026-07-02'},
          {id:'expense-fixture', amount:400, expense_date:'2026-07-02', version:2}, 'review').conflict;
      });
      const conflict = page.getByRole('dialog',{name:'資料版本需要選擇'});
      await conflict.getByRole('button',{name:'採用雲端這一筆'}).click();
      await page.getByRole('button',{name:'確認，只處理這筆'}).waitFor();
      await page.getByRole('button',{name:'取消',exact:true}).click();
      await conflict.getByRole('button',{name:'暫不決定'}).click();
      await page.getByRole('button',{name:'切回本機版'}).click();
      await page.getByText('本機與雲端不同，均已保留').waitFor();
      assert.equal(await page.evaluate(() => localStorage.getItem('momo_orders')),localOrders);
      await page.evaluate(legacyLedger => {
        const app = window.__MOMO_QA_APP__;
        app.authUser = {id:'fixture-owner'};
        app.authSession = {access_token:'fixture-token'};
        const current = {customers:[{id:'cust-a',owner_id:'fixture-owner',name:'測試 ABC123',gender:'女'},
          {id:'cust-z',owner_id:'fixture-owner',name:'測試 XY7890',gender:'女'}],orders:[
          {id:'cloud-replace',owner_id:'fixture-owner',customer_id:'cust-a',order_date:'2026-07-03',service_name:'雲端帳目',customer_name_snapshot:'測試 ABC123',amount:1200,payment_method:'現金',source:'manual',category:null,cash_amount:null},
          {id:'cloud-second',owner_id:'fixture-owner',customer_id:'cust-z',order_date:'2026-07-04',service_name:'剪髮',customer_name_snapshot:'測試 XY7890',amount:300,payment_method:'轉帳',source:'manual',category:null,cash_amount:null}
        ],prepaid_ledger:legacyLedger.map(row => ({
          id:row.id, owner_id:'fixture-owner', customer_id:row.customerId, customer_name_snapshot:'測試',
          source_order_id:row.sourceOrderId, effective_date:row.date, signed_amount:row.signedAmount,
          kind:row.kind, bucket:row.bucket, system_managed:false, reversal_of_entry_id:null, transfer_group_id:null,
          service_name:null, payment_method:null, note:''
        })).sort((a,b)=>a.id.localeCompare(b.id)),expenses:[],inventory:[],crm_profiles:[],closeouts:[],service_configs:[]};
        window.cloudCalls = [];
        app.cloudRequest = async (table, options = {}) => {
          if (table === 'data_backups' && (!options.method || options.method === 'GET')) return [];
          if (Object.hasOwn(current, table) && (!options.method || options.method === 'GET')) {
            const params = new URLSearchParams(options.query);
            assertOwner(params);
            const offset = Number(params.get('offset'));
            return current[table].slice(offset, offset + 1);
          }
          window.cloudCalls.push([table, options.method]);
          throw new Error('Unexpected cloud API call');
        };
        const assertOwner = params => {
          if (params.get('owner_id') !== 'eq.fixture-owner') throw new Error('Cloud read was not scoped to the signed-in owner');
        };
        window.failDeviceWrite = true;
        const originalWrite = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
          if (key === 'momo_restore_in_progress' && JSON.parse(value).version === 1)
            throw new DOMException('Legacy journal would exceed phone quota', 'QuotaExceededError');
          if (key === 'momo_orders' && window.failDeviceWrite && value.includes('cloud-replace'))
            throw new DOMException('Simulated storage limit', 'QuotaExceededError');
          return originalWrite.call(this, key, value);
        };
      }, legacyLedger);
      await page.getByRole('button',{name:'看雲端業績'}).click();
      await page.getByRole('heading',{name:'雲端業績（唯讀）'}).waitFor();
      assert.equal(await page.getByRole('button',{name:'使用雲端覆蓋這台',exact:true}).count(),0);
      await page.evaluate(() => { window.__MOMO_QA_APP__.activeTab = 'safety'; });
      await safety.getByRole('button',{name:/備份與還原/}).click();
      await safety.getByRole('button',{name:'使用雲端覆蓋這台',exact:true}).click();
      await page.getByRole('heading',{name:'使用雲端覆蓋這台裝置'}).waitFor();
      await page.getByText(/有 2 筆歷史儲值分錄/).waitFor();
      assert.equal(await page.evaluate(() => localStorage.getItem('momo_orders')),localOrders);
      await page.getByRole('button',{name:'備份後覆蓋這台'}).click();
      await page.getByRole('dialog',{name:'使用雲端覆蓋這台裝置'}).getByRole('alert').getByText(/寫入這台裝置.*原資料已回復/).waitFor();
      assert.equal(await page.evaluate(() => localStorage.getItem('momo_orders')),localOrders);
      assert.equal(await page.evaluate(() => localStorage.getItem('momo_expenses')),originalExpenses);
      assert.equal(await page.evaluate(() => localStorage.getItem('momo_restore_in_progress')),null);
      await page.evaluate(() => { window.failDeviceWrite = false; });
      await page.getByRole('button',{name:'備份後覆蓋這台'}).click();
      await page.getByText('已改用雲端版本，並保留這台裝置的舊資料').waitFor();
      assert.equal(await page.evaluate(() => window.__MOMO_QA_APP__.orders[0].id),'cloud-replace');
      assert.deepEqual(await page.evaluate(() => window.__MOMO_QA_APP__.crmList.map(c => [c.name,c.count,c.totalSpent])), [['測試',2,1500]]);
      assert.deepEqual(await page.evaluate(async () => {
        const app = window.__MOMO_QA_APP__;
        const payload = app.buildCloudPayloads();
        await app.upsertCloudRows('prepaid_ledger', payload.prepaid_ledger, 'id', true, new Set(payload.orders.map(row => row.id)));
        return app.prepaidLedger.map(row => [row.id,row.sourceOrderId,row.signedAmount]);
      }), [['legacy-reversal','missing-order',-500],['legacy-topup','missing-order',500]]);
      assert.equal(await page.evaluate(async () => {
        const app = window.__MOMO_QA_APP__;
        const entries = await app.deviceRecoveryStore('readonly', store => store.getAll());
        return entries.some(archive => archive.reason === 'pre_cloud_replace' && archive.payload.momo_orders.some(row => row.id === 'fixture'));
      }), true);
      await page.evaluate(() => { window.__MOMO_QA_APP__.activeTab = 'safety'; });
      if (!(await safety.getByRole('button',{name:'從檔案還原',exact:true}).isVisible()))
        await safety.getByRole('button',{name:/備份與還原/}).click();
      await safety.locator('input[type=file]').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(filePayload)});
      await page.getByRole('heading',{name:'預覽備份檔'}).waitFor();
      await page.getByRole('button',{name:'確認還原到本機'}).click();
      await page.getByText('備份已還原到本機；雲端同步已暫停',{exact:true}).waitFor();
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('momo_orders'))[0].id),'restore-fixture');
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('momo_prepaidLedger')).map(row => [row.id,row.sourceOrderId,row.signedAmount])),
        [['legacy-topup','missing-order',500],['legacy-reversal','missing-order',-500]]);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('momo_cloud_restore_pending')).source),'json_import_restore');
      assert.equal(await page.evaluate(() => window.__MOMO_QA_APP__.prepaidLedger.length),2);
      assert.deepEqual(await page.evaluate(() => {
        const app = window.__MOMO_QA_APP__;
        const cards = app.crmList.map(c => [c.name,c.count,c.totalSpent]);
        app.goToCustomerCRM('cust-z');
        return cards;
      }), [['備份測試',3,1000]]);
      await page.getByText('同稱號已自動歸戶',{exact:true}).waitFor({timeout:6000}).catch(async error => {
        console.error('CRM state:', await page.evaluate(() => {
          const app = window.__MOMO_QA_APP__;
          return {tab:app.activeTab,expanded:app.expandedCrmCustomerName,filter:app.crmFilterMode, crmPage:!!document.querySelector('.momo-crm-page'),
            cards:app.visibleCrmList.map(c=>[c.id,c.name]), panels:document.querySelectorAll('.crm-profile-panel').length};
        }));
        throw error;
      });
      await page.getByRole('combobox',{name:'原始帳戶與配方檔案'}).selectOption('cust-z');
      assert.deepEqual(await page.evaluate(() => {
        const app = window.__MOMO_QA_APP__, card = app.crmList[0];
        return [app.crmProfileDraft(card).note, app.expandedCrmDetails.prepaidTimeline.length, app.orders.map(o=>o.customerId)];
      }), ['原始配方 Z',0,['cust-a','cust-z',null]]);
      await page.evaluate(() => { window.__MOMO_QA_APP__.activeTab = 'safety'; });
      if (!(await safety.getByRole('button',{name:'下載覆蓋前的保護副本'}).isVisible()))
        await safety.getByRole('button',{name:/備份與還原/}).click();
      assert.deepEqual(await page.evaluate(() => window.cloudCalls),[]);
      const downloaded = page.waitForEvent('download');
      await safety.getByRole('button',{name:'下載覆蓋前的保護副本'}).click();
      assert.match((await downloaded).suggestedFilename(), /裝置保護副本.*\.json$/);
      await page.evaluate(async () => {
        const app = window.__MOMO_QA_APP__;
        const archive = await app.archiveDeviceBeforeReplacement('simulated_browser_interruption');
        localStorage.setItem('momo_restore_in_progress', JSON.stringify({version:2,id:archive.id,startedAt:archive.time}));
        localStorage.setItem('momo_orders', '[]');
        localStorage.removeItem('momo_cloud_restore_pending');
      });
      await page.reload();
      await page.waitForFunction(() => window.__MOMO_QA_APP__?.orders?.[0]?.id === 'restore-fixture');
      assert.equal(await page.evaluate(() => localStorage.getItem('momo_restore_in_progress')),null);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('momo_cloud_restore_pending')).source),'json_import_restore');
      assert.deepEqual(await page.evaluate(() => window.__MOMO_QA_APP__.crmList.map(c => [c.name,c.count,c.totalSpent])), [['備份測試',3,1000]]);
      await verifyTopup(page);
      await ctx.close();
      console.log('Optional closeout and topup passed at width', width);
    }
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });

async function verifyPeriodTools(page) {
  const before=await page.evaluate(()=>{
    const a=window.__MOMO_QA_APP__;
    Object.assign(a,{operatingToday:'2026-12-20',selectedYear:'2026',selectedMonth:'12'});
    a.newOrder.date=a.newExpense.date=a.operatingToday;
    return [localStorage.momo_orders,localStorage.momo_expenses];
  });
  const picker=page.locator('.mobile-month-label:visible,.desktop-month-label:visible');
  if(page.viewportSize().width<640){
    const p=await picker.boundingBox();
    assert.ok(p.height>=44);
    await page.mouse.move(p.x+p.width/2,p.y+20);
    await page.mouse.down();
    await page.mouse.move(p.x+p.width/2+22,p.y+20,{steps:4});
    await page.mouse.up();
    assert.equal(await page.locator('dialog[open]').count(),0,'short swipe is not a tap');
    assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.selectedMonth),'12');
  }
  await picker.click();
  await page.locator('.period-picker').getByRole('button',{name:'7 月',exact:true}).click();
  await page.getByText(/淨利暫估.*7 月未見薪資/).first().waitFor();
  await picker.click();
  await page.getByRole('button',{name:'回到本月'}).click();
  for(const [tab,label,editor] of [['expenses','修正支出','expense'],['orders','修正業績','order']]){
    await page.evaluate(()=>{
      const a=window.__MOMO_QA_APP__;
      a.orders[0].paymentMethod=a.expenses[0].paymentMethod='無效';
      a.activeTab='safety';
      a.selectedMonth='12';
      a.runIntegrityCheck(false);
    });
    await page.getByRole('button',{name:label,exact:true}).first().click();
    await page.locator('.momo-'+tab+'-page [data-review-target=true]').first().waitFor();
    assert.equal(await page.evaluate(()=>window.__MOMO_QA_APP__.selectedMonth),'07');
    await page.getByRole('button',{name:editor==='order'?'＋記業績':'＋記支出',exact:true}).click();
    await page.getByRole('button',{name:'改記到 7 月'}).click();
    assert.equal(await page.evaluate(e=>window.__MOMO_QA_APP__[e].date,editor==='order'?'newOrder':'newExpense'),'2026-07-20');
    await page.evaluate(()=>{const a=window.__MOMO_QA_APP__;a.showExpenseForm=a.showMobileAddOrderForm=false;});
  }
  assert.deepEqual(await page.evaluate(()=>[localStorage.momo_orders,localStorage.momo_expenses]),before);
}

async function verifyTopup(page) {
  await page.evaluate(()=>{
    const app=window.__MOMO_QA_APP__;
    const day=app.operatingToday;
    const payment={customerId:'acct',customerName:'測試儲值',date:day};
    Object.assign(app,{activeTab:'dashboard',selectedYear:day.slice(0,4),selectedMonth:day.slice(5,7),
      customers:[{id:'acct',name:'測試儲值'}],prepaidLedger:[],cloudRestorePending:null,
      orders:[{...payment,id:'first',serviceName:'儲值進帳',paymentMethod:'儲值進帳',topupChannel:'現金',amount:1500},
        {...payment,id:'cut',serviceName:'剪髮',paymentMethod:'現金',amount:600}]});
    app.reconcilePrepaidLedger();
    window.topupOriginal=JSON.stringify(app.orders);
  });
  await page.getByRole('button',{name:'快速新增',exact:true}).click();
  await page.locator('.quick-sheet').getByText('顧客儲值',{exact:true}).click();
  const lookup=page.locator('.studio-dialog[open] input');
  await lookup.fill('測試');
  await lookup.press('Enter');
  await page.locator('.studio-list').getByText('測試儲值',{exact:true}).waitFor({timeout:3000});
  await lookup.fill('測試儲值');
  await lookup.press('Enter');
  const form=page.locator('.daily-form-dialog');
  await form.getByText('NT$ 1,500',{exact:true}).first().waitFor();
  assert.equal(await form.getByPlaceholder('如: 洗+剪').count(),0);
  await form.getByPlaceholder('輸入儲值金額').fill('3000');
  await form.getByRole('button',{name:'轉帳',exact:true}).click();
  await form.getByText('NT$ 4,500',{exact:true}).waitFor();
  await form.getByRole('button',{name:'確認儲值'}).click();
  await form.waitFor({state:'hidden',timeout:6000});
  assert.deepEqual(await page.evaluate(()=>{
    const a=window.__MOMO_QA_APP__;
    const added=a.orders.at(-1);
    return [added.paymentMethod,added.topupChannel,a.prepaidTotalsByCustomer.acct.balance,
      a.monthlySettlementSummary.serviceRevenue,JSON.stringify(a.orders.slice(0,-1))===window.topupOriginal];
  }),['儲值進帳','轉帳',4500,600,true]);
}

async function checkReportScopes(page, width) {
  const result = await page.evaluate(() => {
    const app = window.__MOMO_QA_APP__;
    const saved = Object.fromEntries(['orders','expenses','customers','syncReport','backupStatus','selectedMonth',
      'operatingToday','downloadSectionedCSV','recordOperation','crmFormulas','showToast'].map(key=>[key,app[key]]));
    try {
      const order = saved.orders[0], expense = saved.expenses[0];
      app.operatingToday = '2026-07-20';
      app.selectedMonth = '07';
      app.orders = [order, {...order,id:'same',date:'2025-07-02'}, {...order,id:'later',date:'2025-07-21'}];
      app.expenses = [expense, {...expense,id:'prev',date:'2025-07-02'}, {...expense,id:'after',date:'2025-09-01'}];
      const {revenue,expenses} = app.reportComparisons;
      app.syncReport = {period:'2026-11',issues:[
        {type:'invalid_amount',date:'2026-11-15',message:'其他月'},
        {type:'unmatched_service_config',date:'2026-11-15',serviceName:'其他月份服務'}
      ]};
      app.backupStatus = 'error';
      const clean = app.monthlyReportCompleteness.ready;
      app.syncReport.issues.push({type:'invalid_amount',date:'2026-07-10',message:'當月金額異常'});
      const issueCount = app.monthlyReportCompleteness.issueCount;
      app.syncReport.issues.push({type:'unmatched_service_config',date:'2026-07-01',serviceName:'其他月份服務'});
      const withPricing = app.monthlyReportCompleteness.issueCount;
      app.orders.push({...order,id:'last-month',date:'2026-06-10',amount:300});
      let rows;
      app.downloadSectionedCSV = (_,sections)=>{rows = Object.fromEntries(sections[0].rows);};
      app.recordOperation = app.showToast = () => {};
      app.exportMonthlySettlementReport();
      app.customers = [{id:'perm',name:'燙髮測試'}];
      app.orders = ['2025-08-01','2025-12-01','2026-04-11'].map((date,i)=>({
        ...order,id:'perm'+i,date,customerName:'燙髮測試',customerId:'perm',amount:4000,serviceName:'燙髮'
      }));
      const customer = app.crmList[0];
      const risk = app.crmReturnMatrix.find(cell=>cell.key==='attention').count;
      app.crmFormulas = {perm:{followupDays:200}};
      app.operatingToday='2026-10-20';
      return [revenue, expenses, clean, issueCount, withPricing, rows['服務筆數比較'], rows['平均客單比較'],
        customer.daysSinceLastVisit, customer.returnGroup, risk, app.crmList[0].returnGroup,app.crmList[0].serviceObservations[0].group];
    } finally {Object.assign(app,saved);}
  });
  assert.deepEqual(result.slice(0,5), [0,0,true,1,2]);
  assert.match(result[5], / 0%$/);
  assert.match(result[6], / 100%$/);
  assert.deepEqual(result.slice(7),[100,'upcoming',0,'upcoming','upcoming']);
  await page.evaluate(()=>void Object.assign(window.__MOMO_QA_APP__,{
    reportAnalysisTab:'monthly', ordersSearchQuery:'其他人',ordersFilterCategory:'染髮',ordersFilterPayment:'轉帳'
  }));
  const july = page.locator('.report-monthly-table tbody tr').filter({hasText:'7月'}).first();
  await july.waitFor();
  if (width < 640) {
    const net = july.locator('td:nth-child(4)');
    assert.equal(await net.getAttribute('data-title'),'淨利');
    assert.notEqual(await net.evaluate(e=>getComputedStyle(e,'::before').content),'none');
  }
  await july.click();
  await page.locator('.momo-orders-page').waitFor();
  assert.deepEqual(await page.evaluate(()=>{
    const a=window.__MOMO_QA_APP__;
    return [a.selectedMonth,a.ordersFilterActive,a.filteredOrders.length];
  }),['07',false,1]);
  await page.evaluate(()=>void Object.assign(window.__MOMO_QA_APP__,{activeTab:'report',reportAnalysisTab:'trend'}));
  await page.locator('.report-annual-panel').waitFor();
}
