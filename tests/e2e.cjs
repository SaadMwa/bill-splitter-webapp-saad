// Browser end-to-end checks for FairShare. Run:  node tests/e2e.cjs   (needs `puppeteer-core` resolvable and Chrome/Edge installed;
// set CHROME_PATH if Chrome is not in the default Windows location). Uses an isolated browser profile, so your real data is untouched.
const http = require('http'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const root = path.join(__dirname, '..');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + extra}`); };
const eq = (name, a, b) => check(name, JSON.stringify(a) === JSON.stringify(b), `got ${JSON.stringify(a)} expected ${JSON.stringify(b)}`);

const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html' }); res.end(d); } });
});

const NAMES = ['Saad', 'Ali', 'Ahmed', 'Hamza', 'Usman'];
const legacyWorkspace = () => {
  const members = NAMES.map((name, i) => ({ id: 'm' + i, name }));
  const all = members.map(m => m.id);
  return { version: 1, activeGroupId: 'g1', groups: [{ id: 'g1', name: 'Trip', currency: 'PKR', participants: members, myMemberId: 'm0',
    expenses: [{ id: 'old1', title: 'Legacy lunch', amountCents: 100003, category: 'Food', payerId: 'm0', participantIds: all, date: '2025-01-02', createdAt: 1 }],
    settlements: [{ id: 's1', fromId: 'm1', toId: 'm0', amountCents: 5000, date: '2025-01-03', createdAt: 2 }] }] };
};

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = `http://localhost:${server.address().port}/index.html`;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on('pageerror', e => consoleErrors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/fonts\.g|ERR_|favicon|blob:x/.test(m.text() + (m.location().url || ''))) consoleErrors.push(m.text()); });
  await page.setViewport({ width: 1280, height: 900 });
  let dialogAnswer = true; const dialogs = [];
  page.on('dialog', d => { dialogs.push(d.message()); dialogAnswer ? d.accept() : d.dismiss(); });

  const load = async ws => { await page.goto(url); if (ws) { await page.evaluate(w => localStorage.setItem('fairshare.workspace.v1', JSON.stringify(w)), ws); await page.reload(); } };
  const store = () => page.evaluate(() => JSON.parse(localStorage.getItem('fairshare.workspace.v1')));
  const nav = p => page.evaluate(p => document.querySelector(`.nav-item[data-page="${p}"]`).click(), p);
  const parseMoney = t => { const neg = /−|-/.test(t); const n = Math.round(parseFloat(t.replace(/[^0-9.]/g, '')) * 100); return neg ? -n : n; };
  const balances = async () => { await nav('balances'); return page.$$eval('.balance-card', cards => Object.fromEntries(cards.map(c => [c.querySelector('strong').textContent.trim(), c.querySelector('.balance-card-value').textContent]))).then(o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, parseMoney(v)]))); };
  const openForm = async () => { await page.click('#quickAdd'); await page.waitForSelector('#expenseForm'); };
  const fillBasics = async (title, amount, payer) => {
    await page.$eval('#expenseTitle', (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, title);
    await page.$eval('#expenseAmount', e => { e.value = ''; });
    await page.type('#expenseAmount', String(amount));
    await page.$eval('#expensePayer', (s, n) => { s.value = [...s.options].find(o => o.textContent.trim() === n).value; }, payer);
  };
  const setShared = names => page.$$eval('#expenseForm .check-option', (labels, names) => labels.forEach(l => { const i = l.querySelector('input'); if (i.checked !== names.includes(l.textContent.trim())) i.click(); }), names);
  const method = m => page.click(`#expenseForm input[name="splitMethod"][value="${m}"]`);
  const setShare = async (name, v) => { const sel = await page.$$eval('.share-row', (rows, n) => { const r = rows.find(r => r.querySelector('label').textContent === n); return '#' + r.querySelector('input').id; }, name); await page.$eval(sel, e => { e.value = ''; }); if (v !== '') await page.type(sel, String(v)); };
  const nb = s => s.replace(/\u00a0/g, ' ');
  const status = () => page.$eval('#allocationStatus', e => e.textContent).then(nb);
  const summary = () => page.evaluate(() => ({ total: sumTotal.textContent, allocated: sumAllocated.textContent, rem: sumRemaining.textContent, label: sumRemainingLabel.textContent })).then(o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, nb(v)])));
  const submitDisabled = () => page.$eval('#expenseSubmit', b => b.disabled);
  const submit = () => page.click('#expenseSubmit');
  const lastExpense = async () => { const s = await store(); return s.groups[0].expenses.at(-1); };
  const expenseCount = async () => (await store()).groups[0].expenses.length;

  // ---------- Legacy data preserved ----------
  await load(legacyWorkspace());
  let s = await store();
  check('Legacy workspace loads untouched (key kept, no reset)', s.groups[0].name === 'Trip' && s.groups[0].expenses[0].id === 'old1' && s.groups[0].settlements.length === 1);
  let bal = await balances();
  // 100003 split 5 ways: 20001 x3, 20000 x2 -> Saad paid 100003, owes 20001 => +80002; Ali owes 20001, paid 5000 => -15001
  eq('Legacy equal split balances (Saad)', bal.Saad, 100003 - 20001 - 5000);
  eq('Legacy equal split balances (Ali)', bal.Ali, -20001 + 5000);
  eq('Legacy balances sum to zero', Object.values(bal).reduce((a, b) => a + b, 0), 0);
  const baseline = bal;

  // ---------- Test 1: equal split 5000 / 5 ----------
  await openForm();
  check('Equal split is default', await page.$eval('input[name="splitMethod"][value="equal"]', e => e.checked));
  eq('All active members selected by default', await page.$$eval('input[name="participants"]:checked', e => e.length), 5);
  await fillBasics('Equal dinner', 5000, 'Saad');
  eq('Equal: status', await status(), 'Shared equally. The shares add up to the total.');
  eq('Equal: shares preview', await page.$$eval('.share-row:not([hidden]) .share-calc', e => e.map(x => x.textContent.replace(/\u00a0/g, ' '))), Array(5).fill('PKR 1,000'));
  check('Custom inputs hidden in equal mode', await page.$$eval('.share-input', e => e.every(i => getComputedStyle(i).display === 'none')));
  await submit();
  let ex = await lastExpense();
  eq('Test1 saved equal 500000 cents, method equal', [ex.amountCents, ex.splitMethod, ex.shares], [500000, 'equal', undefined]);
  bal = await balances();
  eq('Test1 Saad delta (+5000-1000)', bal.Saad - baseline.Saad, 400000);
  eq('Test1 Ali delta', bal.Ali - baseline.Ali, -100000);

  // ---------- Equal rounding: 100.01 / 3 ----------
  await openForm(); await fillBasics('Odd split', '100.01', 'Ali'); await setShared(['Saad', 'Ali', 'Ahmed']); await submit();
  ex = await lastExpense();
  const sharesSum = (await store()).groups[0].expenses.at(-1);
  bal = await balances();
  eq('Rounding: balances still sum to zero', Object.values(bal).reduce((a, b) => a + b, 0), 0);
  await page.evaluate(() => 0);

  // ---------- Test 2: custom 1500/1000/800/700/1000 ----------
  const before2 = await balances();
  await openForm(); await fillBasics('Restaurant Dinner', 5000, 'Saad'); await method('custom');
  eq('Custom: inputs visible per selected participant', await page.$$eval('.share-row:not([hidden]) .share-input', e => e.filter(i => getComputedStyle(i).display !== 'none').length), 5);
  const amounts = { Saad: 1500, Ali: 1000, Ahmed: 800, Hamza: 700, Usman: 1000 };
  for (const [n, v] of Object.entries(amounts)) await setShare(n, v);
  eq('Custom summary valid', await summary(), { total: 'PKR 5,000', allocated: 'PKR 5,000', rem: 'PKR 0', label: 'Remaining amount' });
  eq('Custom valid status', await status(), 'Allocation is complete. Ready to save.');
  check('Save enabled when valid', !(await submitDisabled()));
  await submit();
  ex = await lastExpense();
  eq('Test2 stored custom shares', [ex.splitMethod, ex.shares.map(x => x.cents), ex.shares.reduce((a, x) => a + x.cents, 0)], ['custom', [150000, 100000, 80000, 70000, 100000], 500000]);
  const after2 = await balances();
  // Saad paid 5000, owes 1500 -> +3500 ; others minus their share
  eq('Test2/6 Saad (payer+participant) delta', after2.Saad - before2.Saad, 350000);
  eq('Test2 Ali delta', after2.Ali - before2.Ali, -100000);
  eq('Test2 Ahmed delta', after2.Ahmed - before2.Ahmed, -80000);
  eq('Test2 Hamza delta', after2.Hamza - before2.Hamza, -70000);
  eq('Test2 Usman delta', after2.Usman - before2.Usman, -100000);
  const customId = ex.id;

  // ---------- Test 3 & 4: under / over allocation ----------
  const n0 = await expenseCount();
  await openForm(); await fillBasics('Under', 5000, 'Saad'); await method('custom');
  for (const [n, v] of Object.entries({ Saad: 1500, Ali: 1000, Ahmed: 800, Hamza: 700, Usman: 500 })) await setShare(n, v);
  eq('Test3 remaining message', await status(), 'PKR 500 remaining. Complete the allocation before saving.');
  eq('Test3 summary', await summary(), { total: 'PKR 5,000', allocated: 'PKR 4,500', rem: 'PKR 500', label: 'Remaining amount' });
  check('Test3 save disabled', await submitDisabled());
  await page.$eval('#expenseForm', f => f.requestSubmit()); // forced submit must still be refused
  eq('Test3 nothing saved', await expenseCount(), n0);
  check('Test3 form error shown on forced submit', await page.$eval('#formError', e => e.classList.contains('show')));
  await setShare('Usman', 1000 + 500);
  eq('Test4 over message', await status(), 'PKR 500 over-allocated. Reduce the amounts before saving.');
  eq('Test4 label', (await summary()).label, 'Over-allocated');
  check('Test4 save disabled', await submitDisabled());
  await page.$eval('#expenseForm', f => f.requestSubmit());
  eq('Test4 nothing saved', await expenseCount(), n0);
  // invalid inputs
  await setShare('Usman', '-5'); check('Negative rejected', /valid amount/.test(await status()) && await submitDisabled());
  await setShare('Usman', 'abc'); check('Letters rejected', /valid amount/.test(await status()) && await submitDisabled());
  await setShare('Usman', '1.234'); check('3 decimals rejected', /valid amount/.test(await status()) && await submitDisabled());
  await setShare('Usman', '1e3'); check('Exponent rejected', /valid amount/.test(await status()) && await submitDisabled());
  // switching preserves entries
  await setShare('Usman', 1000);
  await method('equal');
  check('Equal switch warns custom kept', /custom amounts are kept/.test(await status()));
  await method('custom');
  eq('Custom amounts survive method switch', await page.$$eval('.share-row:not([hidden]) .share-input', e => e.map(i => i.value)), ['1500', '1000', '800', '700', '1000']);
  // unselecting a participant drops them from the allocation without touching others
  await setShared(['Saad', 'Ali', 'Ahmed', 'Hamza']);
  eq('Deselect: allocated recalculates', (await summary()).rem, 'PKR 1,000');
  eq('Deselect: rows hidden', await page.$$eval('.share-row:not([hidden])', e => e.length), 4);
  await page.click('[data-action="clear-people"]');
  eq('Clear: needs a participant', await status(), 'Select at least one person to share this expense.');
  await page.click('[data-action="select-all-people"]');
  eq('Select all restores 5', await page.$$eval('input[name="participants"]:checked', e => e.length), 5);
  eq('Entries kept after clear/select all', await page.$$eval('.share-row:not([hidden]) .share-input', e => e.map(i => i.value)), ['1500', '1000', '800', '700', '1000']);
  await page.click('[data-action="close-modal"]');

  // ---------- Test 5: payer not a participant ----------
  const before5 = await balances();
  await openForm(); await fillBasics('Saad treats', 5000, 'Saad'); await setShared(['Ali', 'Ahmed', 'Hamza']); await submit();
  const after5 = await balances();
  eq('Test5 Saad credited full 5000 w/o share', after5.Saad - before5.Saad, 500000);
  eq('Test5 Ali charged 1666.67 (first get extra cent)', after5.Ali - before5.Ali, -166667);
  eq('Test5 Ahmed charged 1666.67', after5.Ahmed - before5.Ahmed, -166667);
  eq('Test5 Hamza charged 1666.66', after5.Hamza - before5.Hamza, -166666);
  eq('Test5 Usman unaffected', after5.Usman - before5.Usman, 0);
  eq('Balances sum to zero', Object.values(after5).reduce((a, b) => a + b, 0), 0);

  // custom + non-participant payer
  const before5b = await balances();
  await openForm(); await fillBasics('Custom outsider payer', 3000, 'Saad'); await setShared(['Ali', 'Ahmed']); await method('custom');
  await setShare('Ali', 2000); await setShare('Ahmed', 1000); await submit();
  const after5b = await balances();
  eq('Custom, payer outside: Saad +3000', after5b.Saad - before5b.Saad, 300000);
  eq('Custom, payer outside: Ali -2000', after5b.Ali - before5b.Ali, -200000);
  eq('Custom, payer outside: Ahmed -1000', after5b.Ahmed - before5b.Ahmed, -100000);

  // ---------- Settlement suggestions reflect balances & mark-paid works ----------
  await nav('settlements');
  const sugg = await page.$$eval('#pageContent .settlement-card button[data-action="mark-paid"]', b => b.map(x => ({ f: x.dataset.from, t: x.dataset.to, a: +x.dataset.amount })));
  const cur = await store(); const g = cur.groups[0];
  const net = {}; g.participants.forEach(p => net[p.id] = 0);
  sugg.forEach(x => { net[x.f] += x.a; net[x.t] -= x.a; });
  const balNow = await balances(); const byId = Object.fromEntries(g.participants.map(p => [p.id, balNow[p.name]]));
  check('Suggestions exactly clear every balance', g.participants.every(p => byId[p.id] + net[p.id] === 0), JSON.stringify({ byId, net }));
  await nav('settlements'); await page.click('#pageContent button[data-action="mark-paid"]');
  const afterPay = await balances();
  check('Mark as paid records settlement, total still zero', (await store()).groups[0].settlements.length === 2 && Object.values(afterPay).reduce((a, b) => a + b, 0) === 0);

  // ---------- Test 7: edit custom expense ----------
  const beforeEdit = await balances();
  await nav('expenses');
  await page.evaluate(id => document.querySelector(`[data-action="edit-expense"][data-id="${id}"]`).click(), customId);
  await page.waitForSelector('#expenseForm');
  check('Edit opens in custom mode', await page.$eval('input[name="splitMethod"][value="custom"]', e => e.checked));
  eq('Edit shows stored amounts', await page.$$eval('.share-row:not([hidden]) .share-input', e => e.map(i => i.value)), ['1500.00', '1000.00', '800.00', '700.00', '1000.00']);
  await setShare('Saad', 1000); await setShare('Ali', 1500);
  eq('Edit valid still', await status(), 'Allocation is complete. Ready to save.');
  await submit();
  const afterEdit = await balances();
  eq('Test7 Saad improves by 500', afterEdit.Saad - beforeEdit.Saad, 50000);
  eq('Test7 Ali worsens by 500', afterEdit.Ali - beforeEdit.Ali, -50000);
  eq('Test7 stored shares', (await store()).groups[0].expenses.find(e => e.id === customId).shares.map(x => x.cents), [100000, 150000, 80000, 70000, 100000]);
  // custom -> equal edit drops shares
  await nav('expenses');
  await page.evaluate(id => document.querySelector(`[data-action="edit-expense"][data-id="${id}"]`).click(), customId);
  await page.waitForSelector('#expenseForm'); await method('equal'); await submit();
  const conv = (await store()).groups[0].expenses.find(e => e.id === customId);
  eq('Custom->equal edit clears shares', [conv.splitMethod, conv.shares], ['equal', undefined]);
  // legacy expense edit keeps working
  await nav('expenses');
  await page.evaluate(() => document.querySelector('[data-action="edit-expense"][data-id="old1"]').click());
  await page.waitForSelector('#expenseForm');
  check('Legacy expense opens as equal split', await page.$eval('input[name="splitMethod"][value="equal"]', e => e.checked));
  eq('Legacy amount shown', await page.$eval('#expenseAmount', e => e.value), '1000.03');
  await page.click('[data-action="close-modal"]');

  // ---------- Test 9: persistence (reload) then Test 8 deletion ----------
  // Make a custom expense with an awkward amount, reload, compare.
  await openForm(); await fillBasics('Awkward', '1234.56', 'Hamza'); await setShared(['Saad', 'Ali', 'Usman']); await method('custom');
  await setShare('Saad', '0.01'); await setShare('Ali', '1,000'); await setShare('Usman', '234.55'); 
  eq('Awkward amounts valid', await status(), 'Allocation is complete. Ready to save.');
  await submit();
  const beforeReload = await balances(); const storeBefore = await store();
  await page.reload(); await page.waitForSelector('#pageContent');
  const afterReload = await balances();
  eq('Test9 balances identical after refresh', afterReload, beforeReload);
  eq('Test9 stored data identical after refresh', await store(), storeBefore);
  const awk = (await store()).groups[0].expenses.at(-1);
  eq('Test9 awkward shares exact integer cents', awk.shares.map(x => x.cents), [1, 100000, 23455]);
  const beforeDel = afterReload;
  await nav('expenses');
  await page.evaluate(id => document.querySelector(`[data-action="delete-expense"][data-id="${id}"]`).click(), awk.id);
  await page.click('[data-action="confirm-delete-expense"]');
  const afterDel = await balances();
  eq('Test8 Hamza paid 1234.56 removed', afterDel.Hamza - beforeDel.Hamza, -123456);
  eq('Test8 Ali share removed', afterDel.Ali - beforeDel.Ali, 100000);
  eq('Test8 Saad share removed', afterDel.Saad - beforeDel.Saad, 1);
  eq('Test8 Usman share removed', afterDel.Usman - beforeDel.Usman, 23455);
  eq('Test8 total still zero', Object.values(afterDel).reduce((a, b) => a + b, 0), 0);

  // ---------- Tampered custom data falls back safely, no data wipe ----------
  const bad = legacyWorkspace(); bad.groups[0].expenses.push({ id: 'bad', title: 'Broken custom', amountCents: 10000, category: 'Food', payerId: 'm0', participantIds: ['m0', 'm1'], splitMethod: 'custom', shares: [{ participantId: 'm0', cents: 1 }, { participantId: 'm1', cents: 1 }], date: '2025-01-04', createdAt: 3 });
  await load(bad);
  const sb = await store(); check('Inconsistent custom split does not wipe workspace', sb.groups.length === 1 && sb.groups[0].expenses.length === 2);
  const bb = await balances(); eq('Inconsistent custom treated as equal (sum zero)', Object.values(bb).reduce((a, b) => a + b, 0), 0);

  // ---------- Deleting the only group ----------
  await load(legacyWorkspace()); await nav('groups');
  check('Delete offered for the only group', !!(await page.$('[data-action="delete-group"]')));
  await page.click('[data-action="delete-group"]'); await page.click('[data-action="confirm-delete-group"]');
  check('Empty state shown after deleting last group', /Create your first group/.test(await page.$eval('#pageContent', e => e.textContent)));
  await page.click('#quickAdd'); check('Add expense with no group is safe', !(await page.$('#expenseForm')));
  await page.reload(); check('No-group state survives refresh', (await store()).groups.length === 0 && /Create your first group/.test(await page.$eval('#pageContent', e => e.textContent)));
  await page.click('[data-action="new-group"]'); await page.type('#groupName', 'Fresh'); await page.click('#groupForm button[type=submit]');
  check('New group can be created afterwards', (await store()).groups[0]?.name === 'Fresh');

  // ---------- Reliability & usability features ----------
  await load(legacyWorkspace());
  check('Reload-sample-data hidden when no demo group', await page.$eval('#resetDemo', e => e.hidden));
  // search + date + category filter
  await openForm(); await fillBasics('Taxi to airport', 600, 'Ali'); await submit();
  await nav('expenses');
  await page.type('#expenseSearch', 'taxi');
  eq('Search filters the list', await page.$$eval('#expenseList .expense-row', e => e.length), 1);
  check('Search keeps input focus', await page.evaluate(() => document.activeElement.id === 'expenseSearch'));
  await page.$eval('#expenseSearch', e => { e.value = 'ali'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  eq('Search matches payer name', await page.$$eval('#expenseList .expense-row', e => e.length), 1);
  await page.click('[data-action="clear-filters"]');
  eq('Clear restores all', await page.$$eval('#expenseList .expense-row', e => e.length), 2);
  await page.$eval('#expenseTo', e => { e.value = '2025-12-31'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  eq('Date range filter (To)', await page.$$eval('#expenseList .expense-row strong', e => e.map(x => x.textContent)), ['Legacy lunch']);
  await page.click('[data-action="clear-filters"]');
  // copy summary
  await nav('settlements');
  await page.evaluate(() => { window.__copied = null; Object.defineProperty(navigator, 'clipboard', { value: { writeText: t => { window.__copied = t; return Promise.resolve(); } }, configurable: true }); });
  await page.click('[data-action="copy-summary"]');
  await page.waitForFunction(() => window.__copied);
  const copied = await page.evaluate(() => window.__copied);
  check('Copy summary has balances and payments', /Trip — expense summary/.test(copied) && /Balances:/.test(copied) && /pays/.test(copied), copied);
  // settle all + undo
  const preSettle = await store();
  await nav('settlements'); await page.click('[data-action="settle-all"]'); await page.click('[data-action="confirm-settle-all"]');
  const settled = await balances();
  check('Record all brings every balance to zero', Object.values(settled).every(v => v === 0), JSON.stringify(settled));
  await nav('settlements'); eq('Nothing left to settle', await page.$$eval('[data-action="mark-paid"]', e => e.length), 0);
  await page.click('.toast-action');
  eq('Undo restores pre-settlement data', (await store()).groups[0].settlements.length, preSettle.groups[0].settlements.length);
  // delete expense + undo
  await nav('expenses');
  const nBefore = await expenseCount();
  await page.click('[data-action="delete-expense"]'); await page.click('[data-action="confirm-delete-expense"]');
  eq('Expense deleted', await expenseCount(), nBefore - 1);
  await page.click('.toast-action');
  eq('Undo brings expense back', await expenseCount(), nBefore);
  // unsaved-form guard
  await openForm(); await page.type('#expenseTitle', 'Half typed');
  dialogAnswer = false; dialogs.length = 0;
  await page.keyboard.press('Escape');
  check('Escape on dirty form asks first and stays open', dialogs.length === 1 && !!(await page.$('#expenseForm')));
  await page.mouse.click(5, 5);
  check('Backdrop click on dirty form also asks first', dialogs.length === 2 && !!(await page.$('#expenseForm')));
  dialogAnswer = true; await page.keyboard.press('Escape');
  check('Confirming discard closes the form', !(await page.$('#expenseForm')));
  await openForm(); dialogs.length = 0; await page.keyboard.press('Escape');
  check('Untouched form closes without asking', dialogs.length === 0 && !(await page.$('#expenseForm')));
  // backup export / import
  const exported = await page.evaluate(() => new Promise(res => { const orig = URL.createObjectURL; URL.createObjectURL = b => { b.text().then(res); URL.createObjectURL = orig; return 'blob:x'; }; document.querySelector('[data-action="export-backup"]').click(); }));
  const backup = JSON.parse(exported);
  eq('Backup export equals stored workspace', backup, await store());
  const file = path.join(process.env.SHOTS || __dirname, 'backup-test.json');
  fs.writeFileSync(file, JSON.stringify(backup));
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('fairshare.workspace.v1')); s.groups[0].expenses = []; localStorage.setItem('fairshare.workspace.v1', JSON.stringify(s)); }); await page.reload();
  eq('Wiped expenses before import', await expenseCount(), 0);
  await (await page.$('#importFile')).uploadFile(file);
  await page.waitForSelector('[data-action="confirm-import"]'); await page.click('[data-action="confirm-import"]');
  { const got = await store(); if (JSON.stringify(got) !== JSON.stringify(backup)) console.log('DIFF', JSON.stringify(got).length, JSON.stringify(backup).length, JSON.stringify(got.groups[0].expenses.length), backup.groups[0].expenses.length); eq('Import restores everything', got, backup); }
  fs.writeFileSync(file, '{"nope":1}');
  await (await page.$('#importFile')).uploadFile(file);
  await page.waitForFunction(() => /not a valid FairShare backup/.test(document.body.textContent));
  eq('Invalid backup rejected, data kept', await store(), backup);
  fs.unlinkSync(file);
  // demo reset visible only with demo data
  const demo = legacyWorkspace(); demo.groups[0].demo = true; await load(demo);
  check('Reload-sample-data shown for demo group', !(await page.$eval('#resetDemo', e => e.hidden)));
  // sticky save button on a phone
  await load(legacyWorkspace()); await page.setViewport({ width: 390, height: 700 }); await openForm(); await method('custom');
  const vis = await page.$eval('#expenseSubmit', b => { const r = b.getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0; });
  check('Save button visible without scrolling on a phone', vis);
  await page.keyboard.press('Escape'); await page.setViewport({ width: 1280, height: 900 });

  // ---------- Less manual work ----------
  await load(legacyWorkspace());
  await openForm();
  eq('Payer pre-selected (the person using the app)', await page.$eval('#expensePayer', e => e.selectedOptions[0].textContent.trim()), 'Saad');
  await page.click('[data-action="close-modal"]');
  await openForm(); await fillBasics('Pick Ali', 100, 'Ali'); await submit();
  await openForm();
  eq('Payer remembered from last expense', await page.$eval('#expensePayer', e => e.selectedOptions[0].textContent.trim()), 'Ali');
  await page.click('[data-action="close-modal"]');
  // title autofill
  await openForm();
  eq('Past titles offered as suggestions', await page.$$eval('#titleSuggestions option', o => o.map(x => x.value).includes('Legacy lunch')), true);
  await page.type('#expenseTitle', 'Legacy lunch'); await page.$eval('#expenseTitle', e => e.dispatchEvent(new Event('change', { bubbles: true })));
  eq('Autofill copies amount from the earlier expense', await page.$eval('#expenseAmount', e => e.value), '1000.03');
  eq('Autofill copies category', await page.$eval('#expenseCategory', e => e.value), 'Food');
  await page.click('[data-action="close-modal"]');
  // custom helpers
  await openForm(); await fillBasics('Helpers', 5000, 'Saad'); await method('custom');
  await page.click('[data-action="clear-amounts"]');
  eq('Clear amounts empties every row', await page.$$eval('.share-row:not([hidden]) .share-input', e => e.every(i => i.value === '')), true);
  await setShare('Saad', 2000);
  await page.click('[data-action="fill-remainder"]');
  eq('Split-the-rest shares 3000 across 4 others', await page.$$eval('.share-row:not([hidden]) .share-input', e => e.map(i => i.value)), ['2000', '750.00', '750.00', '750.00', '750.00']);
  eq('...and the allocation is complete', await status(), 'Allocation is complete. Ready to save.');
  await submit();
  eq('Saved helper expense shares', (await lastExpense()).shares.map(x => x.cents), [200000, 75000, 75000, 75000, 75000]);
  // copy expense
  await nav('expenses');
  const helperId = (await lastExpense()).id;
  await page.evaluate(id => document.querySelector('[data-action="copy-expense"][data-id="' + id + '"]').click(), helperId);
  await page.waitForSelector('#expenseForm');
  eq('Copy opens as a new custom expense with the same amounts', [await page.$eval('#expenseTitle', e => e.value), await page.$eval('input[name="splitMethod"][value="custom"]', e => e.checked), await page.$$eval('.share-row:not([hidden]) .share-input', e => e.map(i => i.value))], ['Helpers', true, ['2000.00', '750.00', '750.00', '750.00', '750.00']]);
  eq('Copy is not an edit', await page.$eval('#expenseForm', f => f.dataset.id), '');
  const cBefore = await expenseCount(); await submit();
  eq('Copy saves as an additional expense', await expenseCount(), cBefore + 1);
  // add several people at once
  await nav('groups'); await page.click('[data-action="add-person"]'); await page.type('#personName', 'Zaid, Idris;  Omar, saad, Zaid');
  await page.click('#personForm button[type=submit]');
  eq('Several names added at once, duplicates skipped', (await store()).groups[0].participants.map(p => p.name).slice(5), ['Zaid', 'Idris', 'Omar']);

  // ---------- Customer-readiness ----------
  await page.goto(url); await page.evaluate(() => localStorage.clear()); await page.reload();
  check('First launch: welcome screen, empty workspace', (await store()).groups.length === 0 && /Split shared costs without the maths/.test(await page.$eval('#pageContent', e => e.textContent)));
  await page.click('[data-action="new-group"]'); await page.type('#groupName', 'Flat 4B'); await page.type('#groupMembers', 'Awais, Musa; saad, awais');
  await page.click('#groupForm button[type=submit]');
  const ng = (await store()).groups[0];
  eq('Group created with members in one step (duplicates removed)', ng.participants.map(p => p.name), ['Awais', 'Musa', 'saad']);
  eq('First name becomes "I am"', ng.myMemberId, ng.participants[0].id);
  await openForm();
  eq('New group: payer pre-selected', await page.$eval('#expensePayer', e => e.selectedOptions[0].textContent.trim()), 'Awais');
  await page.click('[data-action="close-modal"]');
  // unreadable data is parked, not destroyed
  await page.evaluate(() => localStorage.setItem('fairshare.workspace.v1', '{"version":1,"groups":[{"broken":true}]}')); await page.reload();
  const keys = await page.evaluate(() => Object.keys(localStorage));
  check('Unreadable data kept under a recovery key', keys.some(k => k.startsWith('fairshare.workspace.v1.unreadable-')) && /Create your first group/.test(await page.$eval('#pageContent', e => e.textContent)));
  // local dates: 01:30 on 23 Dec in Karachi is still 22 Dec in UTC
  const tz = await browser.newPage(); await tz.emulateTimezone('Asia/Karachi');
  await tz.evaluateOnNewDocument(() => { const R = Date, fixed = R.parse('2026-12-22T20:30:00Z'); class F extends R { constructor(...a) { a.length ? super(...a) : super(fixed); } static now() { return fixed; } } window.Date = F; });
  await tz.goto(url); await tz.evaluate(w => localStorage.setItem('fairshare.workspace.v1', JSON.stringify(w)), legacyWorkspace()); await tz.reload();
  await tz.click('#quickAdd'); await tz.waitForSelector('#expenseForm');
  eq('Default date uses the local calendar day (Karachi)', await tz.$eval('#expenseDate', e => e.value), '2026-12-23');
  await tz.close();

  // ---------- Test 10: responsive ----------
  await load(legacyWorkspace());
  for (const [w, h] of [[1280, 800], [390, 800], [320, 700]]) {
    await page.setViewport({ width: w, height: h });
    await openForm(); await fillBasics('Responsive', 5000, 'Saad'); await method('custom');
    const m = await page.evaluate(() => {
      const modal = document.querySelector('.modal'); const doc = document.documentElement;
      const inputs = [...document.querySelectorAll('.share-input')].filter(i => i.offsetParent); const r = modal.getBoundingClientRect();
      return { docOverflow: doc.scrollWidth > doc.clientWidth, modalOverflow: modal.scrollWidth > modal.clientWidth, inputsInside: inputs.every(i => { const b = i.getBoundingClientRect(); return b.left >= r.left && b.right <= r.right && b.width > 60; }), n: inputs.length };
    });
    check(`Test10 ${w}px: no horizontal overflow, ${m.n} usable inputs`, !m.docOverflow && !m.modalOverflow && m.inputsInside, JSON.stringify(m));
    if (w !== 1280) await page.screenshot({ path: path.join(process.env.SHOTS || __dirname, `form-${w}.png`) });
    else await page.screenshot({ path: path.join(process.env.SHOTS || __dirname, `form-${w}.png`) });
    await page.click('[data-action="close-modal"]');
  }
  await page.setViewport({ width: 1280, height: 900 });
  check('No console errors', consoleErrors.length === 0, consoleErrors.join(' | '));
  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close(); server.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
