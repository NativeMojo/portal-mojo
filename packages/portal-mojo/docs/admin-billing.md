# Staff billing pages

Ready-made pages for people who send bills and follow them up: invoices,
customers, subscriptions, payments, approvals, plans, discounts, shipping,
accounting and setup. They use the models and hooks of [Billing](billing.md). The rules are on django-mojo's own page,
`docs/web_developer/billing/README.md`.

A project that sends no bills leaves them out: they are not in `ADMIN_SECTIONS`,
and the ready-made Admin has no Billing menu.

## Add them to global Admin

```tsx
import { ADMIN_SECTIONS } from 'portal-mojo/admin/registry';
import { adminSectionRoutes, adminSectionsMenu } from 'portal-mojo/admin/core';
import { BILLING_ADMIN_SECTION } from 'portal-mojo/admin/billing';

const sections = [...ADMIN_SECTIONS, BILLING_ADMIN_SECTION];
const routes = adminSectionRoutes(sections, { mount: '/system' });
const menu = adminSectionsMenu(sections, { mount: '/system', grouped: true });
```

The pages are at `/system/billing`, in a menu group of their own. They show every
business, and only a permission held globally opens them.

## Add them to one business's portal

```tsx
import { billingPortalPages } from 'portal-mojo/admin/billing';

const billing: PersonaSection = {
    id: 'billing', label: 'Billing', icon: 'bi-receipt', basePath: 'billing',
    groupScoped: true, personas: ['owner'],
    permissions: ['view_billing', 'manage_billing', 'record_payments', 'refund_payments', 'approve_money'],
    children: billingPortalPages({ basePath: '/billing' }),
};
```

See [personas](personas.md) for the section. The pages need a `GroupProvider`
above them, and work for its active group. `basePath` is where they are mounted, so
that a link from one page to the next is right. A permission of the person's
membership in that group is enough.

- Every list asks for that group, and a new record is made in it. Dialogs keep
  it too, also when the app's shell draws them outside the pages.
- A business sees its own accounts. Accounts of the groups below it are not in
  the list: switch to such a group to see them.
- Companies, plans, shipping options and payment providers belong to everybody. So
  Shipping, Accounting, Setup and the Plans tab are not there. A bill still offers
  the shipping options that fit its customer, and a subscription the plans. A
  payout has the money of everybody, so Payments has no Payouts tab there.

A page can also be given to a business that uses no personas: each entry has
`path`, `label`, `icon`, `permissions` and `element`. Guard it with `Guarded`, and
put `RequiresGroup` inside it: without an active group the pages are about every
business that the person may see.

## The pages

| Page | Path | One business | Opens with one of |
|---|---|---|---|
| Overview | (empty) | yes | `view_billing`, `manage_billing`, `record_payments` |
| Invoices | `invoices` | yes | the same |
| Accounts | `accounts` | yes | the same |
| Payments | `payments` | yes | the same, or `refund_payments` |
| Approvals | `approvals` | yes | the same, or `refund_payments` or `approve_money` |
| Subscriptions | `subscriptions` | yes | `view_billing`, `manage_billing` |
| Plans and discounts | `plans` | yes | `view_billing`, `manage_billing` |
| Shipping | `shipping` | no | `view_billing`, `manage_billing` |
| Follow-up | `follow-up` | yes | `view_billing`, `manage_billing`, `record_payments` |
| Accounting | `accounting` | no | `view_billing`, `manage_billing`, `configure_billing` |
| Setup | `setup` | no | the same |

In global Admin each name is a `sys.` name. With only `configure_billing`, Accounting
has just its Connection tab. The Payouts tab of Payments needs `view_billing` or
`manage_billing`, globally.

**A button follows its own permission.**

