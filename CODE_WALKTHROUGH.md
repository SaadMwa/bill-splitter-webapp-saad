# FairShare Code Walkthrough

This guide follows the current source code. Line numbers refer to `js/app.js` as it exists with this document and can shift if the JavaScript changes. The app uses plain HTML, CSS, JavaScript, and browser LocalStorage; there is no server-side account or database.

## A. Project architecture

- [`index.html`](index.html) provides the page shell: sidebar navigation, the group selector, the page content target, modal layer, toast region, and the script/style links. The script uses `defer`, so the browser parses the HTML before running it (`index.html:11,15-46`).
- [`css/styles.css`](css/styles.css) styles the shell, cards, responsive layouts, dialogs, and both SVG charts. The responsive breakpoints are at lines 2-4; SVG chart and participant archive styles are at lines 6-9.
- [`js/app.js`](js/app.js) initializes data, performs calculations, renders each page, and handles clicks and form submissions.
- [`README.md`](README.md) describes how to run the project and lists features and limitations.

The HTML has stable containers such as `#pageContent` and `#modalLayer`. JavaScript fills those containers with markup. CSS applies classes to that markup. User edits change the JavaScript data object, which is saved and then rendered again.

## B. Application initialization

The script is an immediately invoked function, so its variables stay private to the app (`js/app.js:1-2`). At line 28 it assigns `state = loadState()` after defining the ID helper. This order matters: demo creation uses that helper to generate IDs.

`loadState()` (`js/app.js:54-66`) tries to read `fairshare.workspace.v1` from LocalStorage and parse it as JSON. `validState()` (`js/app.js:46-52`) checks that the main group, participant, expense, and settlement arrays have the expected shape. If the saved workspace is valid, it is returned as the working state. If no valid workspace exists, `makeDemo()` (`js/app.js:30-44`) creates the sample group and the app saves it.

At the bottom of the script, event handlers are connected and `render()` is called (`js/app.js:420-449`). `render()` fills the group picker, sidebar state, page title, and current page (`js/app.js:152-161`). This is why a normal navigation click changes the page without a full reload.

Changing `makeDemo()` does not replace a valid workspace that is already saved. Use **Reset demo workspace** in the sidebar and confirm the warning to replace that browser's FairShare data with the current sample. Cancelling keeps the saved workspace.

## C. Data structures

The workspace object has a version, selected group ID, and a list of groups:

```js
{
  version: 1,
  activeGroupId: "group-id",
  groups: [/* group objects */]
}
```

`makeDemo()` creates a group like this (`js/app.js:30-44`):

```js
{
  id: "...",
  name: "Friends Weekend",
  currency: "PKR",
  demo: true,
  participants: [
    { id: "...", name: "Saad" },
    { id: "...", name: "Ali" }
  ],
  expenses: [/* expense objects */],
  settlements: [],
  myMemberId: "..."
}
```

Each participant has a stable `id` and a display `name`. If the optional `archivedAt` property exists, the participant is archived. Archived participants stay in the group array so old transactions can still find their names and IDs (`js/app.js:15-16,127-145`).

An expense stores who paid separately from who shared the cost (`js/app.js:319-342`):

```js
{
  id: "...",
  title: "Dinner",
  amountCents: 400000,
  category: "Food",
  payerId: "ali-id",
  participantIds: ["ali-id", "saad-id", "ahmed-id", "hamza-id"],
  date: "2026-12-08",
  createdAt: 1796731168623
}
```

`amountCents` is the amount in hundredths of the currency unit. For PKR, that is paisa. An expense may have an archived participant in its IDs because it is historical data.

A settlement records a completed payment (`js/app.js:372-377`):

```js
{
  id: "...",
  fromId: "hamza-id",
  toId: "ali-id",
  amountCents: 150000,
  date: "2026-12-08",
  createdAt: 1796731170039
}
```

## D. Expense calculation

`splitCents(amountCents, participantIds)` (`js/app.js:76-81`) returns one share per selected ID. It divides by the participant count using integer division. Any remainder cents are assigned one at a time from the start of the selected list.

For Ali's Rs. 4,000 expense shared by Ali, Saad, Ahmed, and Hamza:

1. The form converts Rs. 4,000 to `400000` hundredths in `recordExpense()` (`js/app.js:344-356`).
2. `splitCents(400000, fourIds)` calculates `Math.floor(400000 / 4)`, which is `100000` per person.
3. `100000` hundredths is Rs. 1,000, and the four shares add back to `400000` exactly.

The same method handles amounts that do not divide evenly. For example, 10001 hundredths split three ways becomes 3334, 3334, and 3333 hundredths. No fraction of a paisa is lost.

The payer is not forced to be a sharer. `payerId` controls who gets credit for paying; `participantIds` controls who owes a share.

## E. Balance calculation

`getBalances(group)` (`js/app.js:84-96`) begins every participant at zero. For each expense it adds the full amount to the payer and subtracts the calculated shares from the sharing participants. For each settlement it adds the payment to the sender's balance and subtracts it from the receiver's balance.

That implements:

```text
Net Balance = Total Paid - Total Share Owed + Settlements Sent - Settlements Received
```

- Positive: this participant should receive money.
- Negative: this participant owes money.
- Zero: this participant is settled.

Archived participants stay in `group.participants`, so their expense shares and settlement records still take part in the balance calculation. This prevents archiving from changing the group's financial totals.

## F. Settlement algorithm

