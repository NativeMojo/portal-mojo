# Billing

Typed access to django-mojo `/api/billing/`, with a stateful mock. The ready-made
pages for customers are in [Billing pages for customers](billing-pages.md), and those
for staff in [Staff billing pages](admin-billing.md).

```tsx
import { money, useMyInvoices } from 'portal-mojo/billing';                       // customers, shared helpers
import { InvoiceModel, PaymentModel } from 'portal-mojo/admin/billing';           // staff
```

The endpoints, fields and rules are on django-mojo's own page,
`docs/web_developer/billing/README.md`. This page says how to use them from React.
A field or type marked with a task number (`// #14835`) is not on the server yet.
The mock already sends it. The server has everything without such a mark.

`portal-mojo/billing` never loads Admin code. Importing either entry point
registers nothing and sends nothing. The Admin section of the staff pages is one that
a project adds itself.

## Money

Every `*_amount` is a whole number in the currency's smallest unit. Show it with
`money`, never with `fmt.currency`, which divides by 100:

```ts
money(3500, 'USD')          // $35.00
money(3500, 'JPY')          // ¥3,500
currencyDecimals('KWD')     // 3
```

Decimals come from ISO 4217 and not from `Intl`, which shows none for `HUF` or
`IDR`. A currency that is not listed has two.

`AmountInput` is an input for such an amount. A person types `12.5`, and the form
gets 1250:

```tsx
<AmountInput id="amount" currency={account.currency} value={amount}
    onChange={(value, error) => { setAmount(value); setInvalid(error != null); }} />
```

It takes the usual input props, and shows what is wrong under the field. An amount
with too many decimals is an error and is never rounded. `value` is null for an
error and for an empty field, and an action can read an empty amount as "all of
it". So do not send the form while there is an `error`.

## Staff records

Each record is a [`defineModel`](defineModel.md), so `useList`, `useOne` and
`ModelTable` work as usual.

| Record | Model |
|---|---|
| Companies that send invoices, and who pays | `IssuerModel`, `BillingAccountModel` |
| Invoices, money received, history | `InvoiceModel`, `PaymentModel`, `BillingEventModel` |
| Prices | `DiscountModel`, `PendingItemModel`, `ShippingOptionModel`, `CreditNoteModel` |
| A second person | `ApprovalModel` |
| Paying online | `PaymentAttemptModel`, `BillingProviderModel`, `ProviderEventModel` |
| Plans | `BillingPlanModel`, `SubscriptionModel` |
| Emails that were sent, and who opened an invoice | `BillingNoticeModel`, `InvoiceViewModel` |
| Accounting | `AccountingConnectionModel`, `AccountingLinkModel` |
| Money that goes back, or to the business's bank | `RefundModel`, `DisputeModel`, `PayoutModel`, `PayoutItemModel` |
| Tax | `TaxExemptionModel`, `TaxRecordModel` |

- A list row and a full record have different fields, so they have different
  types: `useList` gives `InvoiceRow`, `useOne` and every write give `Invoice`.
- `status` and `paid_amount` of an invoice, and `status` of an approval, are
  worked out for each reply. The server cannot filter or sort on them, so the
  model drops them from list params. Use `state`, `balance_amount__gt` and
  `due_on__lt`. The same goes for the `status` of a subscription, where you use
  `state`, and of an email, where you use `sent_at__isnull`. The `kind` of an email
  cannot be filtered either.
- `actor_name`, `requested_by_name` and `decided_by_name` are null when no person
  and no API key did it. Billing itself does things too, such as
  `invoice.paid` and `subscription.started`.
- The price of a plan is never edited: `add_price` adds one. `prices` has the
  latest day first, and of two for the same day the newer one counts.
- **`period_end`, and `ends_on` of a subscription, are the first day after.** The
  last day is the one before. `ends_on` of a discount is its last day.
- A payment has what the business sent back (`refunded_amount`), what the bank took
  back (`returned_amount`) and what of that was not there any more
  (`shortfall_amount`). One record also has its `refunds` and `disputes`. It stays
  `cleared` until the bank has taken all of it.
- A bank transfer that pays no invoice is `unplaced_amount` of its account. It is not
  credit. `useList({ unplaced: 1 })` finds those accounts, and `use_transfer` pays an
  invoice with it.
- `tax_status` of a draft says whether its tax is worked out: `needed`, `ready`,
  `waiting` (it is asked again by itself) or `held` (a person must correct something).
  `tax_problem` says what. An issued invoice is `ready`, or empty when the business
  adds no tax. `tax_warning`: a line has no tax because the business has no rate there.
- What one account can choose from, plans and shipping with prices in its
  currency, is `GET options?account=<id>`: the type is `BillingOptions`. Totals and
  missing codes for the books are `GET accounting/summary` and
  `accounting/missing`: `AccountingTotal` and `MissingCode`.
