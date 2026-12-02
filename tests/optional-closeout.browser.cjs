// Run with playwright-core and Chromium available (or point the two environment
// variables below at local installations). All requests stay in this fixture.
const { chromium } = require(process.env.MOMO_PLAYWRIGHT || 'playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const date = '2025-01-02';
const record = { date, openingCash: 100, actualCashIn: 600, cashExpenses: 0, countedCash: 700, expectedCash: 700, difference: 0, note: '測試舊紀錄' };

(async () => {
  const browser = await chromium.launch({executablePath: process.env.MOMO_CHROMIUM, headless: true});
  try {
    for (const width of [390, 1280]) {
      const ctx = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
      await ctx.route('**/*', async route => {
        const u = new URL(route.request().url());
        if (u.hostname !== 'localhost') return route.abort();
        if (u.pathname === '/api/config') return route.fulfill({json: {auth_required: false}});
        if (u.pathname.startsWith('/api/')) return route.fulfill({json: {}});
        if (u.pathname === '/' || /^\/(assets|icons)\/[\w.-]+$/.test(u.pathname))
          return route.fulfill({path: path.join(root, u.pathname === '/' ? 'index.html' : u.pathname.slice(1))});
        return route.abort();
      });
      await ctx.addInitScript(({date, record}) => {
        localStorage.setItem('momo_closeoutRecords', JSON.stringify({[date]: record}));
        localStorage.setItem('momo_orders', JSON.stringify([{id:'fixture', date:'2026-07-02', customerName:'測試', serviceName:'剪髮', paymentMethod:'現金', amount:600}]));
      }, {date, record});
      const page = await ctx.newPage();
      await page.goto('http://localhost/');
      await page.waitForFunction(() => !!window.__MOMO_QA_APP__);
      assert.doesNotMatch(await page.locator('.momo-dashboard-page').innerText(), /待打烊|去打烊|尚未打烊|完成打烊|每日打烊對帳/);
      const nav = page.locator(width < 640 ? '.mobile-primary-nav' : '.desktop-full-nav');
      await nav.getByRole('button', { name: '業績', exact: false }).first().click();
      await nav.getByRole('button', { name: /更多/ }).click();
      await page.getByRole('button', { name: /打烊對帳/ }).click();
      const sheet = page.getByRole('dialog', {name: '每日打烊對帳'});
      await sheet.locator('input[type=date]').fill(date);
      await sheet.getByText(/已鎖帳；/).waitFor();
      assert.equal(await sheet.locator('input[type=text]').inputValue(), record.note);
      await sheet.getByRole('button', {name:'關閉每日打烊'}).click();
      assert.equal(await page.evaluate(d => window.__MOMO_QA_APP__.isDateLocked(d), date), true);
      assert.deepEqual(await page.evaluate(d => JSON.parse(localStorage.getItem('momo_closeoutRecords'))[d], date), record);
      await ctx.close();
      console.log('Optional closeout passed at width', width);
    }
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
