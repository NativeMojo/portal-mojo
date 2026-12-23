# Staff billing pages

Ready-made pages for people who send bills and follow them up: invoices,
customers, payments, approvals, discounts, shipping and setup. They use the
models and hooks of [Billing](billing.md). The rules are on django-mojo's own page,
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
    permissions: ['view_billing', 'manage_billing', 'record_payments', 'approve_money'],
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
- Companies, shipping options and payment providers belong to everybody. So
  Shipping, Accounting and Setup are not there. A bill still offers the shipping
  options that fit its customer.
- "Received in 30 days" is not on the overview until the server can leave out test
  accounts for a member (#14834).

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
| Payments | `payments` | yes | the same |
| Approvals | `approvals` | yes | the same, or `approve_money` |
| Subscriptions (#14834) | `subscriptions` | yes | `view_billing`, `manage_billing` |
| Plans and discounts | `plans` | yes | `view_billing`, `manage_billing` |
| Shipping | `shipping` | no | `view_billing`, `manage_billing` |
| Follow-up | `follow-up` | yes | `view_billing`, `manage_billing`, `record_payments` |
| Accounting (#14838) | `accounting` | no | `view_billing`, `manage_billing`, `configure_billing` |
| Setup | `setup` | no | the same |

In global Admin each name is a `sys.` name. A page marked with a task number has
only its title so far.

**A button follows its own permission.**

| To | A person needs |
|---|---|
| Write, issue, credit, void or write off a bill, and change accounts, discounts and charges | `manage_billing` |
| Record a payment, give credit, return a payment | `record_payments` |
| Approve or reject | `approve_money` |
| Change companies and payment providers, and enter keys | `configure_billing`, globally |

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
- Test accounts are left out of the amounts, the drafts and the overdue bills.
  Approvals, online tries and webhooks do not say whether they are a test, so
  those three counts include them, and say so.
- Credit that was given is not money received.
- "Today" is the day where the person is.

## Making a bill

The totals on screen are the server's. While someone types, the form asks what
the bill would cost, and "Create draft" stays off until that answer is there. It
then sends the same values, so the draft has the total that was shown.

Once a bill is issued its lines and amounts never change. What is wrong with it is
put right with a credit note, or by voiding it.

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