- **Permissions.** Records of an account use bare names, such as
  `view_billing`, because a permission on a group is enough. Issuers, plans,
  shipping options, payouts, providers and accounting use `sys.` names: they
  belong to the whole business. `billing` alone opens nothing.
- **Inside one business's portal**, pass its `group` to lists (`fixedParams`)
  and in the values of a create. Edits and actions never send it.
- `previewInvoice(body)` returns what an invoice would cost and saves nothing.

## Writing

Use the billing hooks for every write. They add the request ID and the
revision, ask for a recent sign-in when the server wants one, and refresh
everything that billing has on screen.

```tsx
const issue = useBillingAction(InvoiceModel, 'issue');
const record = useBillingCreate(PaymentModel);
const edit = useBillingEdit(BillingAccountModel);

const { row, approval } = await issue.mutateAsync({ row: invoice, values: { due_on } });
if (approval) toast.info('Someone else must approve this first');

await record.mutateAsync({ account, values: { amount: 5000, method_kind: 'bank', received_on } });
await edit.mutateAsync({ row: account, changes: { terms_days: 14 } });
```

The answer has three fields, and one is filled:

| Field | When |
|---|---|
| `row` | It is done. This is the record as it is now. |
| `approval` | Nothing moved. A second person must approve it. It is an answer, not an error. |
| `result` | The action does not answer with its record: `preview_change`, `create_link`, and every customer action |

`preview_change` takes the same values as `change` and changes nothing. The hook
marks it as a preview.

`rebill` answers with a new draft, and not with the void invoice it was called on.
`refund` answers with the payment. The refund itself is the newest of its `refunds`.

An account, issuer, plan, shipping option, tax exemption, provider or accounting
connection takes no request ID. Create those with the model's own `useSave`, and
change them with `useBillingEdit`. For a tax exemption a second click makes a second
one, so turn the button off while it saves. Three actions take none either: `retry` of a
document (`AccountingLinkModel`) or of a tax record (`TaxRecordModel`), and
`calculate_tax` of a draft. Call them with the model's own `useAction` and
`payload: true`. Do not use the stock `useSave` or `useAction` for anything else. They
would be refused without a request ID, and they reject an `approval` as an error.

The stock hooks refresh only the lists and records of their own model. Call
`invalidateBilling(queryClient)` after them, for `calculate_tax` also after an error:
the draft then says what is wrong.

### Request IDs

A request ID belongs to what the person is doing, not to the values typed.

- **It stays** after a failure, a lost reply, a new sign-in and edited input.
  Trying again can then never move money twice. It also stays after
  `idempotency_conflict`: the first try worked, with other values. Close the
  form and show the current record.
- **It stays while a request waits for approval.** A second click finds the same
  request, or the record itself once someone has approved it. If a draft was
  changed after its `issue` was sent for approval, call `reset()` to ask again:
  what waits is the draft as it was.
- **Each record has its own.** One form or action can serve several records.
  Going to another one and back keeps the ID of the first.
- **It is replaced** after a success, after a payment that was refused, and by
  `reset()`. Call `reset()` when the form opens. It is also replaced once the
  answer is an `approval` whose `status` is not `waiting`: that request was
  rejected, failed or expired, and the next click asks again.

### Errors

```ts
switch (billingErrorCode(error)) {
    case 'record_changed': …   // someone else changed it: show the new record
    case 'over_limit': …
    case 'tax_problem': …      // correct the address, the tax category or the tax number
    case 'tax_unavailable': …  // the tax service did not answer: try again later
    case 'dispute_open': …     // the bank has taken money of this payment back
    default: …                 // null: no permission, no network, or anything else
}
```

`error.message` is a plain sentence and can be shown.

## Approvals

`approve` and `reject` are actions of `ApprovalModel`, and answer with the
approval. Read its `status`: `failed` means that the work was refused when it was
approved, with the reason in `error`, and nothing moved. Whoever asked gets
`own_request`. List what waits with `state: 'waiting'`.

## Customers

[`<BillingPages>`](billing-pages.md) uses the hooks below. A project needs them only
for screens of its own.

```tsx
const accounts = useMyAccounts();
const invoices = useMyInvoices({ account: uuid, start: 0, size: 20 });
const invoice = useMyInvoice(invoiceUuid);
```

- These rows have a `uuid` and no `id`, so they are not models and `ModelTable`
  does not take them. A list gives `{ rows, count, start, size }`.
- The server finds the accounts. Send no group. Show billing to whoever has a
  row in `useMyAccounts`. `VIEW_ACCOUNT_BILLING`, `PAY_ACCOUNT_BILLING` and
  `CHANGE_ACCOUNT_PLAN` only help to hide a menu item: a person's own account
  needs none of them.