| To | A person needs |
|---|---|
| Write, issue, send, credit, void or write off a bill, work out its tax again, make or stop its links, use a bank transfer for it, change accounts, discounts and charges, and start, change or end a subscription | `manage_billing` |
| Confirm a customer's tax number, add or change a tax exemption, and send a failed tax record again | `manage_billing` |
| Change plans, their prices and shipping options, and try a failed accounting document again | `manage_billing`, globally |
| Record a payment, give credit, return a payment, choose the payment of a returned transfer | `record_payments` |
| Send money of an online payment back | `refund_payments` |
| Approve or reject | `approve_money` |
| Change companies, with their online payments and tax, payment providers and accounting connections, and enter keys | `configure_billing`, globally |

A member's `admin` flag counts as every permission in the browser. The server does
not open billing with it. Such a person sees the pages and gets a refusal, so
give a member the billing permissions by name.

**New account** asks who pays. In a business's portal that is the active group. In
global Admin a person picks a group or a person by name, which also needs
`view_groups` or `view_users`. Without either there is no button. When there is
more than one active company, a member cannot choose between them. Then someone who
sees them all has to add the account.

## What the figures count

Every figure on the overview is a sum or a count from the server, and opens the
list it was made from.

- There is one figure for each currency. They are never added together.
- Test accounts are left out of the amounts and of every count of bills.
  Approvals, online tries, emails, webhooks, tax records and payment providers are
  counted with them, and say so.
- Credit that was given is not money received. Money that went back later still counts
  as received.
- These are there only while there are some: disputes to answer, returns without a
  payment, customers with money that pays no bill, and bills that wait for tax. In
  global Admin also tax records that failed, and payment providers without an answer
  for two days.
- "Today" is the day where the person is.

## Making a bill

The totals on screen are the server's. While someone types, the form asks what
the bill would cost, and "Create draft" stays off until that answer is there. It
then sends the same values, so the draft has the total that was shown.

Once a bill is issued its lines and amounts never change. What is wrong with it is
put right with a credit note, or by voiding it.

## Tax

A bill has a row for each tax, and each line without tax says why. What a draft still
needs is in a panel of its own:

| The draft says | Means |
|---|---|
| No tax was added | The company adds none |
| The tax is not worked out yet | It is done when someone issues the bill. When that changes the total, the form shows the new one and asks again |
| Waits for its tax | The tax service gives no answer, or is not set up. Billing asks again by itself. |
| The tax needs a correction | It says what: an address, a tax number or a tax category. Correct that, then "Try again" |
| Part of this bill has no tax, because of where it goes | The company has no registration or rate there. It can be issued all the same |

A draft that waits or needs a correction has no "Issue invoice": the server refuses it.
A bill that is issued never changes. The preset "No tax there" on Invoices lists the
issued bills that went to a place without a registration or a rate.

**A tax category** says what is sold. A line, a waiting charge, a plan and a shipping
option can have one: a code from Stripe's list, or a word from the company's own rates.
`nontaxable` is for no tax. Without one a line has the usual one of the company. Shipping
does not take that one.

**A tax number** of a customer is printed on their bills. It changes the tax only once
someone has looked it up and chosen "Confirm tax number". A new number must be confirmed
again. Accounts lists the others under "Tax number to confirm".

**A tax exemption** is a customer who pays no tax in one country, or in a part of one. It
is in the record of the account, with its days and the number of the certificate. It
counts for bills issued between the two days.

## Set up online payments and tax

All of it is at Setup, in this order. What to do at Stripe, and the server's settings, are
on django-mojo's own pages, `docs/django_developer/billing/providers.md` and `README.md`
beside it.

1. **Providers**: add Stripe, once for test accounts and once for real customers. Its
   record has the webhook address to enter at Stripe.