`getSuggestions(group)` (`js/app.js:98-112`) calls `getBalances()`, separates negative balances into debtors and positive balances into creditors, then sorts each list by largest amount first. It pays the largest debtor to the largest creditor by the smaller of the two outstanding balances. It repeats until one list is exhausted.

Using the four-person example above, after these expenses:

- Ali is owed Rs. 1,900.
- Saad is owed Rs. 500.
- Ahmed owes Rs. 900.
- Hamza owes Rs. 1,500.

The suggested plan is Hamza → Ali Rs. 1,500, Ahmed → Ali Rs. 400, then Ahmed → Saad Rs. 500. Three payments clear all four balances. This deterministic greedy method creates a compact plan, though it is not guaranteed to find the mathematically fewest possible payments for every balance pattern.

`markPaid()` (`js/app.js:372-377`) first checks that the clicked suggestion still matches the latest plan. It then appends one settlement record, saves, and renders again. That updates balances, the remaining suggestions, and history. A stale suggestion cannot be recorded twice because it will no longer match the recalculated plan.

## G. Charts

The category chart starts with `categoryBreakdown()` (`js/app.js:115-124`), which sums actual expense amounts into Food, Transport, Accommodation, Shopping, Entertainment, and Other. Older saved category names are mapped into those six display categories.

`renderDonutChart()` (`js/app.js:206-215`) creates native SVG `<circle>` elements. Each circle's `stroke-dasharray` is proportional to that category's fraction of the total; the offset positions the next arc. The legend uses the same totals to show each amount and percentage. There is no chart image or chart library.

`dateBreakdown()` (`js/app.js:217-221`) groups actual expenses by date and keeps the latest seven dates that have expenses. `renderBarChart()` (`js/app.js:223-230`) scales each SVG `<rect>` against the largest date total and draws grid lines and labels. Dates with no expense do not get invented bars.

Expense add, edit, and delete handlers save state and call `render()` (`js/app.js:344-356,379-418`). The overview renderer calls both chart-data functions again (`js/app.js:173-204`), so chart totals and bars update from the changed data.

## H. LocalStorage

LocalStorage is a small key/value store provided by the browser for one site origin. FairShare uses the key `fairshare.workspace.v1` (`js/app.js:4`).

- `loadState()` reads the saved string and uses `JSON.parse()` to turn it into JavaScript objects (`js/app.js:54-66`).
- `saveState()` uses `JSON.stringify(state)` to turn the current objects into a string and store them (`js/app.js:68-71`).
- A refresh reruns initialization, reads the same saved workspace, and renders it again.

LocalStorage is local to a browser and origin. It is not a login, cloud backup, or shared database; clearing browser site data can remove it. Opening the app from `file://` and from Live Server also creates separate browser origins and therefore separate data.

## I. Event handling and DOM updates

The click listener at `js/app.js:420-424` uses event delegation. It looks for a clicked element with `data-page` or `data-action`. Page buttons set `currentPage` and call `render()`; action buttons open dialogs or update data. This allows the same listener to handle controls that are created later during rendering.

The submit listener at `js/app.js:426-429` routes `groupForm`, `personForm`, and `expenseForm` to their matching save functions. The group selector and personal member selector use change events at lines 431-434; the expense category filter is handled at lines 436-438. Escape closes the modal and mobile navigation at line 442.

`openModal()` and `closeModal()` manage the dialog layer (`js/app.js:301-308`). `toast()` (`js/app.js:147-150`) creates a node and sets its `textContent` for feedback.

## J. Validation, data integrity, and security

- Group, participant, and expense forms have required fields and JavaScript validation (`js/app.js:310-342,344-370`). Expenses also require a positive amount, at least one sharing participant, a valid payer, and a date that is not in the future.
- New expense forms list only active participants (`js/app.js:319-342`). Historical edits can still show archived members already associated with that expense.
- `hasFinancialHistory()` checks both expenses and settlements (`js/app.js:137-140`). A participant with records is archived instead of permanently deleted; a participant with no records can be deleted after confirmation (`js/app.js:255-266,379-417`). Restore removes the archive marker.
- The `esc()` helper escapes HTML-significant characters before stored user text is inserted into template markup (`js/app.js:18`). Toast content uses `textContent`. This reduces the risk of a name or description being interpreted as HTML.
- `validState()` checks the stored object shape and numeric amounts (`js/app.js:46-52`); `loadState()` catches parse/storage errors and creates a demo workspace if it cannot use stored data (`js/app.js:54-66`).
- The demo restore button opens a warning confirmation. Only the explicit `confirm-reset` action calls `makeDemo()`, saves it, and renders it (`js/app.js:441,446-449`).

## Functions to study first

Start with `render()` at `js/app.js:152`. It is the clearest map of the app: it reads current state, chooses the correct page renderer, and updates the visible page. Then read `splitCents()` and `getBalances()` (`js/app.js:76-96`) to understand the main bill-splitting logic.

## Browser verification performed

The app was run in an isolated Edge profile so this audit did not edit the user's normal browser LocalStorage. The browser workflow covered first-launch demo data, all six pages, four-person expense calculations, settlement creation, expense edit and deletion, both chart updates, participant deletion and archive/restore, retained archived names in history and edit forms, group switching and deletion, reset cancellation and confirmation, and refresh persistence. Desktop and 390px mobile layouts were also checked; no horizontal overflow or app JavaScript console errors appeared.