- Mark an invoice with `mode` `test` clearly. It is not a real bill.
- `useMyInvoices({ account, open: true })` leaves only what is still owed. A draft
  is never sent, and asking for one is `not_found`.
- `useMyOverview`, `useMySubscriptions`, `useMyMethods` and `useMyAutopay` take the
  `uuid` of one account.

```tsx
const pay = useMyBillingAction('pay');
const { result } = await pay.mutateAsync({ uuid: invoice.uuid, values: { return_url } });
const { payment, redirect_url } = result as unknown as MyPayResult;
```

`pay_with` of an invoice has the ways that can pay it now: `card`, `bank_debit` and
`bank_transfer`. What `values` has decides how it is paid:

| `values` | The answer |
|---|---|
| `return_url` | `redirect_url`, the provider's page |
| `return_url` and `embedded: true` | `form`, for the provider's form inside your own page. `not_supported` when the provider has no public key: send it again without `embedded`. |
| `method`, a saved one, and `return_url` | It is charged at once, usually without a page. When its bank wants the customer to confirm, `redirect_url` is set: send them there. |
| `transfer: true` | No page. The payment is `awaiting_transfer`, or `cleared` when the money was there already. |

[The billing pages](billing-pages.md) do all of this. To show a `form` yourself, read "A
payment form in your own page" in django-mojo's `docs/web_developer/billing/README.md`.
`client_secret` opens this one payment: do not store or log it.

Coming back from the provider proves nothing. `useMyPayment(uuid)` asks the server
every three seconds until the payment is no longer `waiting`, and then reads the
invoice and the account on the page again. After someone saved a payment method,
`useMyMethods(account, { refresh: true })` makes the server ask the provider for it.
`pay`, `use_credit`, `approve_charge` and `cancel` also send the `revision` they were
made from, so nobody pays an amount that changed since it was shown.

A payment with a saved `method` is charged at once: `redirect_url` is null, unless its
bank wants the customer to confirm, and a declined card is the error `payment_refused`.
A bank account answers `pending`, and its money comes days later. `returned` means that
the bank took it back.

`awaiting_transfer` means that a bank transfer is expected, and the customer must send it.
The payment then has a `transfer`, and so does the invoice: `url` is the provider's page
that says where to send the money, `missing_amount` what has not arrived yet, and
`waits_until` how long it is waited for. The money arrives days later, so
`useMyPayment` stops asking. Another payment ends the wait, a second transfer too. So do
not offer one while the invoice has a `transfer`.

A way that is not in `pay_with` is `over_limit`, and `can_pay_online` is false when none
is left. `useMyInvoice` is read again when the person comes back to the tab.
Opening an invoice is a view that staff can see. What the hook reads again while the invoice is
on the page is sent with `refresh` and is none. `taxes` of an invoice has a row for each tax, `tax_notes`
sentences to print, and `refunds` what was sent back of its online payments. When
`next_invoice.plus_tax` of `useMyOverview` is true, tax can come on top of the estimate.

`useMyAutopay` has the words to agree to, and their `version`. Send that `version`
back with the yes: `values: { account, enabled: true, version, max_amount }`. Its
`method` is null when there is none that works, and then a yes is `wrong_state`.
The action `print` answers with `MyPrintLink`, a page to print that opens for 15
minutes.

## The mock

It loads with the first billing request, keeps its state until the page reloads,
and follows the server's rules and order of checks. Sign in as
`showcase.operator@nativemojo.com`, who has every billing permission and also
sees the example customer pages. `billing.viewer@nativemojo.com` may only read,
and `billing.member@nativemojo.com` bills one business, Acme Corp.

