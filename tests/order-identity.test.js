const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const MomoCore = require('../assets/momo-core.js');
const source = fs.readFileSync('assets/momo-app.js', 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('        washAndMergeOrders(');
const end = source.indexOf('        // Navigate from dashboard', start);
const merge = vm.runInNewContext('({' + source.slice(start, end) + '}).washAndMergeOrders', {
  MomoCore, localStorage: { getItem: () => null }
});
const state = { orders: [], rawCustomerMap: {}, buildBackupData: () => ({}),
  normalizeMinutes: n => n || null, isBlockedSlot: () => false, isDateLocked: () => false,
  normalizeCustomerName: n => n.trim(), findCustomersByName: () => [{id:'a'}, {id:'b'}],
  persistCurrentStateStrict() {} };
const row = {date: '2020-11-03', customerName: '同名', serviceName:'剪髮', amount:600,
  sourceEventId:'event1', orderId:'A1', paymentMethod:'現金'};
const run = rows => merge.call(state, rows, [], {silent:true});
const batch = [row, {...row, customerName:'同名 XY7890', sourceEventId:'event2', orderId:'A2', paymentMethod:'轉帳'},
  {...row, sourceEventId:'event3', orderId:'A3', paymentMethod:'儲值扣款'}];
assert.equal(run(batch).merged, 2);
assert.equal(run(batch).unchanged, 2);
assert.equal(run([row, {...row, sourceEventId:'copy', orderId:'a1'}]).skipped, 1);
assert.equal(run([{...row, orderId:'another'}]).skipped, 1);
assert.equal(state.orders.length, 2);
assert.ok(state.orders.every(o => o.customerId === null && MomoCore.customerTitle(o.customerName) === '同名'));
assert.equal(run(batch).issues.some(issue => issue.type === 'ambiguous_customer_name' && issue.severity === 'warning'),false);
assert.equal(state.orders.reduce((n,o) => n + o.amount, 0), 1200);
assert.equal(MomoCore.planPrepaidLedgerReconciliation(state.orders, []).length, 0);
state.orders = [];
const profiles = [];
state.findCustomersByName = name => profiles.filter(c => MomoCore.customerTitleKey(c.name) === MomoCore.customerTitleKey(name));
state.findOrCreateCustomer = name => {
  const profile = {id: 'regular', name, gender: '女'};
  profiles.push(profile);
  state.rawCustomerMap[profile.id] = profile;
  return profile;
};
state.resolveMergedCustomerId = id => id;
assert.equal(run(batch).merged, 3);
assert.equal(run(batch).unchanged, 3);
assert.equal(profiles.length, 1);
assert.ok(state.orders.every(order => order.customerId === 'regular'));
assert.deepEqual(state.orders.map(order => order.paymentMethod), ['現金', '轉帳', '儲值扣款']);
state.orders[0].customerId = null;
assert.equal(run([{...row,customerName:'同名ABC123'}]).unchanged, 1);
assert.equal(state.orders.length, 3);
assert.equal(state.orders[0].customerId, null);
console.log('order identity and repeat-sync tests passed');
const previous = JSON.stringify(state.orders);
for (let i = 0; i < 2; i++) {
  const report = merge.call(state, [], [], {silent:true, missingDescriptionEvents:[
    {sourceEventId:'never-booked'}, {sourceEventId:'event1'}, {sourceEventId:'event1'}
  ]});
  assert.equal(report.issues.length, 1);
  assert.equal(report.issues[0].type, 'booked_description_cleared');
  assert.equal(report.issues[0].severity, 'warning');
  assert.equal(report.issues[0].orderId, state.orders[0].id);
  assert.equal(JSON.stringify(state.orders), previous);
}
