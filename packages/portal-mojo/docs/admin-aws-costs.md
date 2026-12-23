# Admin AWS costs

```tsx
import {
    AWS_COSTS_ADMIN_SECTION, AWS_COSTS_MESSAGES, AwsCostsPage, useAwsCosts,
} from 'portal-mojo/admin/observability';
```

One read-only page: this month so far, the expected month end, last month, and
what each AWS service costs in both months. It is at `/aws-costs` standalone
and `/system/aws-costs` embedded, in Observability after CloudWatch. The page
and its menu entry need `sys.manage_aws`.

django-mojo reads the costs from AWS once a day and saves them. Opening the
page asks AWS nothing, so there is no refresh button.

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
    "projection": {"cost": "2232.184500", "reason": null}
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
