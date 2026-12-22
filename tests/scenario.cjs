// Full user-journey test: builds a new group through the UI with real names, records expenses, then checks every feature.
// Run: node tests/scenario.cjs   (needs puppeteer-core + Chrome; set SHOTS=<dir> for screenshots). Writes tests/sample-data/friends-trip-backup.json
const http = require('http'), fs = require('fs'), path = require('path'), puppeteer = require('puppeteer-core');
const root = path.join(__dirname, '..');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = process.env.SHOTS || __dirname;
let pass = 0, fail = 0;
const eq = (name, a, b) => { const ok = JSON.stringify(a) === JSON.stringify(b); ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  got ${JSON.stringify(a)} expected ${JSON.stringify(b)}`}`); };
const ok = (name, v, extra = '') => eq(name + (v ? '' : ' ' + extra), !!v, true);
const server = http.createServer((req, res) => { const f = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html')); fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html' }); res.end(d); } }); });

const PEOPLE = ['Saad', 'Awais', 'Musa', 'Bilal', 'Yusuf', 'Ibrahim'];
// Independent model of what the balances must be (cents): [title, total, payer, {name: shareCents}] — built with its own arithmetic.
const equalSplit = (total, names) => Object.fromEntries(names.map((n, i) => [n, Math.floor(total / names.length) + (i < total % names.length ? 1 : 0)]));

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = `http://localhost:${server.address().port}/index.html`;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 900 });
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/fonts\.g|ERR_|favicon|blob:x/.test(m.text() + (m.location().url || ''))) errors.push(m.text()); });
  let dialogAnswer = true; page.on('dialog', d => dialogAnswer ? d.accept() : d.dismiss());
  const store = () => page.evaluate(() => JSON.parse(localStorage.getItem('fairshare.workspace.v1')));
  const nav = p => page.evaluate(p => document.querySelector(`.nav-item[data-page="${p}"]`).click(), p);
  const parse = t => (/−|-/.test(t) ? -1 : 1) * Math.round(parseFloat(t.replace(/[^0-9.]/g, '')) * 100);
  const balances = async () => { await nav('balances'); const o = await page.$$eval('.balance-card', c => Object.fromEntries(c.map(x => [x.querySelector('strong').textContent.trim(), x.querySelector('.balance-card-value').textContent]))); return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, parse(v)])); };
  const shot = n => page.screenshot({ path: path.join(SHOTS, n + '.png') });
  const open = async () => { await page.click('#quickAdd'); await page.waitForSelector('#expenseForm'); };
  const basics = async (title, amount, payer, date) => {
    await page.type('#expenseTitle', title); await page.type('#expenseAmount', String(amount));
    await page.select('#expensePayer', await page.$$eval('#expensePayer option', (o, n) => o.find(x => x.textContent.trim() === n).value, payer));
    if (date) await page.$eval('#expenseDate', (e, v) => { e.value = v; }, date);
  };
  const shared = names => page.$$eval('#expenseForm .check-option', (l, names) => l.forEach(x => { const i = x.querySelector('input'); if (i.checked !== names.includes(x.textContent.trim())) i.click(); }), names);
  const cat = c => page.select('#expenseCategory', c);
  const method = m => page.click(`input[name="splitMethod"][value="${m}"]`);
  const share = async (n, v) => { const sel = await page.$$eval('.share-row', (rows, n) => '#' + rows.find(r => r.querySelector('label').textContent === n).querySelector('input').id, n); await page.$eval(sel, e => { e.value = ''; }); await page.type(sel, String(v)); };
  const save = () => page.click('#expenseSubmit');
  const status = () => page.$eval('#allocationStatus', e => e.textContent.replace(/\u00a0/g, ' '));

  // 1. Fresh browser starts with the sample workspace; delete it to start clean like a real new user
  await page.goto(url);
  ok('Fresh start shows the welcome screen, no pre-filled data', /Create your first group/.test(await page.$eval('#pageContent', e => e.textContent)) && (await store()).groups.length === 0);
  await page.click('[data-action="load-sample"]'); ok('Sample data loads on request', (await store()).groups[0].demo);
  await nav('groups'); await page.click('[data-action="delete-group"]'); await page.click('[data-action="confirm-delete-group"]');
  ok('Deleted the only (sample) group', /Create your first group/.test(await page.$eval('#pageContent', e => e.textContent)));

  // 2. Create the group + people through the UI
  await page.click('[data-action="new-group"]'); await page.type('#groupName', 'Murree Trip'); await page.click('#groupForm button[type=submit]');
  for (const n of PEOPLE) { await page.click('[data-action="add-person"]'); await page.type('#personName', n); await page.click('#personForm button[type=submit]'); }
  eq('Six participants added', (await store()).groups[0].participants.map(p => p.name), PEOPLE);
  await page.click('[data-action="add-person"]'); await page.type('#personName', 'saad'); await page.click('#personForm button[type=submit]');
  ok('Duplicate name (case-insensitive) is rejected', await page.$eval('#formError', e => e.classList.contains('show')));
  await page.click('[data-action="close-modal"]');
  await shot('s1-groups');

  // 3. Expenses
  const model = []; // {title,total,payer,shares}
  const add = (title, total, payer, shares) => model.push({ title, total, payer, shares });
  const D = n => { const d = new Date(Date.now() - n * 864e5); return d.toISOString().slice(0, 10); };

  // E1 equal, all six, Saad pays 12,000 (payer also shares)
  await open(); await basics('Hotel booking', '12,000', 'Saad', D(3)); await cat('Accommodation'); await save();
  add('Hotel booking', 1200000, 'Saad', equalSplit(1200000, PEOPLE));
  // E2 equal, 5 people (Musa pays 3,500.50, odd cents, Awais excluded)
  const e2 = PEOPLE.filter(n => n !== 'Awais');
  await open(); await basics('Fuel & tolls', '3500.50', 'Musa', D(3)); await shared(e2); await cat('Transport'); await save();
  add('Fuel & tolls', 350050, 'Musa', equalSplit(350050, e2));
  // E3 custom: Awais pays 5,000 restaurant, specific shares
  const c3 = { Saad: 1500, Awais: 1000, Musa: 800, Bilal: 700, Yusuf: 1000 };
  await open(); await basics('Restaurant dinner', 5000, 'Awais', D(2)); await shared(Object.keys(c3)); await cat('Food'); await method('custom');
  for (const [n, v] of Object.entries(c3)) await share(n, v);
  if ((await status()) !== 'Allocation is complete. Ready to save.') console.log('E3 status', await status());
  await save();
  add('Restaurant dinner', 500000, 'Awais', Object.fromEntries(Object.entries(c3).map(([n, v]) => [n, v * 100])));
  // E4 payer not sharing: Ibrahim pays 1,800 for tickets shared by Saad, Awais, Musa
  await open(); await basics('Cable car tickets', 1800, 'Ibrahim', D(1)); await shared(['Saad', 'Awais', 'Musa']); await cat('Entertainment'); await save();
  add('Cable car tickets', 180000, 'Ibrahim', equalSplit(180000, ['Saad', 'Awais', 'Musa']));
  // E5 custom with decimals, Yusuf pays 2,345.75 groceries shared by 4
  const c5 = { Yusuf: '645.75', Bilal: 700, Ibrahim: '500', Musa: '500' };
  await open(); await basics('Groceries', '2345.75', 'Yusuf', D(1)); await shared(Object.keys(c5)); await cat('Food'); await method('custom');
  for (const [n, v] of Object.entries(c5)) await share(n, v);
  await save();
  add('Groceries', 234575, 'Yusuf', { Yusuf: 64575, Bilal: 70000, Ibrahim: 50000, Musa: 50000 });
  // E6 today, Bilal pays 900 snacks, all
  await open(); await basics('Snacks', 900, 'Bilal'); await cat('Food'); await save();
  add('Snacks', 90000, 'Bilal', equalSplit(90000, PEOPLE));
  eq('Six expenses stored', (await store()).groups[0].expenses.length, 6);

  const expectBalances = () => { const b = Object.fromEntries(PEOPLE.map(n => [n, 0])); model.forEach(e => { b[e.payer] += e.total; Object.entries(e.shares).forEach(([n, c]) => { b[n] -= c; }); }); return b; };
  let bal = await balances();
  eq('Balances match independent calculation', bal, expectBalances());
  eq('Balances sum to zero', Object.values(bal).reduce((a, b) => a + b, 0), 0);
  eq('Total spent', await (async () => { await nav('expenses'); return parse(await page.$eval('.soft-pill', e => e.textContent)); })(), model.reduce((s, e) => s + e.total, 0));
  await shot('s2-expenses');
  const st = await store(); eq('Stored shares of every custom expense add up', st.groups[0].expenses.filter(e => e.splitMethod === 'custom').map(e => e.shares.reduce((s, x) => s + x.cents, 0) === e.amountCents), [true, true]);

  // 4. Validation on the real form
  await open(); await basics('Bad one', 1000, 'Saad'); await method('custom');
  for (const p of PEOPLE) await share(p, 0); await share('Saad', 400); ok('Under-allocation message', /PKR 600 remaining\. Complete the allocation before saving\./.test(await status()));
  ok('Save disabled while under', await page.$eval('#expenseSubmit', b => b.disabled));
  await share('Awais', 700); ok('Over-allocation message', /over-allocated/.test(await status()));
  await share('Awais', 600); ok('Exact allocation (400+600 with others 0) valid', /complete/.test(await status()));
  await share('Musa', 'abc'); ok('Invalid text flagged with the person name', /Musa/.test(await status()));
  await page.click('[data-action="close-modal"]');

  // 5. Settlements: suggestions clear balances; record one; copy summary
  await nav('settlements');
  const sug = await page.$$eval('[data-action="mark-paid"]', b => b.map(x => ({ f: x.dataset.from, t: x.dataset.to, a: +x.dataset.amount })));
  const ids = Object.fromEntries((await store()).groups[0].participants.map(p => [p.id, p.name]));
  const after = { ...bal }; sug.forEach(s => { after[ids[s.f]] += s.a; after[ids[s.t]] -= s.a; });
  ok('Suggested payments would clear everyone', Object.values(after).every(v => v === 0), JSON.stringify(after));
  ok('Few payments suggested (<= people-1)', sug.length <= PEOPLE.length - 1, String(sug.length));
  await page.click('[data-action="mark-paid"]');
  eq('One payment recorded', (await store()).groups[0].settlements.length, 1);
  await page.click('.toast-action');
  eq('Undo of a payment', (await store()).groups[0].settlements.length, 0);
  await nav('settlements');
  await page.evaluate(() => { window.__c = null; Object.defineProperty(navigator, 'clipboard', { value: { writeText: t => { window.__c = t; return Promise.resolve(); } }, configurable: true }); });
  await page.click('[data-action="copy-summary"]'); await page.waitForFunction(() => window.__c);
  const summary = await page.evaluate(() => window.__c);
  ok('Summary mentions Murree Trip, Saad, Awais and Musa', ['Murree Trip', 'Saad', 'Awais', 'Musa'].every(s => summary.includes(s)));
  console.log('\n--- copied summary ---\n' + summary + '\n----------------------\n');
  await shot('s3-settlements');

  // 6. Edit custom expense (E3): move 500 from Awais to Saad
  await nav('expenses');
  const e3id = (await store()).groups[0].expenses.find(e => e.title === 'Restaurant dinner').id;
  await page.evaluate(id => document.querySelector(`[data-action="edit-expense"][data-id="${id}"]`).click(), e3id);
  await page.waitForSelector('#expenseForm');
  eq('Edit form shows stored custom amounts', await page.$$eval('.share-row:not([hidden]) .share-input', e => e.map(i => i.value)), ['1500.00', '1000.00', '800.00', '700.00', '1000.00']);
  await share('Saad', 2000); await share('Awais', 500); await save();
  model.find(e => e.title === 'Restaurant dinner').shares.Saad = 200000; model.find(e => e.title === 'Restaurant dinner').shares.Awais = 50000;
  bal = await balances(); eq('Balances correct after edit', bal, expectBalances());
  // Edit title only of an equal expense keeps its split
  await nav('expenses');
  const e1id = (await store()).groups[0].expenses.find(e => e.title === 'Hotel booking').id;
  await page.evaluate(id => document.querySelector(`[data-action="edit-expense"][data-id="${id}"]`).click(), e1id);
  await page.waitForSelector('#expenseForm'); await page.$eval('#expenseTitle', e => { e.value = 'Hotel booking (2 nights)'; e.dispatchEvent(new Event('input', { bubbles: true })); }); await save();
  eq('Renaming keeps balances unchanged', await balances(), expectBalances());

  // 7. Filters
  await nav('expenses');
  await page.type('#expenseSearch', 'musa'); eq('Search by payer name finds Musa\'s expense', await page.$$eval('#expenseList .expense-row strong', e => e.map(x => x.textContent)), ['Fuel & tolls']);
  await page.click('[data-action="clear-filters"]');
  await page.select('#categoryFilter', 'Food'); eq('Category filter (Food)', await page.$$eval('#expenseList .expense-row', e => e.length), 3);
  await page.click('[data-action="clear-filters"]');
  await page.$eval('#expenseFrom', (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, D(1));
  eq('Date filter from yesterday', await page.$$eval('#expenseList .expense-row', e => e.length), 3);
  await page.click('[data-action="clear-filters"]');

  // 8. Delete + undo + final delete
  const n = () => page.$$eval('#expenseList .expense-row', e => e.length);
  const delSnacks = async () => { await nav('expenses'); await page.evaluate(() => [...document.querySelectorAll('.expense-row')].find(r => r.textContent.includes('Snacks') || r.textContent.includes('Parking')).querySelector('[data-action="delete-expense"]').click()); await page.click('[data-action="confirm-delete-expense"]'); };
  await delSnacks(); eq('Snacks deleted', await n(), 5);
  await page.click('.toast-action'); eq('Undo brings Snacks back', (await store()).groups[0].expenses.length, 6);
  eq('Balances correct after undo', await balances(), expectBalances());
  await delSnacks(); model.pop(); eq('Balances after real delete', await balances(), expectBalances());
  ok('Undo offered right after a delete', !!(await page.$('.toast-action')));
  await open(); await basics('Parking', 300, 'Saad'); await save(); add('Parking', 30000, 'Saad', equalSplit(30000, PEOPLE));
  ok('Stale undo retired after a newer change', !(await page.$('.toast-action')));
  eq('Balances include the new expense', await balances(), expectBalances());

  // 9. History
  await nav('history'); ok('History lists expenses and settlements', (await page.$$('.history-row')).length >= 5);
  await nav('overview'); await shot('s4-overview');
  ok('Overview shows group name and totals', /Murree Trip/.test(await page.$eval('#pageContent', e => e.textContent)));

  // 10. Persistence + backup round trip
  const snapshot = await store(); await page.reload(); await page.waitForSelector('#pageContent .page-heading');
  eq('Data identical after refresh', await store(), snapshot);
  eq('Balances identical after refresh', await balances(), expectBalances());
  const exported = await page.evaluate(() => new Promise(res => { const o = URL.createObjectURL; URL.createObjectURL = b => { b.text().then(res); URL.createObjectURL = o; return 'blob:x'; }; document.querySelector('[data-action="export-backup"]').click(); }));
  fs.writeFileSync(path.join(root, 'tests', 'sample-data', 'friends-trip-backup.json'), exported);
  await page.evaluate(() => localStorage.clear()); await page.reload();
  ok('After wiping storage the welcome screen appears', (await store()).groups.length === 0);
  await (await page.$('#importFile')).uploadFile(path.join(root, 'tests', 'sample-data', 'friends-trip-backup.json'));
  await page.waitForSelector('[data-action="confirm-import"]'); await page.click('[data-action="confirm-import"]');
  eq('Restore from backup brings everything back', await store(), JSON.parse(exported));

  // 11. Settle all
  await nav('settlements'); await page.click('[data-action="settle-all"]'); await page.click('[data-action="confirm-settle-all"]');
  eq('Record-all zeroes every balance', Object.values(await balances()).every(v => v === 0), true);

  // 12. Archive a person with history / delete one without
  await nav('groups'); await page.click('[data-action="add-person"]'); await page.type('#personName', 'Zaid'); await page.click('#personForm button[type=submit]');
  await page.evaluate(() => [...document.querySelectorAll('.person-card')].find(c => c.textContent.includes('Zaid')).querySelector('[data-action="remove-person"]').click());
  await page.click('[data-action="confirm-remove-person"]');
  ok('Person with no history is deleted', !(await store()).groups[0].participants.some(p => p.name === 'Zaid'));
  await page.evaluate(() => [...document.querySelectorAll('.person-card')].find(c => c.textContent.includes('Ibrahim')).querySelector('[data-action="remove-person"]').click());
  await page.click('[data-action="confirm-archive-person"]');
  ok('Person with history is archived, not deleted', (await store()).groups[0].participants.find(p => p.name === 'Ibrahim')?.archivedAt);
  await open(); eq('Archived person not offered for new expenses', await page.$$eval('#expenseForm .check-option', l => l.length), 5); await page.click('[data-action="close-modal"]'); 
  await shot('s5-groups');

  // 13. Mobile pass over every page + the form
  await page.setViewport({ width: 390, height: 800 }); await new Promise(r => setTimeout(r, 500)); // let CSS transitions settle
  for (const p of ['overview', 'groups', 'expenses', 'balances', 'settlements', 'history']) {
    await nav(p); const o = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    eq(`Mobile: no horizontal overflow on ${p}`, o, false);
    if (o) console.log('  offenders:', await page.evaluate(() => { const W = document.documentElement.clientWidth; return [document.documentElement.scrollWidth, ...[...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > W + 1).slice(0, 5).map(e => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right))]; }));
  }
  await nav('expenses'); await shot('m1-expenses'); await open(); await method('custom'); await shot('m2-form'); await page.keyboard.press('Escape');
  await page.setViewport({ width: 1280, height: 900 });

  eq('No console or page errors', errors, []);
  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close(); server.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
