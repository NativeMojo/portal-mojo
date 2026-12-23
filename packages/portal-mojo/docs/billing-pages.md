# Billing pages for customers

One ready-made area where a customer sees what they owe, opens and prints bills
and receipts, pays, manages saved payment methods and automatic payment, and sees
their plans. It uses the customer hooks of [Billing](billing.md). The rules are on
django-mojo's own page, `docs/web_developer/billing/README.md`. The pages for staff
are in [Staff billing pages](admin-billing.md).

```tsx
import { BillingPages } from 'portal-mojo/billing';

{ path: 'billing/*', element: <BillingPages basePath="/billing" /> }
```

That is all for a portal that has what [the project provides](#what-the-project-provides).
The pages load as one file when somebody opens them, and no Admin code comes with
them.

Live demo: showcase → Components → Account → **Billing pages**, at `#/my-billing`.

## Props

| Prop | Type | Notes |
|---|---|---|
| `basePath` | `string` | Required. The path of the route it is mounted on. Every link and the way back from a payment are built from it. |
| `sections?` | `BillingSectionKey[]` | Which tabs, in this order. Default all four: `'overview'`, `'invoices'`, `'methods'`, `'plans'`. An unknown key warns once and is dropped. |
| `extraSections?` | `BillingSectionDef[]` | Tabs of the project, after the built-in ones: `{ key, label, icon, render({ account }) }`. `key` is also the path. A key that is in use warns once and is dropped. |
| `groupId?` | `number` | Only the accounts of this group, for a portal with a group switcher. A person's own account is then left out. |

```tsx
<BillingPages
    basePath="/billing"
    sections={['overview', 'invoices', 'methods']}
    extraSections={[{
        key: 'locations', label: 'Locations', icon: 'bi-geo-alt',
        render: ({ account }) => <Locations account={account.uuid} />,
    }]}
/>
```

`account` is the account that is chosen on the page, a `MyAccount`. With one tab
there is no tab bar.

## Sections

- **Overview.** Balance, overdue, credit and the next invoice, "plus tax" when the
  business works out tax. Below them every bill that is still to pay, what is due
  first on top, with the day that automatic payment charges it or "Needs your OK".
  Last, what goes on new bills: name, addresses, tax number, and where the customer
  pays no tax. Only the business can change these.
- **Invoices.** All bills, newest first. A bill shows its lines with their tax, totals,
  payments, credit notes and money sent back, and how to pay. A paid bill is its own
  receipt. Its buttons are Pay, Use credit, Allow this charge and Print. Paying always
  starts here. The whole balance is paid, never a part.
- **Payment methods.** Saved cards and bank accounts: add, make default, remove. And
  automatic payment, which charges the default one: turn on, change the limit, turn
  off.
- **Plans.** Price, period, next invoice and last day. Cancel is there only when the
  business allows it, and that is off for a new business.

Above its buttons a bill says what it waits for:

- **A bank transfer** that the customer chose: what has arrived, what is missing, until
  when, and a link to the provider's page that says where to send it. Pay then reads
  "Pay another way", and warns that paying ends the transfer.
- **A dispute** at the customer's bank about an earlier payment, and whether that
  money is owed again.

A bill that cannot be paid online, of a business without payment instructions, says
whom to ask.

A customer with more than one account chooses it above the tabs. A test account and
its bills have a "Test" chip.

## Routes

Under `basePath`:

| Path | Page |
|---|---|
| (empty) | Goes to the first live account, or else the first one |
| `<account>` | Goes to the first tab |
| `<account>/overview`, `/invoices`, `/methods`, `/plans`, `/<extra key>` | The tabs |
| `<account>/invoices/<invoice>` | One bill, also when `sections` leaves out `invoices` |
| `<account>/invoices/<invoice>/return` | The same bill with the result of a payment above it |
| `<account>/methods/added` | Back from saving a method |
| `invoice/<invoice>` | For a link that knows only the bill. Finds its account and goes there. |

`<account>` and `<invoice>` are `uuid`s. Use the last path in an email, or after a
sign-up: `/billing/invoice/${subscription.pay_invoice}`. The page of the list is
`?start=`.

## What the project provides

- `QueryClientProvider` with `mojoQueryDefaults()`, a router, `ModalHost` and
  `ToastHost`.
- `portal-mojo/styles.css` with the project's tokens, and bootstrap-icons.
- A sign-in guard around the route. A person whose session ended while they paid
  signs in and comes back to the same address, and sees the result.
- `setFreshAuthHandler`. The server asks for a recent login before a card is added,
  removed or made the default, before automatic payment is turned on, and before a
  plan is cancelled. Without a handler these fail with "For your security, sign in
  again to make this change."
- The portal's address in the company's `return_origins`, on the server. See
  [Pitfalls](#pitfalls).
- For Stripe's form inside the page: [what it needs](#the-payment-form-in-the-page).

`ModalHost` may sit outside the router. The dialogs do not use it.

## Paying and coming back

The dialog offers what can pay this bill now, which is its `pay_with`:

| Choice | What happens |
|---|---|
| A saved method, the default first | It is charged at once. One that the business does not take at this amount is switched off. |
| "Card or bank account", or the one that is possible | Stripe's form opens above the bill, in the page. Without a publishable key the customer goes to the provider's page and comes back. |
| "Bank transfer" | Its button is "Show bank details". The bill says at once that it waits for the money, with a link to where to send it. Not offered while it waits for one already. |

- When the form is the only choice, and there is no transfer or dispute to read about
  first, the dialog goes on to it by itself.
- The dialog sends the `revision` of the bill, so nobody pays an amount that they did
  not see. When the bill changed, it shows the new amount and waits for a new click.
- After the form, and after the provider's page, the address is
  `…/invoices/<invoice>/return`. The page then asks the server until the payment has a
  result. Being done with the form proves nothing, so nothing says "Paid" before the
  server does.
- The bill is read again when the customer comes back to the tab. When it was paid in
  another one, an open form closes.
- A payment can go through just when the customer closes the form. The page keeps asking
  about it, and shows the result when it did.

| `status` | What the customer reads |
|---|---|
| `waiting` | Checking your payment. After 30 seconds: There is no result yet. If you have paid, look again in a few minutes. If you have not, you can pay now. |
| `awaiting_transfer` | You chose a bank transfer. This bill is paid when the money arrives. |
| `pending` | Your payment is on its way. A bank payment can take days. |
| `cleared` | Paid. Thank you. |
| `failed` | The payment did not go through. |
| `canceled` | You did not pay. |
| `returned` | The bank took this payment back. This bill is owed again. |

A customer who leaves the provider's page without paying also comes back to `waiting`.
Pay is hidden for those 30 seconds. Then it is there again, as after a payment that
failed: paying again closes the earlier payment first. How to pay by hand is hidden while
a payment is checked, while automatic payment is going to charge the bill, and while it
waits for a bank transfer, so that nobody pays twice.

The `uuid` of the payment is in `sessionStorage` as
`mojo-billing-payment:<invoice uuid>`. In another tab the address shows the bill
alone, with its real status.

## The payment form in the page

Staff switch it on with the publishable key of the provider, at Setup → Providers →
"Set keys". Without the key all customers pay on the provider's page. The form is
Stripe's own, and white in both themes. "Close" takes it off the page, and Pay is there
again. It lives for 30 minutes. After that, Close and Pay give a new one.

Nothing of Stripe is loaded before a customer chooses the form. When its script is
blocked or takes longer than 15 seconds, the customer pays on Stripe's page. Before the
key is entered, the portal needs:

- **https.** Plain `http://localhost` works with a test key only.
- **Not inside an iframe.**
- **These lines in its content policy**, when it has one:

  ```
  script-src  https://js.stripe.com https://*.js.stripe.com https://checkout.stripe.com
  frame-src   https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com https://checkout.stripe.com
  connect-src https://api.stripe.com https://checkout.stripe.com
  img-src     https://*.stripe.com
  ```

  All four. When only the frame is blocked, the form stays empty and nobody is told.
- **For Apple Pay**, the portal's domain among the payment method domains of the Stripe
  account.

Pay a bill with a test card in the portal itself before customers do.

## Permissions

The server decides, and the buttons follow the `can` of the account. A person's own
account needs no permission. For an account of a group, a member needs these on that
group:

| Permission | Opens |
|---|---|
| `view_account_billing` | Everything to read, where to send a bank transfer, and Print |
| `pay_account_billing` | Pay, Use credit, Allow this charge, payment methods and automatic payment |
| `change_account_plan` | Cancel a plan, when the business allows it |

Another customer's bill and one that does not exist are the same "This bill was not
found."

## Print

Print opens the server's own page in a new tab. It works for 15 minutes, and prints
on paper or as a PDF. When the browser blocks the tab, a dialog has the link. A
cancelled bill has no such page, and no Print.

## The mock

Sign in as `showcase.operator@nativemojo.com`, who has a bill of their own and the
accounts of Acme Corp, one of them for tests and one in yen. `armMockPayment(result)`
from `portal-mojo/client` decides how the next payment ends, once. The mock's provider
has no publishable key, so there "Card or bank account" goes to the provider's page and
straight back.
`armMockReauth('POST', '/api/billing/my/save_method')` asks for a login at the next
click on Add. The rest is in [The mock](billing.md#the-mock). It has no page to
print: that address is an example.

Disputes, refunds, a transfer that arrived in part, and a sign-up whose first bill was
cancelled are on the account Acme Corp Engineering, which the operator does not see.
[The mock](billing.md#the-mock) says how to sign in for it.

`npm run verify:billing-pages` checks the pages in jsdom over the mock. Name a part
to run it alone, such as `npm run verify:billing-pages -- paying`.

## Pitfalls

- **The portal's address must be in the company's `return_origins`.** Otherwise
  nobody can pay online or save a card. A local address needs its own line there.
- **Do not hide the menu item behind `VIEW_ACCOUNT_BILLING`.** A person's own account
  needs no permission, so their bills would have no menu item. Show it to whoever has
  a row in `useMyAccounts()`.
- **A sign-up that is paid from a bank account starts when the money arrives.** That
  can take days. They are part of the first period and are not given back.
- **A path router loses `?group=` on the way back.** `return_url` is the path of the
  page. In a hash router the query stands before the `#` and stays.
- **Customers cannot change their address, tax number or exemptions.** The page tells
  them to ask the business, so its email must be in its billing settings.
- Changing a plan (#14835) is not here yet.
