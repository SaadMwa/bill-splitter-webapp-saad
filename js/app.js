(() => {
  'use strict';

  const STORAGE_KEY = 'fairshare.workspace.v1';
  const CATEGORIES = ['Food', 'Transport', 'Accommodation', 'Shopping', 'Entertainment', 'Other'];
  const CATEGORY_ICONS = { Food: '◉', 'Food & dining': '◉', Groceries: '⌂', Transport: '↗', Accommodation: '⌂', 'Stay & rent': '⌂', Shopping: '◇', Entertainment: '♫', Utilities: 'ϟ', Other: '•' };
  const CATEGORY_COLORS = ['#9b87ff', '#59c8bd', '#f0bc71', '#e779a4', '#8290d5', '#83c779', '#dd8f66', '#73758b'];
  const PAGES = { overview: 'Overview', groups: 'Groups', expenses: 'Expenses', balances: 'Balances', settlements: 'Settlements', history: 'History' };
  let state;
  let currentPage = 'overview';
  let expenseFilter = 'All categories';
  let expenseQuery = ''; let expenseFrom = ''; let expenseTo = '';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const isActiveMember = member => !member.archivedAt;
  const activeMembers = group => group.participants.filter(isActiveMember);
  const id = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  // Local calendar date (not UTC), so an expense entered at 1 a.m. in Pakistan is dated today, not yesterday.
  const localDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = () => localDate(new Date());
  const currentGroup = () => state.groups.find(group => group.id === state.activeGroupId) || state.groups[0] || null;
  const person = (group, personId) => group?.participants.find(member => member.id === personId);
  const money = (cents, currency = currentGroup()?.currency || 'PKR') => {
    try { return new Intl.NumberFormat('en', { style: 'currency', currency, minimumFractionDigits: (cents || 0) % 100 ? 2 : 0, maximumFractionDigits: 2 }).format((cents || 0) / 100); }
    catch { return `${currency} ${((cents || 0) / 100).toFixed(2)}`; }
  };
  const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toUpperCase() || '?';
  const fmtDate = date => date ? new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${date}T00:00:00`)) : '—';
  state = loadState();

  function makeDemo() {
    const members = [
      { id: id(), name: 'Saad' }, { id: id(), name: 'Ali' },
      { id: id(), name: 'Ahmed' }, { id: id(), name: 'Hamza' }
    ];
    const [saad, ali, ahmed, hamza] = members;
    const dateOffset = days => { const d = new Date(); d.setDate(d.getDate() - days); return localDate(d); };
    const group = { id: id(), name: 'Friends Weekend', currency: 'PKR', demo: true, participants: members, expenses: [
      { id: id(), title: 'Dinner at the food street', amountCents: 1840000, category: 'Food', payerId: saad.id, participantIds: members.map(m => m.id), date: dateOffset(2), createdAt: Date.now() - 172800000 },
      { id: id(), title: 'Ride to the old city', amountCents: 68000, category: 'Transport', payerId: ali.id, participantIds: [saad.id, ali.id, ahmed.id], date: dateOffset(2), createdAt: Date.now() - 160000000 },
      { id: id(), title: 'Guest house', amountCents: 920000, category: 'Accommodation', payerId: ahmed.id, participantIds: members.map(m => m.id), date: dateOffset(1), createdAt: Date.now() - 86000000 },
      { id: id(), title: 'Museum tickets', amountCents: 120000, category: 'Entertainment', payerId: hamza.id, participantIds: members.map(m => m.id), date: dateOffset(0), createdAt: Date.now() - 12000000 }
    ], settlements: [] };
    return { version: 1, activeGroupId: group.id, groups: [group] };
  }

  function validState(value) {
    return value && value.version === 1 && Array.isArray(value.groups) && value.groups.every(group =>
      group && typeof group.id === 'string' && typeof group.name === 'string' && ['PKR', 'USD', 'EUR', 'GBP'].includes(group.currency) &&
      Array.isArray(group.participants) && group.participants.every(member => member && typeof member.id === 'string' && typeof member.name === 'string' && (!member.archivedAt || typeof member.archivedAt === 'string')) &&
      Array.isArray(group.expenses) && group.expenses.every(expense => expense && typeof expense.id === 'string' && typeof expense.title === 'string' && Number.isSafeInteger(expense.amountCents) && expense.amountCents > 0 && typeof expense.payerId === 'string' && Array.isArray(expense.participantIds) && expense.participantIds.every(pid => typeof pid === 'string') && typeof expense.date === 'string' && !Number.isNaN(Date.parse(`${expense.date}T00:00:00`))) &&
      Array.isArray(group.settlements) && group.settlements.every(payment => payment && typeof payment.id === 'string' && typeof payment.fromId === 'string' && typeof payment.toId === 'string' && Number.isSafeInteger(payment.amountCents) && payment.amountCents > 0 && typeof payment.date === 'string' && !Number.isNaN(Date.parse(`${payment.date}T00:00:00`))));
  }

  // Backward-compatible clean-up: expenses saved before custom splits have no splitMethod and stay equal splits.
  // A custom split whose stored shares are inconsistent falls back to an equal split instead of wiping the workspace.
  function normalizeExpenses(saved) {
    if (!saved || !Array.isArray(saved.groups)) return;
    saved.groups.forEach(group => (Array.isArray(group?.expenses) ? group.expenses : []).forEach(expense => {
      if (!expense || typeof expense !== 'object' || !('splitMethod' in expense || 'shares' in expense)) return;
      if (expense.splitMethod === 'custom' && hasValidCustomShares(expense)) return;
      if (expense.splitMethod === 'equal' && !('shares' in expense)) return;
      if (expense.splitMethod === 'custom') console.warn(`FairShare: custom split on "${expense.title}" was inconsistent; treating it as an equal split.`);
      delete expense.splitMethod; delete expense.shares;
    }));
  }

  // Never throw away data we could not understand: park it under another key so it can still be recovered.
  function keepUnreadableCopy(raw) {
    if (!raw) return;
    try { localStorage.setItem(`${STORAGE_KEY}.unreadable-${Date.now()}`, raw); localStorage.removeItem(STORAGE_KEY); console.warn('FairShare kept an unreadable copy of your saved data and started fresh.'); } catch { /* storage full or blocked */ }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        normalizeExpenses(saved);
        if (validState(saved)) return saved;
        keepUnreadableCopy(raw);
      }
    } catch (error) { console.warn('FairShare local data could not be read; starting with an empty workspace.', error); keepUnreadableCopy(localStorage.getItem(STORAGE_KEY)); }
    const fresh = { version: 1, activeGroupId: null, groups: [] };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh)); } catch (error) { console.warn('FairShare could not save data in this browser.', error); }
    return fresh;
  }

  function saveState() {
    // Any newer change makes an older Undo unsafe (it would roll back the newer work too), so retire it.
    document.querySelectorAll('.toast:has(.toast-action)').forEach(node => node.remove());
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (error) { toast('Could not save changes in this browser. Check available storage.', 'error'); console.error(error); }
  }

  // Parses a typed amount like "1,500" or "1500.50" into integer cents without floating-point maths.
  // Returns null for anything that is not a non-negative number with at most two decimals.
  function parseMoneyToCents(text) {
    const clean = String(text ?? '').trim().replace(/,/g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
    const [whole, fraction = ''] = clean.split('.');
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    return Number.isSafeInteger(cents) ? cents : null;
  }
  const centsToInput = cents => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

  function groupTotals(group) { return group.expenses.reduce((sum, expense) => sum + expense.amountCents, 0); }

  // Divides integer cents in participant order; the first members receive any remainder cents.
  function splitCents(amountCents, participantIds) {
    if (!participantIds.length) return [];
    const base = Math.floor(amountCents / participantIds.length);
    const remainder = amountCents % participantIds.length;
    return participantIds.map((participantId, index) => ({ participantId, cents: base + (index < remainder ? 1 : 0) }));
  }

  // True when a custom split is internally consistent: unique participants, whole non-negative cents,
  // the same people as participantIds, and a total exactly equal to the expense amount.
  function hasValidCustomShares(expense) {
    if (expense.splitMethod !== 'custom' || !Array.isArray(expense.shares) || !Array.isArray(expense.participantIds)) return false;
    if (!expense.shares.every(share => share && typeof share.participantId === 'string' && Number.isSafeInteger(share.cents) && share.cents >= 0)) return false;
    const ids = expense.shares.map(share => share.participantId);
    if (new Set(ids).size !== ids.length || ids.length !== expense.participantIds.length || !expense.participantIds.every(pid => ids.includes(pid))) return false;
    return expense.shares.reduce((sum, share) => sum + share.cents, 0) === expense.amountCents;
  }

  // Single source of truth for what each participant owes on an expense.
  // Older expenses (no splitMethod) and equal splits are divided evenly; custom splits use the stored amounts.
  function expenseShares(expense) {
    if (hasValidCustomShares(expense)) return expense.shares.map(share => ({ participantId: share.participantId, cents: share.cents }));
    return splitCents(expense.amountCents, expense.participantIds);
  }

  // Balance = paid - shares owed + settlements sent - settlements received.
  function getBalances(group) {
    const balances = Object.fromEntries(group.participants.map(member => [member.id, 0]));
    group.expenses.forEach(expense => {
      if (Object.hasOwn(balances, expense.payerId)) balances[expense.payerId] += expense.amountCents;
      expenseShares(expense).filter(share => Object.hasOwn(balances, share.participantId)).forEach(share => { balances[share.participantId] -= share.cents; });
    });
    group.settlements.forEach(payment => {
      if (Object.hasOwn(balances, payment.fromId)) balances[payment.fromId] += payment.amountCents;
      if (Object.hasOwn(balances, payment.toId)) balances[payment.toId] -= payment.amountCents;
    });
    return balances;
  }

  // Greedily matches the largest creditor and debtor until all balances are cleared.
  function getSuggestions(group) {
    const balances = getBalances(group);
    const debtors = group.participants.filter(member => balances[member.id] < 0).map(member => ({ member, cents: -balances[member.id] })).sort((a, b) => b.cents - a.cents || a.member.name.localeCompare(b.member.name));
    const creditors = group.participants.filter(member => balances[member.id] > 0).map(member => ({ member, cents: balances[member.id] })).sort((a, b) => b.cents - a.cents || a.member.name.localeCompare(b.member.name));
    const suggestions = [];
    let debtorIndex = 0; let creditorIndex = 0;
    while (debtorIndex < debtors.length && creditorIndex < creditors.length) {
      const debtor = debtors[debtorIndex]; const creditor = creditors[creditorIndex];
      const cents = Math.min(debtor.cents, creditor.cents);
      if (cents > 0) suggestions.push({ fromId: debtor.member.id, toId: creditor.member.id, amountCents: cents });
      debtor.cents -= cents; creditor.cents -= cents;
      if (!debtor.cents) debtorIndex++;
      if (!creditor.cents) creditorIndex++;
    }
    return suggestions;
  }

  function categoryBreakdown(group) {
    const amounts = Object.fromEntries(CATEGORIES.map(category => [category, 0]));
    group.expenses.forEach(expense => { const category = normalizeCategory(expense.category); amounts[category] += expense.amountCents; });
    return CATEGORIES.map((category, index) => ({ category, amount: amounts[category], color: CATEGORY_COLORS[index] })).filter(item => item.amount > 0);
  }

  function normalizeCategory(value) {
    if (value === 'Food & dining' || value === 'Groceries') return 'Food';
    if (value === 'Stay & rent') return 'Accommodation';
    return CATEGORIES.includes(value) ? value : 'Other';
  }

  function myMember(group) {
    let member = group.participants.find(item => item.id === group.myMemberId && isActiveMember(item));
    if (!member) {
      member = activeMembers(group)[0] || null;
      const nextId = member?.id || null;
      if (group.myMemberId !== nextId) { group.myMemberId = nextId; saveState(); }
    }
    return member || null;
  }

  function hasFinancialHistory(group, memberId) {
    return group.expenses.some(expense => expense.payerId === memberId || expense.participantIds.includes(memberId)) ||
      group.settlements.some(payment => payment.fromId === memberId || payment.toId === memberId);
  }

  function memberHistoryCount(group, memberId) {
    return group.expenses.filter(expense => expense.payerId === memberId || expense.participantIds.includes(memberId)).length +
      group.settlements.filter(payment => payment.fromId === memberId || payment.toId === memberId).length;
  }

  function toast(message, type = 'success', undo = null) {
    const node = document.createElement('div'); node.className = `toast ${type}`;
    const text = document.createElement('span'); text.textContent = message; node.append(text);
    if (undo) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'toast-action'; button.textContent = 'Undo';
      button.addEventListener('click', () => { node.remove(); undo(); }); node.append(button);
    }
    $('#toastRegion').append(node); setTimeout(() => node.remove(), undo ? 8000 : 3300);
  }

  // Undo support: take a snapshot before a destructive change, offer to restore it from the toast.
  function snapshotUndo() {
    const snapshot = JSON.stringify(state);
    return () => { state = JSON.parse(snapshot); saveState(); render(); toast('Change undone.'); };
  }

  function render() {
    renderGroupPicker();
    $('#resetDemo').hidden = !state.groups.some(item => item.demo);
    $$('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.page === currentPage));
    $('#breadcrumbTitle').textContent = PAGES[currentPage] || 'Overview';
    const group = currentGroup();
    const page = $('#pageContent');
    if (!group) { page.innerHTML = renderNoGroups(); return; }
    const renderers = { overview: renderOverview, groups: renderGroups, expenses: renderExpenses, balances: renderBalances, settlements: renderSettlements, history: renderHistory };
    page.innerHTML = renderers[currentPage](group);
  }

  function renderGroupPicker() {
    const select = $('#groupSelect');
    select.innerHTML = state.groups.map(group => `<option value="${esc(group.id)}" ${group.id === state.activeGroupId ? 'selected' : ''}>${esc(group.name)}</option>`).join('') || '<option value="">No groups</option>';
    select.disabled = state.groups.length === 0;
  }

  function pageHeading(title, description, actions = '') {
    return `<div class="page-heading"><div><p class="eyebrow">${esc(currentGroup()?.name || 'Your workspace')}</p><h1>${title}</h1><p>${description}</p></div><div class="heading-actions">${actions}</div></div>`;
  }

  function renderOverview(group) {
    const total = groupTotals(group); const balances = getBalances(group); const suggestions = getSuggestions(group);
    const outstanding = Object.values(balances).filter(value => value < 0).reduce((sum, value) => sum - value, 0);
    const me = myMember(group); const myBalance = me ? balances[me.id] || 0 : 0;
    const myPaid = me ? group.expenses.filter(expense => expense.payerId === me.id).reduce((sum, expense) => sum + expense.amountCents, 0) : 0;
    const breakdown = categoryBreakdown(group); const sumBreakdown = breakdown.reduce((sum, item) => sum + item.amount, 0);
    const chartDates = dateBreakdown(group);
    const recentMarkup = recentTransactions(group);
    const membersMarkup = group.participants.length ? group.participants.map(member => {
      const value = balances[member.id] || 0; const cls = value > 0 ? 'positive-text' : value < 0 ? 'negative-text' : 'neutral-text';
      const label = value > 0 ? 'gets back' : value < 0 ? 'owes' : 'settled';
      return `<div class="member-row"><div class="avatar ${member.archivedAt ? 'avatar-archived' : ''}">${esc(initials(member.name))}</div><div class="row-main"><strong>${esc(member.name)}${member.archivedAt ? ' <span class="archived-tag">Archived</span>' : ''}</strong><small>${label}</small></div><div class="balance-value ${cls}">${value < 0 ? '−' : value > 0 ? '+' : ''}${money(Math.abs(value), group.currency)}</div></div>`;
    }).join('') : emptyState('◉', 'No participants yet', 'Add members from the Groups page.');
    const memberPicker = activeMembers(group).length ? `<label class="self-picker">I am <select id="myMemberSelect" aria-label="Choose which participant is me">${activeMembers(group).map(member => `<option value="${esc(member.id)}" ${member.id === me?.id ? 'selected' : ''}>${esc(member.name)}</option>`).join('')}</select></label>` : '';
    return `${pageHeading('Good to see you', 'Here’s how your group expenses are looking.', `${memberPicker}${group.demo ? '<span class="demo-pill">✦ Demo data</span>' : ''}<button class="button button-primary" data-action="new-expense">＋ Add expense</button>`)}
      <div class="overview-grid">
        ${statCard('Total Group Expenses', money(total, group.currency), `${group.expenses.length} recorded ${group.expenses.length === 1 ? 'expense' : 'expenses'}`, '↗', '')}
        ${statCard('Total Participants', String(activeMembers(group).length), 'Active in this group', '◉', '')}
        ${statCard('Amount I Have Paid', money(myPaid, group.currency), me ? `Paid by ${esc(me.name)}` : 'Add a participant to begin', '↗', '')}
        ${statCard('My Net Balance', `${myBalance > 0 ? '+' : myBalance < 0 ? '−' : ''}${money(Math.abs(myBalance), group.currency)}`, !me ? 'Choose your participant' : myBalance > 0 ? 'You should receive' : myBalance < 0 ? 'You owe the group' : 'You are settled up', '↕', myBalance > 0 ? 'positive' : myBalance < 0 ? 'negative' : '')}
      </div>
      <div class="dashboard-columns">
        <section class="surface chart-surface"><div class="surface-heading"><div><h2>Expense Breakdown</h2><p>Spending by category</p></div><span class="soft-pill">${breakdown.length} categories</span></div>
          ${breakdown.length ? renderDonutChart(breakdown, sumBreakdown, group.currency) : emptyState('◌', 'Your chart is waiting', 'Add expenses to see the category breakdown.')}
        </section>
        <section class="surface"><div class="surface-heading"><div><h2>Group balances</h2><p>Everyone’s net position</p></div><button class="text-link" data-page="balances">View all →</button></div><div class="list-stack">${membersMarkup}</div></section>
      </div>
      <div class="dashboard-columns">
        <section class="surface"><div class="surface-heading"><div><h2>Spending Overview</h2><p>Expense totals across recent dates</p></div><span class="soft-pill">${chartDates.length} dates</span></div>${chartDates.length ? renderBarChart(chartDates, group.currency) : emptyState('▥', 'No spending to chart yet', 'Add expenses across dates to see group spending here.')}</section>
        <section class="surface"><div class="surface-heading"><div><h2>Recent Transactions</h2><p>The latest group activity</p></div><button class="text-link" data-page="history">All activity →</button></div><div class="list-stack">${recentMarkup}</div></section>
      </div>`;
  }

  function renderDonutChart(items, total, currency) {
    const radius = 66; const circumference = 2 * Math.PI * radius;
    let offset = 0;
    const arcs = items.map(item => {
      const length = item.amount / total * circumference;
      const circle = `<circle class="donut-segment" cx="90" cy="90" r="${radius}" fill="none" stroke="${item.color}" stroke-width="25" stroke-dasharray="${length} ${circumference - length}" stroke-dashoffset="${-offset}"/>`;
      offset += length; return circle;
    }).join('');
    return `<div class="chart-layout"><div class="donut-wrap"><svg class="donut-chart" viewBox="0 0 180 180" role="img" aria-label="Expense breakdown donut chart">${arcs}<circle cx="90" cy="90" r="49" fill="#191a27"/><text x="90" y="86" text-anchor="middle" class="donut-total">${esc(money(total, currency))}</text><text x="90" y="103" text-anchor="middle" class="donut-caption">total spent</text></svg></div><div class="legend">${items.map(item => { const pct = item.amount / total * 100; return `<div class="legend-row"><span class="legend-dot" style="background:${item.color}"></span><span class="legend-category">${esc(item.category)}</span><strong>${pct.toFixed(1)}%</strong><small>${esc(money(item.amount, currency))}</small></div>`; }).join('')}</div></div>`;
  }

  function dateBreakdown(group) {
    const totals = new Map();
    group.expenses.forEach(expense => totals.set(expense.date, (totals.get(expense.date) || 0) + expense.amountCents));
    return [...totals.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-7).map(([date, amount]) => ({ date, amount, label: new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' }).format(new Date(`${date}T00:00:00`)) }));
  }

  function renderBarChart(items, currency) {
    const width = 640; const height = 230; const left = 48; const right = 12; const top = 16; const bottom = 42;
    const plotHeight = height - top - bottom; const plotWidth = width - left - right;
    const max = Math.max(...items.map(item => item.amount), 1); const slot = plotWidth / items.length; const barWidth = Math.min(48, slot * 0.58);
    const grid = [0, .25, .5, .75, 1].map(fraction => { const y = top + plotHeight * fraction; return `<line x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" class="chart-gridline"/><text x="${left - 8}" y="${y + 3}" text-anchor="end" class="chart-axis-label">${esc(shortMoney(max * (1 - fraction), currency))}</text>`; }).join('');
    const bars = items.map((item, index) => { const barHeight = Math.max(3, item.amount / max * plotHeight); const x = left + slot * index + (slot - barWidth) / 2; const y = top + plotHeight - barHeight; return `<g class="bar-group"><title>${esc(item.label)}: ${esc(money(item.amount, currency))}</title><rect x="${x}" y="${y}" width="${barWidth}" height="${barHeight}" rx="6" class="spending-bar"/><text x="${x + barWidth / 2}" y="${height - 19}" text-anchor="middle" class="chart-axis-label">${esc(item.label)}</text></g>`; }).join('');
    return `<div class="bar-chart-wrap"><svg class="bar-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Spending by date bar chart">${grid}${bars}</svg></div>`;
  }

  function shortMoney(amount, currency) {
    const value = amount / 100;
    const compact = Math.abs(value) >= 1000000 ? `${(value / 1000000).toFixed(1)}m` : Math.abs(value) >= 1000 ? `${(value / 1000).toFixed(1)}k` : Math.round(value).toString();
    return currency === 'PKR' ? `Rs ${compact}` : `${currency} ${compact}`;
  }

  function recentTransactions(group) {
    const records = [
      ...group.expenses.map(expense => ({ type: 'expense', date: expense.date, createdAt: expense.createdAt || 0, expense })),
      ...group.settlements.map(payment => ({ type: 'settlement', date: payment.date, createdAt: payment.createdAt || 0, payment }))
    ].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt).slice(0, 5);
    if (!records.length) return emptyState('▤', 'No transactions yet', 'Add an expense to see activity here.');
    return records.map(record => record.type === 'expense' ? expenseRow(record.expense, group, false) : `<div class="expense-row"><div class="category-icon settlement-icon">✓</div><div class="row-main"><strong>${esc(person(group, record.payment.fromId)?.name || 'Member')} paid ${esc(person(group, record.payment.toId)?.name || 'Member')}</strong><small>Settlement · ${fmtDate(record.date)}</small></div><div class="row-amount">${money(record.payment.amountCents, group.currency)}</div></div>`).join('');
  }

  function statCard(title, value, foot, icon, kind) { return `<div class="stat-card"><div class="stat-top">${title}<span class="stat-icon">${icon}</span></div><div class="stat-value ${kind === 'positive' ? 'positive-text' : kind === 'negative' ? 'negative-text' : ''}">${value}</div><div class="stat-foot ${kind === 'positive' ? 'positive' : ''}">${foot}</div></div>`; }
  function emptyState(icon, title, body) { return `<div class="empty-state"><div class="empty-symbol">${icon}</div><strong>${esc(title)}</strong>${esc(body)}</div>`; }

  function expenseRow(expense, group, actions = true) {
    const payer = person(group, expense.payerId)?.name || 'Removed member';
    return `<div class="expense-row"><div class="category-icon">${CATEGORY_ICONS[expense.category] || '•'}</div><div class="row-main"><strong>${esc(expense.title)}</strong><small>Paid by ${esc(payer)} · ${fmtDate(expense.date)}</small></div><div class="row-amount">${money(expense.amountCents, group.currency)}<small>${expense.participantIds.length} sharing${hasValidCustomShares(expense) ? ' · custom split' : ''}</small></div>${actions ? `<div class="table-actions"><button class="button button-secondary button-sm" data-action="copy-expense" data-id="${esc(expense.id)}" aria-label="Copy ${esc(expense.title)} as a new expense" title="Use as a starting point for a new expense">Copy</button><button class="button button-secondary button-sm" data-action="edit-expense" data-id="${esc(expense.id)}" aria-label="Edit ${esc(expense.title)}">Edit</button><button class="icon-danger" data-action="delete-expense" data-id="${esc(expense.id)}" aria-label="Delete ${esc(expense.title)}">×</button></div>` : ''}</div>`;
  }

  function renderGroups(group) {
    const cards = state.groups.map(item => { const members = activeMembers(item); return `<article class="group-card"><div class="group-card-top"><div class="group-symbol">◉</div><div><h3>${esc(item.name)} ${item.demo ? '<span class="demo-pill">Demo</span>' : ''}</h3><small>${esc(item.currency)} · ${members.length} active ${members.length === 1 ? 'member' : 'members'}</small></div></div><p>${item.expenses.length} expenses · ${item.settlements.length} settlements</p><div class="group-card-footer"><strong>${money(groupTotals(item), item.currency)} total</strong><div class="heading-actions"><button class="button button-secondary button-sm" data-action="switch-group" data-id="${esc(item.id)}">${item.id === group.id ? 'Current group' : 'Open group'}</button><button class="button button-danger button-sm" data-action="delete-group" data-id="${esc(item.id)}" aria-label="Delete ${esc(item.name)}">Delete</button></div></div><div class="participant-strip">${members.slice(0, 5).map(member => `<div class="avatar" title="${esc(member.name)}">${esc(initials(member.name))}</div>`).join('')}</div></article>`; }).join('');
    const people = group.participants.length ? group.participants.map(member => {
      const archived = !isActiveMember(member); const hasHistory = hasFinancialHistory(group, member.id);
      const action = archived ? `<button class="button button-secondary button-sm" data-action="restore-person" data-id="${esc(member.id)}">Restore</button>${hasHistory ? '' : `<button class="button button-danger button-sm" data-action="remove-person" data-id="${esc(member.id)}">Delete</button>`}` :
        `<button class="button ${hasHistory ? 'button-secondary' : 'button-danger'} button-sm" data-action="remove-person" data-id="${esc(member.id)}">${hasHistory ? 'Archive' : 'Delete'}</button>`;
      return `<div class="person-card ${archived ? 'person-card-archived' : ''}"><div class="avatar ${archived ? 'avatar-archived' : ''}">${esc(initials(member.name))}</div><div class="person-card-info"><strong>${esc(member.name)}${archived ? ' <span class="archived-tag">Archived</span>' : ''}</strong><small>${memberHistoryCount(group, member.id)} transaction records</small></div><div class="person-actions">${action}</div></div>`;
    }).join('') : emptyState('◉', 'No participants yet', 'Add someone to start sharing expenses.');
    const archivedCount = group.participants.filter(member => !isActiveMember(member)).length;
    return `${pageHeading('Your groups', 'Keep trips, households, and plans organized.', '<button class="button button-secondary" data-action="add-person">＋ Add participant</button><button class="button button-primary" data-action="new-group">＋ New group</button>')}
      <div class="group-grid">${cards}</div><section class="surface section-block"><div class="section-title"><div><h2>People in ${esc(group.name)}</h2><p>Delete people without financial history or archive people with records.</p></div><span class="soft-pill">${activeMembers(group).length} active${archivedCount ? ` · ${archivedCount} archived` : ''}</span></div><div class="people-grid">${people}</div></section>`;
  }

  function filteredExpenses(group) {
    const query = expenseQuery.trim().toLocaleLowerCase();
    return [...group.expenses].filter(expense => {
      if (expenseFilter !== 'All categories' && normalizeCategory(expense.category) !== expenseFilter) return false;
      if (expenseFrom && expense.date < expenseFrom) return false;
      if (expenseTo && expense.date > expenseTo) return false;
      if (query) {
        const payer = person(group, expense.payerId)?.name || '';
        if (!`${expense.title} ${payer}`.toLocaleLowerCase().includes(query)) return false;
      }
      return true;
    }).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
  }

  function expenseListMarkup(group) {
    const filtered = filteredExpenses(group);
    const filtering = expenseQuery || expenseFrom || expenseTo || expenseFilter !== 'All categories';
    const list = filtered.length ? `<div class="list-stack">${filtered.map(expense => expenseRow(expense, group, true)).join('')}</div>` : emptyState('▤', 'No matching expenses', group.expenses.length ? 'Try a different search, date range or category.' : 'Add an expense to start tracking shared costs.');
    return { list, count: `Showing ${filtered.length} of ${group.expenses.length} ${group.expenses.length === 1 ? 'expense' : 'expenses'}${filtering ? ' · filters on' : ''}` };
  }

  function renderExpenses(group) {
    const view = expenseListMarkup(group);
    return `${pageHeading('Expenses', 'Every shared cost, all in one place.', '<button class="button button-primary" data-action="new-expense">＋ Add expense</button>')}
      <section class="surface"><div class="surface-heading"><div><h2>All expenses</h2><p>${group.expenses.length} records in ${esc(group.name)}</p></div><span class="soft-pill">${money(groupTotals(group), group.currency)} total</span></div>
      <div class="table-tools"><input type="search" class="field-control" id="expenseSearch" placeholder="Search name or payer" aria-label="Search expenses" value="${esc(expenseQuery)}"><select class="field-control" id="categoryFilter" aria-label="Filter by category"><option>All categories</option>${CATEGORIES.map(category => `<option ${expenseFilter === category ? 'selected' : ''}>${esc(category)}</option>`).join('')}</select><label class="date-filter">From <input type="date" class="field-control" id="expenseFrom" value="${esc(expenseFrom)}"></label><label class="date-filter">To <input type="date" class="field-control" id="expenseTo" value="${esc(expenseTo)}"></label><button class="text-link" data-action="clear-filters">Clear</button></div>
      <p class="muted filter-count" id="expenseCount">${esc(view.count)}</p><div id="expenseList">${view.list}</div></section>`;
  }

  function renderBalances(group) {
    const balances = getBalances(group); const settledCount = Object.values(balances).filter(value => value === 0).length;
    const cards = group.participants.map(member => { const cents = balances[member.id] || 0; const cls = cents > 0 ? 'positive-text' : cents < 0 ? 'negative-text' : 'neutral-text'; const text = cents > 0 ? 'should receive' : cents < 0 ? 'owes the group' : 'is all settled'; return `<div class="balance-card"><div class="avatar ${member.archivedAt ? 'avatar-archived' : ''}">${esc(initials(member.name))}</div><div class="balance-card-main"><strong>${esc(member.name)}${member.archivedAt ? ' <span class="archived-tag">Archived</span>' : ''}</strong><small>${text}</small></div><div class="balance-card-value ${cls}">${cents < 0 ? '−' : cents > 0 ? '+' : ''}${money(Math.abs(cents), group.currency)}</div></div>`; }).join('');
    return `${pageHeading('Balances', 'A clear picture of who owes and who is owed.', `<span class="soft-pill">${settledCount} settled</span><button class="button button-secondary" data-page="settlements">See payment plan →</button>`)}<div class="balance-grid">${cards || emptyState('↕', 'No balances yet', 'Add participants and expenses to calculate balances.')}</div><section class="surface section-block"><div class="section-title"><div><h2>How balances work</h2><p>Every expense is split only across the people it is shared with, equally or by custom amounts.</p></div></div><p class="muted" style="font-size:11px;line-height:1.7;margin:0">Net balance = amount paid − expense shares owed + settlements sent − settlements received. Positive balances receive money; negative balances owe money. All splits use whole cents, so shares always add back to the original amount; custom amounts must match the total exactly before they can be saved.</p></section>`;
  }

  function renderSettlements(group) {
    const suggestions = getSuggestions(group);
    const suggestedMarkup = suggestions.length ? suggestions.map(item => `<div class="settlement-card"><div class="settlement-route"><div class="avatar">${esc(initials(person(group, item.fromId)?.name))}</div><div><strong>${esc(person(group, item.fromId)?.name || 'Member')}</strong><small>pays</small></div><span class="route-arrow">→</span><div class="avatar">${esc(initials(person(group, item.toId)?.name))}</div><div><strong>${esc(person(group, item.toId)?.name || 'Member')}</strong><small>receives</small></div></div><div class="settlement-amount">${money(item.amountCents, group.currency)}</div><button class="button button-primary button-sm" data-action="mark-paid" data-from="${esc(item.fromId)}" data-to="${esc(item.toId)}" data-amount="${item.amountCents}">Mark as paid</button></div>`).join('') : emptyState('✓', 'Nothing to settle', 'Everyone is even. New expenses will appear here when someone owes.');
    const history = [...group.settlements].sort((a, b) => b.date.localeCompare(a.date));
    const settledMarkup = history.length ? history.map(payment => `<div class="settlement-card"><div class="settlement-route"><div class="avatar">${esc(initials(person(group, payment.fromId)?.name))}</div><div><strong>${esc(person(group, payment.fromId)?.name || 'Member')}</strong><small>paid</small></div><span class="route-arrow">→</span><div class="avatar">${esc(initials(person(group, payment.toId)?.name))}</div><div><strong>${esc(person(group, payment.toId)?.name || 'Member')}</strong><small>${fmtDate(payment.date)}</small></div></div><div class="settlement-amount">${money(payment.amountCents, group.currency)}</div><span class="settled-badge">✓ Paid</span></div>`).join('') : emptyState('◷', 'No payments recorded', 'When a suggested payment is marked as paid, it will be saved here.');
    return `${pageHeading('Settlements', 'Simple payments to bring everyone back to zero.', `<span class="soft-pill">${suggestions.length} suggested</span><button class="button button-secondary" data-action="copy-summary">Copy summary</button>${suggestions.length ? '<button class="button button-primary" data-action="settle-all">Record all as paid</button>' : ''}`)}<section class="surface"><div class="surface-heading"><div><h2>Suggested payments</h2><p>Matched automatically to clear the fewest balances.</p></div></div><div class="settlement-list">${suggestedMarkup}</div></section><section class="surface section-block"><div class="surface-heading"><div><h2>Completed payments</h2><p>Recorded settlements for this group.</p></div></div><div class="settlement-list">${settledMarkup}</div></section>`;
  }

  function renderHistory(group) {
    const records = [
      ...group.expenses.map(expense => ({ type: 'expense', date: expense.date, createdAt: expense.createdAt, expense })),
      ...group.settlements.map(payment => ({ type: 'settlement', date: payment.date, createdAt: payment.createdAt || 0, payment }))
    ].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    const content = records.length ? records.map(record => record.type === 'expense' ? `<div class="history-row"><div class="history-type">${CATEGORY_ICONS[record.expense.category] || '▤'}</div><div class="row-main"><strong>${esc(record.expense.title)}</strong><small>Expense · paid by ${esc(person(group, record.expense.payerId)?.name || 'Removed member')} · ${record.expense.participantIds.length} sharing${hasValidCustomShares(record.expense) ? ' · custom split' : ''}</small></div><div class="row-amount">${money(record.expense.amountCents, group.currency)}<small>${fmtDate(record.date)}</small></div></div>` : `<div class="history-row"><div class="history-type settlement">✓</div><div class="row-main"><strong>${esc(person(group, record.payment.fromId)?.name || 'Member')} paid ${esc(person(group, record.payment.toId)?.name || 'Member')}</strong><small>Settlement · completed</small></div><div class="row-amount">${money(record.payment.amountCents, group.currency)}<small>${fmtDate(record.date)}</small></div></div>`).join('') : emptyState('◷', 'Your history starts here', 'Expenses and completed settlements will show up here.');
    return `${pageHeading('History', 'A complete timeline of this group’s activity.', `<span class="soft-pill">${records.length} records</span>`)}<section class="surface"><div class="surface-heading"><div><h2>All activity</h2><p>${esc(group.name)} · newest first</p></div></div><div class="list-stack">${content}</div></section>`;
  }

  function renderNoGroups() {
    const step = (n, title, body) => `<li><span class="step-number">${n}</span><div><strong>${title}</strong><small>${body}</small></div></li>`;
    return `<section class="welcome"><p class="eyebrow">Welcome to FairShare</p><h1>Split shared costs without the maths</h1><p class="welcome-lead">Record who paid and who shared, and FairShare keeps everyone’s balance and tells you exactly who should pay whom. Everything stays on this device.</p>
      <ol class="welcome-steps">${step(1, 'Create a group', 'Name it and type everyone’s names — one box, one click.')}${step(2, 'Add expenses', 'Equal split by default, or exact amounts for each person.')}${step(3, 'Settle up', 'See the fewest payments needed, then copy the summary to your group chat.')}</ol>
      <div class="welcome-actions"><button class="button button-primary" data-action="new-group">＋ Create your first group</button><button class="button button-secondary" data-action="load-sample">Look around with sample data</button></div>
      <p class="welcome-note">Already have a backup file? Use “Restore backup” in the sidebar.</p></section>`;
  }

  function openModal(title, description, body, submitLabel = 'Save') {
    const layer = $('#modalLayer');
    layer.innerHTML = `<section class="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle"><div class="modal-header"><div><h2 id="modalTitle">${esc(title)}</h2><p>${esc(description)}</p></div><button class="modal-close" data-action="close-modal" aria-label="Close dialog">×</button></div>${body.replace('%%SUBMIT%%', submitLabel)}</section>`;
    layer.classList.add('open'); layer.setAttribute('aria-hidden', 'false');
    const firstInput = $('input:not([type=hidden]), select', layer); if (firstInput) setTimeout(() => firstInput.focus(), 0);
  }

  // Closing an expense form with typed-in data asks first, so a stray Escape or backdrop click cannot lose it.
  function requestCloseModal() {
    const form = $('#expenseForm');
    if (form && form.dataset.dirty && !window.confirm('Discard this expense? What you entered will be lost.')) return false;
    closeModal(); return true;
  }

  function closeModal() { const layer = $('#modalLayer'); layer.classList.remove('open'); layer.setAttribute('aria-hidden', 'true'); layer.innerHTML = ''; }

  function openGroupForm() {
    openModal('Create a group', 'Give your shared plans a name and currency.', `<form class="modal-form" id="groupForm"><div class="form-field"><label for="groupName">Group name</label><input id="groupName" name="name" maxlength="50" placeholder="e.g. Apartment 4B" required></div><div class="form-field"><label for="groupMembers">Who is in it? <span class="optional">(optional — separate names with commas)</span></label><input id="groupMembers" name="members" maxlength="600" autocomplete="off" placeholder="e.g. Saad, Awais, Musa — start with your own name"></div><div class="form-field"><label for="groupCurrency">Currency</label><select id="groupCurrency" name="currency"><option value="PKR">PKR — Pakistani Rupee</option><option value="USD">USD — US Dollar</option><option value="EUR">EUR — Euro</option><option value="GBP">GBP — British Pound</option></select></div><p class="form-error" id="formError"></p><div class="modal-footer"><button type="button" class="button button-secondary" data-action="close-modal">Cancel</button><button class="button button-primary" type="submit">%%SUBMIT%%</button></div></form>`, 'Create group');
  }

  function openPersonForm() {
    const group = currentGroup();
    openModal('Add a participant', `Add someone to ${group.name}.`, `<form class="modal-form" id="personForm"><div class="form-field"><label for="personName">Participant name(s)</label><input id="personName" name="name" maxlength="400" placeholder="One name, or several: Saad, Awais, Musa" autocomplete="off" required></div><p class="form-error" id="formError"></p><div class="modal-footer"><button type="button" class="button button-secondary" data-action="close-modal">Cancel</button><button class="button button-primary" type="submit">%%SUBMIT%%</button></div></form>`, 'Add participant');
  }

  function openExpenseForm(expenseId = null, templateId = null) {
    const group = currentGroup();
    if (!group) { toast('Create a group before adding an expense.', 'error'); return; }
    const expense = group.expenses.find(item => item.id === expenseId);
    const active = activeMembers(group);
    if (!expense && !active.length) { toast('Add or restore an active participant before recording a new expense.', 'error'); return; }
    // A "copy" starts a new expense from an earlier one: same details, today's date, archived people dropped.
    const template = !expense && templateId ? group.expenses.find(item => item.id === templateId) : null;
    const source = expense || template;
    const selected = expense ? expense.participantIds : template ? template.participantIds.filter(pid => isActiveMember(person(group, pid) || { archivedAt: 'x' })) : active.map(member => member.id);
    const isCustom = source ? hasValidCustomShares(source) && selected.length === source.participantIds.length : false;
    const savedShares = isCustom ? Object.fromEntries(source.shares.map(share => [share.participantId, share.cents])) : {};
    // Smart default for "Paid by": the previous payer in this group, else the person using the app.
    const defaultPayer = source?.payerId || (isActiveMember(person(group, group.lastPayerId) || { archivedAt: 'x' }) ? group.lastPayerId : myMember(group)?.id) || '';
    const titles = [...new Set([...group.expenses].sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0)).map(item => item.title))].slice(0, 40);
    const visibleMembers = group.participants.filter(member => isActiveMember(member) || selected.includes(member.id));
    const choices = visibleMembers.map(member => `<label class="check-option"><input type="checkbox" name="participants" value="${esc(member.id)}" ${member.archivedAt ? 'data-archived="1"' : ''} ${selected.includes(member.id) ? 'checked' : ''}>${esc(member.name)}${member.archivedAt ? ' (archived)' : ''}</label>`).join('');
    const shareRows = visibleMembers.map(member => {
      const has = Object.hasOwn(savedShares, member.id);
      return `<div class="share-row" data-pid="${esc(member.id)}"><label for="share-${esc(member.id)}">${esc(member.name)}</label><span class="share-calc"></span><input class="share-input" id="share-${esc(member.id)}" data-pid="${esc(member.id)}" inputmode="decimal" autocomplete="off" placeholder="0.00" aria-label="${esc(member.name)}’s share (${esc(group.currency)})" value="${has ? centsToInput(savedShares[member.id]) : ''}" ${has ? 'data-touched="1"' : ''}></div>`;
    }).join('');
    const payerOptions = group.participants.filter(member => isActiveMember(member) || expense?.payerId === member.id);
    const body = `<form class="modal-form" id="expenseForm" data-id="${esc(expenseId || '')}" data-method="${isCustom ? 'custom' : 'equal'}" novalidate>
      <div class="form-field"><label for="expenseTitle">Expense name</label><input id="expenseTitle" name="title" maxlength="80" placeholder="e.g. Dinner at the market" value="${esc(source?.title || '')}" list="titleSuggestions" autocomplete="off" required><datalist id="titleSuggestions">${titles.map(title => `<option value="${esc(title)}">`).join('')}</datalist></div>
      <div class="form-grid"><div class="form-field"><label for="expenseAmount">Total amount (${esc(group.currency)})</label><input id="expenseAmount" name="amount" type="text" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${source ? centsToInput(source.amountCents) : ''}" required></div>
      <div class="form-field"><label for="expensePayer">Paid by</label><select id="expensePayer" name="payer" required><option value="">Choose a participant</option>${payerOptions.map(member => `<option value="${esc(member.id)}" ${defaultPayer === member.id ? 'selected' : ''}>${esc(member.name)}${member.archivedAt ? ' (archived)' : ''}</option>`).join('')}</select></div></div>
      <div class="form-grid"><div class="form-field"><label for="expenseDate">Date</label><input id="expenseDate" name="date" type="date" value="${esc(expense?.date || today())}" required></div>
      <div class="form-field"><label for="expenseCategory">Category</label><select id="expenseCategory" name="category">${CATEGORIES.map(category => `<option ${category === normalizeCategory(source?.category || CATEGORIES[0]) ? 'selected' : ''}>${esc(category)}</option>`).join('')}</select></div></div>
      <div class="form-field"><div class="field-head"><span class="field-label" id="sharedLabel">Shared with</span><span class="field-links"><button type="button" class="text-link" data-action="select-all-people">Select all</button><button type="button" class="text-link" data-action="clear-people">Clear</button></span></div><div class="check-list" role="group" aria-labelledby="sharedLabel">${choices}</div></div>
      <fieldset class="form-field split-method"><legend class="field-label">Split method</legend><div class="segmented"><label class="segment"><input type="radio" name="splitMethod" value="equal" ${isCustom ? '' : 'checked'}><span>Equal split</span></label><label class="segment"><input type="radio" name="splitMethod" value="custom" ${isCustom ? 'checked' : ''}><span>Custom amount</span></label></div></fieldset>
      <div class="allocation"><div class="custom-tools"><button type="button" class="text-link" data-action="clear-amounts">Clear amounts</button><button type="button" class="text-link" data-action="fill-remainder">Split the rest equally</button></div><dl class="allocation-summary"><div><dt>Total expense</dt><dd id="sumTotal">—</dd></div><div><dt>Amount allocated</dt><dd id="sumAllocated">—</dd></div><div><dt id="sumRemainingLabel">Remaining amount</dt><dd id="sumRemaining">—</dd></div></dl>
        <p class="allocation-status" id="allocationStatus" role="status" aria-live="polite"></p><div class="share-rows">${shareRows}</div></div>
      <p class="form-error" id="formError" role="alert"></p><div class="modal-footer"><button type="button" class="button button-secondary" data-action="close-modal">Cancel</button><button class="button button-primary" type="submit" id="expenseSubmit">%%SUBMIT%%</button></div></form>`;
    openModal(expense ? 'Edit expense' : template ? 'Copy expense' : 'Add an expense', template ? `Starts from “${template.title}” with today’s date. Change anything you need.` : `Record a cost in ${group.name}.`, body, expense ? 'Save changes' : 'Add expense');
    updateAllocation($('#expenseForm'));
  }

  // Reads the expense form and works out the split. Used both for the live summary and for saving,
  // so what the user sees is exactly what gets validated and stored.
  function evaluateSplit(form) {
    const method = form.querySelector('input[name="splitMethod"]:checked')?.value === 'custom' ? 'custom' : 'equal';
    const amountText = form.elements.amount.value.trim();
    const amountCents = amountText ? parseMoneyToCents(amountText) : null;
    const totalCents = amountCents && amountCents > 0 ? amountCents : null;
    const ids = [...form.querySelectorAll('input[name="participants"]:checked')].map(input => input.value);
    const result = { method, totalCents, amountInvalid: amountText !== '' && totalCents === null, ids, shares: [], allocated: 0, invalidIds: [], valid: false, state: 'warn', message: '' };
    if (!ids.length) { result.message = 'Select at least one person to share this expense.'; return result; }
    if (new Set(ids).size !== ids.length) { result.state = 'error'; result.message = 'A participant appears more than once. Reselect the people sharing this expense.'; return result; }
    if (method === 'equal') {
      if (totalCents === null) { result.message = result.amountInvalid ? 'Enter a valid total amount, for example 5000 or 5000.50.' : 'Enter the total amount to see each share.'; return result; }
      result.shares = splitCents(totalCents, ids); result.allocated = totalCents; result.valid = true; result.state = 'ok';
      result.message = 'Shared equally. The shares add up to the total.';
      return result;
    }
    ids.forEach(pid => {
      const text = form.querySelector(`.share-input[data-pid="${CSS.escape(pid)}"]`).value.trim();
      const cents = text === '' ? 0 : parseMoneyToCents(text);
      if (cents === null) result.invalidIds.push(pid); else { result.shares.push({ participantId: pid, cents }); result.allocated += cents; }
    });
    const money2 = cents => money(cents, currentGroup().currency);
    if (result.invalidIds.length) {
      const names = result.invalidIds.map(pid => person(currentGroup(), pid)?.name || 'a member').join(', ');
      result.state = 'error'; result.message = `Enter a valid amount (0 or more, up to 2 decimals) for ${names}.`; return result;
    }
    if (totalCents === null) { result.message = result.amountInvalid ? 'Enter a valid total amount, for example 5000 or 5000.50.' : 'Enter the total amount, then allocate it.'; return result; }
    const diff = totalCents - result.allocated;
    if (diff > 0) { result.message = `${money2(diff)} remaining. Complete the allocation before saving.`; }
    else if (diff < 0) { result.state = 'error'; result.message = `${money2(-diff)} over-allocated. Reduce the amounts before saving.`; }
    else { result.valid = true; result.state = 'ok'; result.message = 'Allocation is complete. Ready to save.'; }
    return result;
  }

  function updateAllocation(form) {
    if (!form) return null;
    const group = currentGroup(); const split = evaluateSplit(form); const fmt = cents => money(cents, group.currency);
    form.dataset.method = split.method;
    const equalShares = Object.fromEntries(split.method === 'equal' ? split.shares.map(share => [share.participantId, share.cents]) : []);
    form.querySelectorAll('.share-row').forEach(row => {
      const pid = row.dataset.pid; const on = split.ids.includes(pid);
      row.hidden = !on;
      row.querySelector('.share-calc').textContent = Object.hasOwn(equalShares, pid) ? fmt(equalShares[pid]) : '—';
    });
    $('#sumTotal', form).textContent = split.totalCents === null ? '—' : fmt(split.totalCents);
    $('#sumAllocated', form).textContent = fmt(split.allocated);
    const diff = split.totalCents === null ? null : split.totalCents - split.allocated;
    $('#sumRemainingLabel', form).textContent = diff !== null && diff < 0 ? 'Over-allocated' : 'Remaining amount';
    const remaining = $('#sumRemaining', form);
    remaining.textContent = diff === null ? '—' : fmt(Math.abs(diff));
    remaining.className = diff === null ? '' : diff === 0 ? 'positive-text' : diff < 0 ? 'negative-text' : 'warn-text';
    const status = $('#allocationStatus', form);
    const hasKept = split.method === 'equal' && [...form.querySelectorAll('.share-input[data-touched]')].some(input => input.value.trim() !== '');
    status.textContent = split.message + (hasKept ? ' Your custom amounts are kept if you switch back.' : '');
    status.className = `allocation-status ${split.state}`;
    $('#expenseSubmit', form).disabled = split.method === 'custom' && !split.valid;
    return split;
  }

  // Fills the people who still have no amount with an equal share of what is left. Never touches amounts already typed.
  function fillRemainder(form) {
    const split = evaluateSplit(form);
    if (split.totalCents === null) { toast('Enter the total amount first.', 'error'); return; }
    const remaining = split.totalCents - split.allocated;
    const empty = split.ids.filter(pid => { const t = form.querySelector(`.share-input[data-pid="${CSS.escape(pid)}"]`).value.trim(); return t === '' || parseMoneyToCents(t) === 0; });
    if (remaining <= 0) { toast(remaining === 0 ? 'Nothing left to split.' : 'The amounts already add up to more than the total.', 'error'); return; }
    if (!empty.length) { toast('Everyone already has an amount. Clear one or two amounts, then try again.', 'error'); return; }
    splitCents(remaining, empty).forEach(share => { const input = form.querySelector(`.share-input[data-pid="${CSS.escape(share.participantId)}"]`); input.value = centsToInput(share.cents); input.dataset.touched = '1'; });
    form.dataset.dirty = '1'; updateAllocation(form);
  }

  // Typing a title you have used before reuses that expense's category, people and (if empty) amount.
  function autofillFromTitle(form) {
    if (form.dataset.id || form.dataset.autofilled) return;
    const group = currentGroup(); const title = form.elements.title.value.trim().toLocaleLowerCase(); if (!title) return;
    const prev = [...group.expenses].sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0)).find(item => item.title.toLocaleLowerCase() === title); if (!prev) return;
    form.dataset.autofilled = '1';
    form.elements.category.value = normalizeCategory(prev.category);
    if (!form.elements.amount.value.trim()) form.elements.amount.value = centsToInput(prev.amountCents);
    const ids = prev.participantIds.filter(pid => form.querySelector(`input[name="participants"][value="${CSS.escape(pid)}"]:not([data-archived])`));
    if (ids.length) form.querySelectorAll('input[name="participants"]').forEach(input => { input.checked = ids.includes(input.value); });
    updateAllocation(form); toast(`Filled in from your earlier “${prev.title}”. Adjust anything that changed.`);
  }

  // When moving to Custom amount, start untouched rows from the current equal split so the manager only edits what differs.
  // Amounts the user typed themselves are never overwritten.
  function prefillCustomAmounts(form) {
    const split = evaluateSplit(form);
    if (split.totalCents === null || !split.ids.length) return;
    splitCents(split.totalCents, split.ids).forEach(share => {
      const input = form.querySelector(`.share-input[data-pid="${CSS.escape(share.participantId)}"]`);
      if (input && !input.dataset.touched) input.value = centsToInput(share.cents);
    });
  }

  function openConfirm(title, message, action, data = {}) {
    openModal(title, 'Please confirm this action.', `<div class="confirm-copy">${esc(message)}</div><div class="modal-form" style="padding-top:0"><div class="modal-footer"><button class="button button-secondary" data-action="close-modal">Cancel</button><button class="button button-danger" data-action="${esc(action)}" ${Object.entries(data).map(([key, value]) => `data-${esc(key)}="${esc(value)}"`).join('')}>Confirm</button></div></div>`, '');
    const submit = $('.modal-footer .button-primary', $('#modalLayer')); if (submit) submit.remove();
  }

  function recordExpense(form) {
    const group = currentGroup(); const data = new FormData(form);
    const title = String(data.get('title') || '').trim();
    const split = evaluateSplit(form); const amountCents = split.totalCents; const participantIds = split.ids;
    const payerId = String(data.get('payer') || ''); const date = String(data.get('date') || ''); const error = $('#formError', form);
    const expenseId = form.dataset.id; const old = expenseId ? group.expenses.find(item => item.id === expenseId) : null;
    const payer = person(group, payerId);
    const fail = message => { error.textContent = message; error.classList.add('show'); };
    if (!title || !payer || !date) return fail('Enter an expense name, who paid, and a date.');
    if (amountCents === null) return fail('Enter a total amount greater than zero, using up to two decimals.');
    if (!old && !isActiveMember(payer)) return fail('Choose an active participant as the payer.');
    if (!participantIds.length || participantIds.some(pid => !person(group, pid) || (!old && !isActiveMember(person(group, pid))))) return fail('Select at least one valid person to share this expense.');
    if (date > today()) return fail('Expense date cannot be in the future.');
    // Last line of defence: never store a split that does not add up to the expense total.
    if (!split.valid || split.shares.reduce((sum, share) => sum + share.cents, 0) !== amountCents) return fail(split.message || 'The split must add up to the total amount.');
    const value = { id: expenseId || id(), title, amountCents, category: normalizeCategory(String(data.get('category'))), payerId, participantIds, date, createdAt: old?.createdAt || Date.now() };
    if (split.method === 'custom') { value.splitMethod = 'custom'; value.shares = split.shares; }
    else { value.splitMethod = 'equal'; }
    if (old) { delete old.shares; Object.assign(old, value, { updatedAt: Date.now() }); } else group.expenses.push(value);
    group.lastPayerId = payerId;
    saveState(); closeModal(); render(); toast(old ? 'Expense updated.' : 'Expense added.');
  }

  // Splits "Saad, Awais; Musa" into unique, tidy names (case-insensitive duplicates removed).
  function parseNames(text) {
    const seen = new Set();
    return String(text || '').split(/[,;\n]+/).map(name => name.trim().replace(/\s+/g, ' ')).filter(name => { const key = name.toLocaleLowerCase(); if (!name || seen.has(key)) return false; seen.add(key); return true; });
  }

  function addGroup(form) {
    const data = new FormData(form); const name = String(data.get('name') || '').trim(); const error = $('#formError', form);
    if (!name) { error.textContent = 'Please enter a group name.'; error.classList.add('show'); return; }
    const names = parseNames(data.get('members'));
    if (names.some(item => item.length > 50)) { error.textContent = 'Each name can be up to 50 characters.'; error.classList.add('show'); return; }
    const group = { id: id(), name, currency: String(data.get('currency')), demo: false, participants: names.map(item => ({ id: id(), name: item })), expenses: [], settlements: [] };
    if (group.participants.length) group.myMemberId = group.participants[0].id;
    state.groups.push(group); state.activeGroupId = group.id; currentPage = group.participants.length ? 'overview' : 'groups'; saveState(); closeModal(); render();
    toast(group.participants.length ? `Group created with ${group.participants.length} ${group.participants.length === 1 ? 'person' : 'people'}. Add your first expense.` : 'Group created. Add the people next.');
  }

  function addPerson(form) {
    const group = currentGroup(); const error = $('#formError', form);
    const fail = message => { error.textContent = message; error.classList.add('show'); };
    const names = [...new Set(String(new FormData(form).get('name') || '').split(/[,;\n]+/).map(name => name.trim().replace(/\s+/g, ' ')).filter(Boolean))];
    if (!names.length) return fail('Please enter at least one participant name.');
    if (names.some(name => name.length > 50)) return fail('Each name can be up to 50 characters.');
    const exists = name => group.participants.some(member => member.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    const fresh = names.filter((name, index) => !exists(name) && names.findIndex(other => other.toLocaleLowerCase() === name.toLocaleLowerCase()) === index);
    if (!fresh.length) return fail(names.length === 1 ? 'That participant is already in this group. Restore them from the participant list if they were archived.' : 'Everyone you entered is already in this group.');
    fresh.forEach(name => group.participants.push({ id: id(), name }));
    saveState(); closeModal(); render();
    const skipped = names.length - fresh.length;
    toast(fresh.length === 1 && !skipped ? `${fresh[0]} added to ${group.name}.` : `${fresh.length} people added to ${group.name}${skipped ? ` (${skipped} already there)` : ''}.`);
  }

  function buildSummary(group) {
    const balances = getBalances(group); const suggestions = getSuggestions(group); const name = id => person(group, id)?.name || 'Member';
    const lines = [`${group.name} — expense summary`, `Total spent: ${money(groupTotals(group), group.currency)} across ${group.expenses.length} ${group.expenses.length === 1 ? 'expense' : 'expenses'}`, '', 'Balances:'];
    group.participants.forEach(member => { const cents = balances[member.id] || 0; if (!cents && member.archivedAt) return; lines.push(`• ${member.name}: ${cents > 0 ? 'gets back ' : cents < 0 ? 'owes ' : 'settled '}${cents ? money(Math.abs(cents), group.currency) : ''}`.trim()); });
    lines.push('', suggestions.length ? 'To settle up:' : 'Everyone is settled up.');
    suggestions.forEach(item => lines.push(`• ${name(item.fromId)} pays ${name(item.toId)} ${money(item.amountCents, group.currency)}`));
    return lines.join('\n');
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back below */ }
    const area = document.createElement('textarea'); area.value = text; area.style.cssText = 'position:fixed;opacity:0'; document.body.append(area); area.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; } area.remove(); return ok;
  }

  function settleAll() {
    const group = currentGroup(); const suggestions = getSuggestions(group); if (!suggestions.length) return;
    const undo = snapshotUndo();
    suggestions.forEach(item => group.settlements.push({ id: id(), fromId: item.fromId, toId: item.toId, amountCents: item.amountCents, date: today(), createdAt: Date.now() }));
    saveState(); closeModal(); render(); toast(`${suggestions.length} ${suggestions.length === 1 ? 'payment' : 'payments'} recorded. Everyone is settled.`, 'success', undo);
  }

  function exportBackup() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `fairshare-backup-${today()}.json`;
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    toast('Backup downloaded.');
  }

  let pendingImport = null;
  function importBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => toast('Could not read that file.', 'error');
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result)); normalizeExpenses(data);
        if (!validState(data)) throw new Error('invalid');
        if (data.activeGroupId && !data.groups.some(item => item.id === data.activeGroupId)) data.activeGroupId = data.groups[0]?.id || null;
        pendingImport = data;
        const expenses = data.groups.reduce((sum, item) => sum + item.expenses.length, 0);
        openConfirm('Restore this backup?', `The backup has ${data.groups.length} ${data.groups.length === 1 ? 'group' : 'groups'} and ${expenses} ${expenses === 1 ? 'expense' : 'expenses'}. Restoring replaces everything currently saved in this browser. You can undo right afterwards.`, 'confirm-import');
      } catch { toast('That file is not a valid FairShare backup.', 'error'); }
    };
    reader.readAsText(file);
  }

  function markPaid(fromId, toId, amountCents) {
    const group = currentGroup(); const current = getSuggestions(group).find(item => item.fromId === fromId && item.toId === toId && item.amountCents === amountCents);
    if (!current) { toast('That suggestion is no longer current. Review the updated payment plan.', 'error'); render(); return; }
    const undo = snapshotUndo(); group.settlements.push({ id: id(), fromId, toId, amountCents, date: today(), createdAt: Date.now() });
    saveState(); render(); toast('Payment recorded. Balances updated.', 'success', undo);
  }

  function handleAction(button) {
    const action = button.dataset.action; const group = currentGroup(); const targetId = button.dataset.id;
    if (action === 'new-group') openGroupForm();
    if (action === 'add-person') openPersonForm();
    if (action === 'new-expense') openExpenseForm();
    if (action === 'edit-expense') openExpenseForm(targetId);
    if (action === 'close-modal') requestCloseModal();
    if (action === 'switch-group') { state.activeGroupId = targetId; saveState(); render(); toast('Group switched.'); }
    if (action === 'delete-expense') { const expense = group.expenses.find(item => item.id === targetId); if (expense) openConfirm('Delete this expense?', `${expense.title} will be removed and all balances will be recalculated.`, 'confirm-delete-expense', { id: targetId }); }
    if (action === 'confirm-delete-expense') { const undo = snapshotUndo(); group.expenses = group.expenses.filter(item => item.id !== targetId); saveState(); closeModal(); render(); toast('Expense deleted.', 'success', undo); }
    if (action === 'delete-group') { const target = state.groups.find(item => item.id === targetId); if (target) openConfirm(`Delete ${target.name}?`, (state.groups.length === 1 ? 'This is your only group. Deleting it removes its participants, expenses, and settlements from this browser, and you will need to create a new group to continue. This cannot be undone.' : 'This removes the group, its participants, expenses, and settlements from this browser. This cannot be undone.'), 'confirm-delete-group', { id: targetId }); }
    if (action === 'confirm-delete-group') { const undo = snapshotUndo(); const deletingActive = state.activeGroupId === targetId; state.groups = state.groups.filter(item => item.id !== targetId); if (deletingActive) state.activeGroupId = state.groups[0]?.id || null; saveState(); closeModal(); render(); toast('Group deleted.', 'success', undo); }
    if (action === 'remove-person') {
      const member = person(group, targetId); if (!member) return;
      if (hasFinancialHistory(group, targetId)) {
        openConfirm(`Archive ${member.name}?`, 'Permanent deletion would break expense or settlement history and could change balances. Archiving preserves their records and balance while removing them from new expense selections.', 'confirm-archive-person', { id: targetId });
      } else {
        openConfirm(`Delete ${member.name}?`, 'This participant has no expenses or settlements. They will be permanently removed from this group.', 'confirm-remove-person', { id: targetId });
      }
    }
    if (action === 'confirm-remove-person') {
      const wasSelected = group.myMemberId === targetId;
      group.participants = group.participants.filter(member => member.id !== targetId);
      if (wasSelected) group.myMemberId = activeMembers(group)[0]?.id || null;
      saveState(); closeModal(); render(); toast('Participant deleted.');
    }
    if (action === 'confirm-archive-person') {
      const member = person(group, targetId); if (!member) return;
      member.archivedAt = today();
      if (group.myMemberId === targetId) group.myMemberId = activeMembers(group).find(item => item.id !== targetId)?.id || null;
      saveState(); closeModal(); render(); toast(`${member.name} archived. Their history and balance are preserved.`);
    }
    if (action === 'restore-person') {
      const member = person(group, targetId); if (!member) return;
      delete member.archivedAt;
      if (!group.myMemberId) group.myMemberId = member.id;
      saveState(); render(); toast(`${member.name} restored to active participants.`);
    }
    if (action === 'select-all-people' || action === 'clear-people') {
      const form = button.closest('form');
      form.querySelectorAll('input[name="participants"]').forEach(input => { if (action === 'clear-people') input.checked = false; else if (!input.dataset.archived) input.checked = true; });
      form.dataset.dirty = '1'; updateAllocation(form);
    }
    if (action === 'copy-expense') openExpenseForm(null, targetId);
    if (action === 'clear-amounts') { const form = button.closest('form'); form.querySelectorAll('.share-input').forEach(input => { input.value = ''; input.dataset.touched = '1'; }); form.dataset.dirty = '1'; updateAllocation(form); }
    if (action === 'fill-remainder') fillRemainder(button.closest('form'));
    if (action === 'load-sample' && !state.groups.length) { state = makeDemo(); currentPage = 'overview'; saveState(); render(); toast('Sample group loaded. Delete it any time from the Groups page.'); }
    if (action === 'copy-summary') copyText(buildSummary(group)).then(ok => toast(ok ? 'Summary copied. Paste it into your group chat.' : 'Could not copy automatically.', ok ? 'success' : 'error'));
    if (action === 'settle-all') { const list = getSuggestions(group); if (list.length) openConfirm('Record all payments?', `This marks ${list.length} suggested ${list.length === 1 ? 'payment' : 'payments'} (${money(list.reduce((sum, item) => sum + item.amountCents, 0), group.currency)} in total) as paid today and brings every balance to zero.`, 'confirm-settle-all'); }
    if (action === 'confirm-settle-all') settleAll();
    if (action === 'confirm-import' && pendingImport) { const undo = snapshotUndo(); state = pendingImport; pendingImport = null; saveState(); closeModal(); currentPage = 'overview'; render(); toast('Backup restored.', 'success', undo); }
    if (action === 'export-backup') exportBackup();
    if (action === 'import-backup') $('#importFile').click();
    if (action === 'clear-filters') { expenseQuery = ''; expenseFrom = ''; expenseTo = ''; expenseFilter = 'All categories'; render(); }
    if (action === 'mark-paid') markPaid(button.dataset.from, button.dataset.to, Number(button.dataset.amount));
  }

  document.addEventListener('click', event => {
    const pageButton = event.target.closest('[data-page]');
    if (pageButton && PAGES[pageButton.dataset.page]) { currentPage = pageButton.dataset.page; render(); closeSidebar(); return; }
    const actionButton = event.target.closest('[data-action]'); if (actionButton) { handleAction(actionButton); return; }
    if (event.target === $('#modalLayer')) requestCloseModal();
  });
  document.addEventListener('submit', event => {
    if (event.target.id === 'groupForm') { event.preventDefault(); addGroup(event.target); }
    if (event.target.id === 'personForm') { event.preventDefault(); addPerson(event.target); }
    if (event.target.id === 'expenseForm') { event.preventDefault(); recordExpense(event.target); }
  });
  $('#groupSelect').addEventListener('change', event => { state.activeGroupId = event.target.value; saveState(); render(); });
  document.addEventListener('change', event => {
    if (event.target.id === 'myMemberSelect') { const group = currentGroup(); group.myMemberId = event.target.value; saveState(); render(); }
  });
  // Live allocation summary: any change inside the expense form re-validates the split immediately.
  document.addEventListener('input', event => {
    const form = event.target.closest?.('#expenseForm'); if (!form) return;
    form.dataset.dirty = '1';
    if (event.target.classList.contains('share-input')) event.target.dataset.touched = '1';
    updateAllocation(form);
  });
  document.addEventListener('change', event => {
    const form = event.target.closest?.('#expenseForm'); if (!form) return;
    form.dataset.dirty = '1';
    if (event.target.id === 'expenseTitle') autofillFromTitle(form);
    if (event.target.name === 'splitMethod' && event.target.value === 'custom') prefillCustomAmounts(form);
    updateAllocation(form);
  });
  $('#quickAdd').addEventListener('click', () => openExpenseForm());
  function refreshExpenseList() {
    const group = currentGroup(); if (!group || !$('#expenseList')) return;
    const view = expenseListMarkup(group); $('#expenseList').innerHTML = view.list; $('#expenseCount').textContent = view.count;
  }
  document.addEventListener('change', event => {
    if (event.target.id === 'categoryFilter') { expenseFilter = event.target.value; refreshExpenseList(); }
  });
  document.addEventListener('input', event => {
    const { id: fieldId, value } = event.target;
    if (fieldId === 'expenseSearch') expenseQuery = value;
    else if (fieldId === 'expenseFrom') expenseFrom = value;
    else if (fieldId === 'expenseTo') expenseTo = value;
    else return;
    refreshExpenseList();
  });
  $('#importFile').addEventListener('change', event => { importBackup(event.target.files[0]); event.target.value = ''; });
  $('#menuToggle').addEventListener('click', () => { $('#sidebar').classList.toggle('open'); $('#sidebarScrim').classList.toggle('open'); });
  $('#sidebarScrim').addEventListener('click', closeSidebar);
  $('#resetDemo').addEventListener('click', () => openConfirm('Restore demo data?', 'This will replace all FairShare groups, participants, expenses, and settlements currently saved in this browser with the updated Saad, Ali, Ahmed, and Hamza sample group. Existing workspace data is preserved unless you confirm.', 'confirm-reset'));
  document.addEventListener('keydown', event => { if (event.key === 'Escape') { requestCloseModal(); closeSidebar(); } });

  function closeSidebar() { $('#sidebar').classList.remove('open'); $('#sidebarScrim').classList.remove('open'); }
  // Reset confirmation is delegated like the other destructive actions.
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-action="confirm-reset"]');
    if (!button) return;
    state = makeDemo(); currentPage = 'overview'; expenseFilter = 'All categories'; expenseQuery = ''; expenseFrom = ''; expenseTo = ''; saveState(); closeModal(); render(); toast('Demo workspace restored.');
  });

  render();
})();
