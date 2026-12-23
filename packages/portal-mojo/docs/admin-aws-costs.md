# Admin AWS costs

```tsx
import {
    AWS_COSTS_ADMIN_SECTION, AWS_COSTS_MESSAGES, AwsCostsPage, useAwsCosts, useAwsStatement,
} from 'portal-mojo/admin/observability';
```

One read-only page: this month so far, the expected month end, last month, what
each AWS service costs in both months, and a statement for every finished
month. It is at `/aws-costs` standalone
and `/system/aws-costs` embedded, in Observability after CloudWatch. The page
and its menu entry need `sys.manage_aws`.

django-mojo reads the costs from AWS once a day and saves them. Opening the
page asks AWS nothing, so there is no refresh button.

## Statements

The page has three screens on its one route. The address says which:

| Search | Screen |
|---|---|
| none | The costs, with the latest three statements above "By service" |
| `costs_view=statements` | Every saved month, by year. The newest year starts open |
| `costs_month=2026-11` | One statement. With `costs_from=statements` its back button goes to the list, otherwise to the costs |

- The three keys are registered with `registerNonFilterParams`, and the links
  of the page change only them. A `costs_month` that is not a month shows "No
  statement for this month" and asks the server for nothing.
- The page stays mounted between the screens, so the years that were open stay
  open. A new screen starts at the top of whatever scrolls the page, with the
  focus on its heading.
- A statement shows AWS's `Tax` service with the totals. Services is the total
  minus tax. Amounts are added in whole millionths, never as floats. The credits
  lines show only when there are credits.
- **Print or save as PDF** opens the browser's print window. The printed sheet,
  `.aws-statement-sheet`, is a child of `body` and exists only while a loaded
  statement is on screen. Every print rule is scoped to
  `body:has(> .aws-statement-sheet)`, so no other page prints differently. The
  sheet has its own light colours for both themes. The paper size and the small
  header and footer lines are the browser's.

## Wire contract

`GET /api/aws/costs`, without parameters:

```json
{"status": true, "data": {
    "enabled": true, "available": true, "reason": null,
    "account_id": "123456789012", "currency": "USD",
    "read_at": 1798036800, "attempted_at": 1798036800, "requests_this_month": 46,
    "current": {"month": "2026-12", "cost": "1584.817021", "credits": "-45.500000", "through": "2026-12-22", "estimated": true,
        "services": [{"service": "Amazon Relational Database Service", "cost": "617.694293"}]},
    "previous": {"month": "2026-11", "cost": "2165.514094", "credits": "-120.000000", "through": "2026-11-30", "estimated": false, "services": []},
    "projection": {"cost": "2232.184500", "reason": null},
    "statements": [{"month": "2026-11", "cost": "2165.514094", "estimated": false}]
}}
```

- **Amounts are decimal strings in whole currency units, or null.** null means
  "not known". `formatAwsCost(amount, currency)` answers null for it, so that a
  caller has to choose words. It never becomes `$0.00`. A real amount under one
  cent reads "less than $0.01".
- `cost` is before credits and refunds. `credits` is their total, normally negative.
- `month` and `through` are UTC calendar dates. They are formatted without a
  `Date`, so they read the same in every time zone. `read_at` is a moment and
  shows in the reader's own time.
- `current` is null until the first good read of a new month. The page then says
  "Not read yet" and never shows last month's number in its place.
- `statements` is every saved finished month, the newest first. An older server
  does not send it, and the page then has no statements panel. An empty list
  means that nothing is saved yet.

`GET /api/aws/costs/statements/<month>`, with the month as `YYYY-MM`:

```json
{"status": true, "data": {"account_id": "123456789012", "statement": {
    "month": "2026-11", "currency": "USD", "cost": "2165.514094", "credits": "-120.000000",
    "through": "2026-11-30", "estimated": false,
    "services": [{"service": "Amazon Relational Database Service", "cost": "842.310400"}, {"service": "Tax", "cost": "164.900000"}]
}}}
```

`statement` is null for a month that is not saved. While `estimated` is true AWS
can still change the amounts, and the statement says "Not final yet".

## Reasons

`reason` says why there is no newer read, `projection.reason` why there is no
projection. `AWS_COSTS_MESSAGES` holds the words for each code, once for both.
A code that the page does not know reads as `service_error`.

| Code | When |
|---|---|
| `disabled` | `AWS_COSTS_ENABLED` is off |
| `not_read_yet` | No read yet, or none in this month |
| `credentials_unavailable` | AWS does not accept the server's key, or there is none |
| `denied` | `ce:GetCostAndUsage` or `ce:GetCostForecast` is not allowed, or Cost Explorer was never opened |
| `cost_explorer_off` | Cost Explorer is off in the account |
| `data_not_ready` | AWS has no numbers yet |
| `network_unavailable`, `service_error` | AWS could not be reached, or could not answer |
| `insufficient_history` | Projection only: under about one month of costs |

When a read fails, the last saved numbers stay with their date, and the reason
is above them. With nothing saved, only the message shows.

## Mock

The mock answers with a normal month. `setMockAwsCostsScenario(scenario, reason?)`
from `portal-mojo/client` shows any other state, and `mockAwsCostsScenarios`
lists them. `reason` is for `failed-saved`, `failed-empty` and `no-projection`.
The mock has a statement for every month back to March 2023. `no-statements`,
`older-server` and the four `statement-…` scenarios are the other states of them.

- **Showcase:** Components → AWS costs has a control for each state and reason.
- **Portal:** the page keeps an answer for five minutes, so choose the state
  before opening the page. In the console of the mock portal, with the path of
  your checkout:

  ```js
  (await import('/@fs/<checkout>/packages/portal-mojo/src/client/aws-costs-mock.ts')).setMockAwsCostsScenario('failed-saved', 'denied');
  location.hash = '#/aws-costs';
  ```

  Reload the browser tab before the next one. A reload brings the normal month back.

`npm run verify:admin-aws-costs` checks the page, the data and every mock state
in three time zones.