| To see | Look for |
|---|---|
| Paid, part paid, overdue, written off, void, draft | Invoices of Acme Corp |
| Money on its way | The `processing` invoice, and its `submitted` attempt |
| A payment that bounced | The `returned` payment, and its invoice that is open again |
| Credited in full, and in part | Invoices of Acme Corp Engineering |
| Tax on a bill | "Door controller" of Acme Corp. "Sensor kit" of Acme Corp Engineering also has a line without tax and a credit note |
| No tax because of an exemption, or because the customer accounts for it | Other new bills of Acme Corp, and "Second seat" of Showcase Operator |
| Drafts whose tax is not worked out, has a warning, or needs an address | "Spare keys", "Camera for Reno" and "Camera for Austin" of Acme Corp Engineering |
| Tax service down | `issue` the $730.00 draft: `tax_unavailable` |
| Exemptions: ends soon, without an end, over, turned off | Acme Corp (two), Acme Corp Engineering, Globex |
| A tax number to confirm, and one that is | Acme Corp Japan, and Showcase Operator |
| A sale that the tax service refused, and one that waits | Tax records with `status` `failed` and `waiting` |
| A bank transfer that arrived in part | "Rack and cabling" of Acme Corp Engineering, and its attempt |
| A bank transfer that pays no bill | Showcase Operator: `use_transfer` on one of their bills |
| Refunds in every state | `RefundModel`. The one with `source` `provider` left a `shortfall_amount` |
| The bank took money back, only asks, lost, won | `DisputeModel`: "Door sensors", "Cable set", "Gate motor" and the $400.00 card payment |
| A returned transfer of an unknown payment | The dispute without a payment, of Globex: `set_payment` |
| A bank payment that cannot be refunded yet | "Turnstile" of Globex: `hold_until` |
| Payouts that add up, do not, are not listed, or are on their way | `PayoutModel` by `contents` |
| A plan change that waits | The subscription with a `scheduled_change` |
| Plans that wait, run and have ended | Subscriptions by `state`. One has an agreed price and a last day. |
| A sign-up that is not paid | The subscription with a `pay_invoice` |
| A sign-up whose first bill was cancelled | The `pending` subscription "Front desk": it has a `period_start` and no `pay_invoice` |
| A plan's bill to make again | The void invoice with `recurring_on`: `rebill` |
| An automatic charge that failed, and one that waits for the customer | Invoices with `autopay_state` `failed` and `held` |
| An email with no known result | The notice with `sent_at` null |
| Something at the provider that needs a person | The `held` attempt, and the `held` webhook |
| The books: sent, failed and no known result | Documents of the `fake` connection |
| No accounting code | Plan `pro-year`, shipping option `freight`, and some invoice lines |
| Someone to approve | The waiting $9,000.00 payment. The company's limit is $5,000.00. |
| A test account, and one in yen | Acme Corp (test), and Acme Corp Japan |

Only staff see Globex. For the customer pages of Acme Corp Engineering, sign in as
`groups.manager@nativemojo.com`, give a member of that group `view_account_billing` and
`pay_account_billing`, and sign in as that member.

There is no provider behind the mock. `pay` sends the person straight back to
`return_url`, where the payment waits for the first read and is `cleared` on the
second. A check or a demo asks for another end before it pays:

```ts
import { armMockPayment } from 'portal-mojo/client';
armMockPayment('failed');   // the next new payment: 'cleared', 'pending', 'awaiting_transfer', 'failed', 'canceled', 'returned' or 'waiting'
```

`save_method` sends the person back too, and the next
`useMyMethods(account, { refresh: true })` has one more card.

`embedded` gives a `form` once the provider has a public key, and `not_supported` before.
There is no Stripe behind it, so only a stand-in for `window.Stripe` can show it.
`transfer: true` waits for money that never arrives by itself.

It is simpler than the server in a few places: an odd cent of a shared discount
goes to the first line, every shipping option costs its flat amount, only the
single amount is compared with the approval limit and not the total of 24
hours, and a change of a plan is one step. The tax service needs no keys, knows Texas
(8.25%), Oregon (no tax) and Germany (19% VAT), and has every sale on record at once. A
refund is `submitted` at once and stays so. Nothing happens by itself: while the page is
open no plan is billed, no card is charged, no transfer arrives and no document is sent.
An automatic charge waits only when it is above the customer's own limit, and not
because it is unusual. When it differs from the server, the server is right.

An app's own mock routes for `/api/billing/` run first, so they still win.

## Checking it

`npm run verify:billing` runs one journey and compares every reply, and every
type, with a table of fields. `npm run verify:billing -- --live` runs the same
journey against a local django-mojo:

```
BILLING_LIVE_API=http://localhost:<port> BILLING_LIVE_USER=… BILLING_LIVE_PASSWORD=… \
BILLING_LIVE_GROUP=1 npm run verify:billing -- --live
```

It refuses any other host. Billing rows cannot be deleted, so use a throwaway
database. The user needs `view_billing`, `manage_billing`, `record_payments`,
`refund_payments` and `configure_billing`, held globally. The server's settings need
`BILLING_ALLOW_FAKE_PROVIDER = True` and
`MOJO_SENSITIVE_BODY_PATHS = ["/api/billing"]`, as in django-mojo's test project. Pay
links and printing also need `BASE_URL`, and emails `BILLING_EMAIL_ENABLED = True`.
Refunds, disputes and payouts are checked when the database has some: only a provider
makes them. Without these the run still passes, and its last line says what it did not
check. When a server task lands, add its number to
`LANDED` in `scripts/verify-billing.mjs`, with its steps.

`npm run verify:billing-pages` checks the [pages for customers](billing-pages.md).
