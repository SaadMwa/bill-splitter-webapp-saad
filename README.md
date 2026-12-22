# FairShare

FairShare is a responsive, browser-only bill splitting and expense management app. It helps a group record shared costs, see each person's net balance, and follow a suggested payment plan.

## Features

- Six working sections: Overview, Groups, Expenses, Balances, Settlements, and History.
- Overview metrics are calculated from the selected group and the selected "I am" participant.
- Data-driven SVG charts show category shares and expense totals across up to seven recent dates.
- Expense chart categories are Food, Transport, Accommodation, Shopping, Entertainment, and Other; legacy category values are grouped into these categories for display.
- Multiple groups with independent members, currencies, expenses, and settlements.
- A welcome screen on first launch (no data is pre-filled). Optional sample group: Saad, Ali, Ahmed, and Hamza.
- Create a group and all its members in one step (type names separated by commas).
- PKR, USD, EUR, and GBP support. New groups default to PKR.
- Add, edit, filter, and delete expenses; choose a payer separately from the people sharing the expense.
- Manage participants with visible Delete, Archive, and Restore actions. Members with any expense or settlement history are archived so their records and balances remain intact.
- Equal splitting with integer-cent arithmetic and fair distribution of remainder cents.
- Custom amount splitting: enter each person's exact share; the app shows what remains and blocks saving until it equals the total. Helpers: Clear amounts, Split the rest equally, Copy an earlier expense, and suggestions from past expense titles.
- Backup and restore (JSON file), Undo for deletions and payments, Copy summary for group chats, one-click Record all as paid, and expense search/date filters.
- Net balances and deterministic debtor/creditor settlement suggestions.
- Mark suggested payments as paid and keep them in group history.
- LocalStorage persistence, first-launch sample data, and an explicit demo reset action.
- Responsive desktop, tablet, and mobile layouts; keyboard-accessible forms, buttons, and dialogs.

## Technology

HTML5, CSS3, vanilla JavaScript (ES6+), and browser LocalStorage. No framework, server, database, or build step is required. Google Fonts are used when the browser has internet access; the app remains usable if they are unavailable.

## Run it

Open `index.html` in a browser, or serve the project folder with VS Code Live Server. LocalStorage is scoped to the browser and origin, so data will be separate when opening the file directly versus using a local server.

## Calculation logic

Amounts are converted to integer cents when they are entered. For each expense, FairShare divides cents by the number of selected participants. Every participant gets the integer quotient, and the remaining cents are assigned one by one in participant selection order. The shares therefore always total the original expense amount without floating point drift.

Each member's net balance is calculated as:

```text
amount paid − expense shares owed + settlements sent − settlements received
```

A positive balance means the member should receive money; a negative balance means they owe money. To suggest payments, the app sorts debtors and creditors by the outstanding amount, matches the largest debtor with the largest creditor, transfers the smaller outstanding amount, and repeats until all balances are cleared. This deterministic greedy match produces a compact valid plan. Marking a payment paid stores a settlement record and recalculates balances and suggestions.

## Data and privacy

FairShare saves data in `localStorage` under `fairshare.workspace.v1`. It does not provide accounts, online sync, or a server database. Use **Reset demo workspace** in the sidebar to restore the current demonstration group. This replaces the FairShare data stored by this app in the current browser after confirmation.

The current demo uses Saad, Ali, Ahmed, and Hamza. Valid data already stored in a browser is kept when the app opens; an older saved demo does not change automatically. The confirmation dialog explains that restoring the sample replaces all FairShare groups and transactions in that browser. Cancelling the dialog leaves them in place.

## Manual verification checklist

1. Create a group and add four participants.
2. Add an expense paid by one participant and shared by all four.
3. Add another expense with a different payer and an expense shared by only two members.
4. Review the member balances and suggested payment plan.
5. Mark a suggested payment paid; confirm balances, remaining suggestions, and history update.
6. Edit and delete an expense; confirm balances recalculate.
7. Refresh the page and confirm groups, participants, expenses, and settlements persist.
8. Create a second group and switch between groups.
9. Submit empty, invalid, and future-dated expense forms and confirm helpful validation appears.
10. Use the sidebar on a narrow viewport and check the dashboard, tables, and dialogs on mobile.

The current implementation was also run through this workflow in an isolated Edge profile: first launch, demo restoration and cancellation, four-person expense splitting, three settlement suggestions, marking a payment paid, expense editing/deletion, both charts, no-history participant deletion, archived participant restoration and history retention, group switching/deletion, and refresh persistence. A 390px mobile viewport was checked for chart visibility and horizontal overflow. The existing browser profile was not used.

## Known limitations

- Expenses are split equally; custom weights, shares, tips, tax allocations, and recurring bills are not supported.
- Currencies are tracked per group and are not converted between one another.
- Data lives only in the current browser's LocalStorage and can be cleared by browser settings.
- Restoring demo data intentionally replaces every FairShare group stored for this browser, but only after the confirmation dialog is accepted.
- Archived participants remain visible in history, balances, and settlement suggestions. They are excluded from new expense forms until restored.
- Settlement matching is deterministic and compact, but the greedy algorithm is not guaranteed to find the globally smallest number of payments for every possible balance pattern.
- Demo data is seeded when this app has no valid stored workspace. The reset action intentionally restores it.