2. **Set keys**: the secret key, and the signing secret that Stripe shows once the webhook
   address is entered there. The *Publishable key* is optional: with it customers pay inside
   the portal's own page. Enter it only when that page is ready for it, see
   [The payment form in the page](billing-pages.md#the-payment-form-in-the-page). To take
   it away again, empty the field.
3. **Companies**, "Edit": the addresses of the project's pages that customers go back to
   after paying. Nobody can pay online without one.
4. **Companies**, "Online payments": up to which bill a card or a bank debit is offered,
   from which a bank transfer, and how long shipping and a bill wait for the bank.
5. **Companies**, "Tax": who works it out. *Our own rates* need a row for each place.
   *Stripe Tax* needs the head office and the registrations at Stripe, the keys of step 2,
   and a usual tax category. A company that is paid another way can switch Stripe off under
   Providers: its keys still work for the tax. Also type the company's own tax numbers,
   which are printed on every bill.
6. Make a draft for a customer in each place, and look at its tax before the first real
   bill.

A provider says when billing last checked it. When a provider that is on has not answered
for two days, its record says so: look at its keys.

## Money that came in online

Payments has a tab for each: what was received, online tries, refunds, disputes and
returns, and payouts.

**A refund** starts at the payment, which says how much can go back. That is money
that no bill uses. For a bill that was paid, first make a credit note: what it frees
becomes credit, and then "Refund" is there. Nobody can stop a refund. Money from a
bank account can go back only when the bank can no longer take it back itself. When
nothing can go back, the payment says why.

A payment that was recorded by hand has no "Refund": send the money yourself, then choose
"Return payment". Until then it is credit that the customer can spend. It returns the
whole payment, so record the part that you keep again.

| A refund | Means |
|---|---|
| On its way | It can take some days |
| Waits for the customer | The provider asked them by email for their bank details, for up to 45 days |
| Sent | A bank can still refuse it for some weeks |
| Failed | The money is the customer's credit again. Send it again from the payment |

More can go back at the provider's own site than was left. Then the payment asks for
a credit note on its bill, and says for how much.

**A dispute** is answered on the provider's site. The record says until when, and
whether the bank holds the money. While it does, what that money paid is owed again.

**A return** is a payment that a bank took back. It is over at once. After a bank
transfer the bank may not say which payment it was. Then a person chooses it. Until
then no transfer of that customer can be used or refunded.

**A bank transfer** can arrive short. Its bill then says what is missing and until
when it waits, and has "Use what arrived". Money that pays no bill is at the provider,
and is not credit. Accounts lists these customers under "Money without a bill". Their
record has "Use it for a bill".

**A payout** is what the provider sent to the company's bank. Its record has the fees
and each payment, refund and dispute in it. The provider lists these about a day
later. One that "does not add up" or is "not listed" is not in the accounting: book it
by hand from the provider's report.

A daily check on the server compares billing with the provider. What it finds and no
page here shows is an incident in Admin, of a kind that starts with `billing:`.

## Emails and pay links

The server sends the emails: a bill when it is issued, a receipt, a payment that failed or
was taken back, and a refund once it was sent. The menu of an issued bill has three more:

- **Send again** sends the bill to every address of the account.
- **Make a pay link** shows an address and its last day, once. Whoever has it sees
  the bill and can pay it without signing in. Another one can always be made.
- **Stop its links** stops every link to the bill, also those in emails.

"Email is switched off" or "not supported" means that the server's settings do not
allow it. The Emails section of a bill lists what was sent, to whom, and the result.
"No known result" is an email that may have arrived.

The Views section of a bill lists who opened it, when, how and from where. Every opening is
a row, and nobody can change or delete one. It needs `view_billing` or `manage_billing`.

| How | Who opened it |
|---|---|
| Signed in | A customer, on their own page |
| Link | Someone with a link. It says which address the link was emailed to, and that email may have been forwarded. "Passed-on link" was sent to no address |
| Printed | Whoever asked for the page to print |
| Staff | Someone who opened the bill here |

The page of a bill counts once each time it is opened. What it reads again by itself, or after
an action, is sent with `refresh` and adds nothing. A page of your own that only needs the number
of a bill asks the list, `InvoiceModel.useList({ id })`: `useOne` counts as opening it. When the
`id` can change, look for that `id` in the rows: a list keeps the old rows until the new ones are here.

A company's logo, color and footer are at Setup, under "Look". The logo is the
`https://` address of a picture. The printed bill, the page behind a pay link and
emails use them. An issued bill keeps what it had.

## Subscriptions

A subscription puts a customer on a plan. Its bills make themselves, each for the
time ahead.

- **Starts when paid** issues the first bill at once. The subscription starts when
  that bill is paid. Nothing starts when it is voided, or not paid in three days.
- An agreed price takes the place of the plan's price. It can be changed later,
  also the reference, for what is billed after that.
- **End subscription** takes an optional last day. Without one it runs until the
  end of what was billed. Until it has ended, "Let it go on" takes that back. Ending
  gives no money back: write a credit note when that was agreed.
- Every "last day" on screen is the last day itself. The server's `ends_on` and
  `period_end` are the day after it.
- A plan's price is never changed. A new one gets a first day, and the old ones
  stay listed. How often a plan is billed is fixed once it is saved.
- **Bill it again** on the void bill of a subscription makes a new draft for the
  same periods and opens it.
- Bills of subscriptions are issued after the days that the company sets at Setup,
  or by a person when it sets none. A draft that someone changed waits for a person.
  While a company is switched off, its subscriptions are not billed.

Only the customer can turn on automatic payment, or say OK to a charge above its
limit. An account shows whether it is on, and "Stop automatic payment" turns it off.

## Follow-up

Six lists of what needs a person: overdue bills, charges that failed, charges that
wait for the customer's OK, drafts that wait for their tax, tax exemptions that end, and
emails to check. The first three have only bills that are still owed. The exemptions are
those that ended in the last 30 days or end in the next 30: ask the customer for a new
certificate. An email is there when the mail service gave no clear answer. It may have
arrived. It is not sent again by itself: its bill has "Send again".

Disputes are on Payments. They have a day to answer by.

## Accounting

What customers owe changes with every bill, credit, payment and refund. Each such change
is one document for the books. So is a payout, with its fees, once its contents add up.

- **Connection** sends the documents of one company to its accounting system, each
  one once, from a first day on. An earlier first day sends the older ones too. The
  record counts what is not there yet: waiting, without a known result, or failed.
  The only system so far is a trial one, for test accounts.
- **Documents** lists what was sent. One that failed says why, and has "Try again".
  Until it is there, the customer's later documents wait behind it. One without a
  known result is looked up and tried again by itself.
- **Missing codes** has the plans and shipping options without an accounting code,
  to fill in, and the lines of issued bills without one. An issued line keeps what
  it has: a code counts for bills made after it.
- **Spreadsheet** needs no connection. Choose a company, real or test accounts, and
  the days, at most 366. It shows what they add up to, then "Download" saves
  `accounting-<company>-<live or test>-<first day>-<last day>.csv`.
- **Tax records** lists what the tax service was told: each sale, and each correction by a
  credit note or a void bill. One that failed says why, and has "Try again". The company's
  own rates make none.

An accounting code is free text on a plan, a shipping option, a waiting charge and a
line of a bill. Customers never see it.

## When someone else must approve

Above the company's limit nothing happens yet. The form closes, says "Someone else
must approve this first. Nothing has changed yet.", and the request is on the
Approvals page. Whoever asked for it cannot approve it, but can take it back there
if they have `approve_money`. A request that was approved and could not be carried
out says why.

A form that finds a newer version of its record shows that version and waits for
another click. An edit sends only what was typed, so what someone else changed stays.

## Trying them

The showcase has them at `/billing`, over the mock. "Demo controls" switches
between global Admin and one business, and between three people:

| Sign in as | To see |
|---|---|
| `showcase.operator@nativemojo.com` | Everything |
| `billing.viewer@nativemojo.com` | Pages without buttons |
| `billing.member@nativemojo.com` | One business, Acme Corp. Global Admin is closed. |

The examples are in [Billing](billing.md#the-mock).

## Checking them

`npm run verify:admin-billing` opens the pages over the mock, both ways and as
each person. With a name it runs one part: `npm run verify:admin-billing -- invoices`.
The parts are the files in `scripts/admin-billing`.
