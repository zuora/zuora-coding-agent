# Filter, sort, expand, and fields translation reference

## 1. Purpose

Agent-facing translation reference for the public Object Query REST `filter[]`, `sort[]`,
`expand[]`, and `<object>.fields[]` parameters across the five resource cards covered by the
v2-to-v1 field maps. For each card this document provides:

- Filter key mappings (v2 parameter key → public OQ field name)
- Sort key mappings (v2 key → public OQ field name, direction rule)
- Expand relation names (v2 relation name → public `expand[]` value)
- Fields namespace rules (`<object>.fields[]` conventions)
- Limitations (what v2 accepted that the public APIs do not support)

Use the anchor links (e.g. `#accounts-get`) in field-map `transform` text to point readers here
rather than reproducing the tables inline.

---

## 2. Public filter and sort grammar

### 2.1 Filter grammar

Format: `filter[]=<field>.<OP>:<value>`

Multiple `filter[]` parameters combine with AND. There is no OR operator across different fields.

| Operator | Meaning | Notes |
|---|---|---|
| EQ | Exact equal | Case-insensitive for string fields |
| NE | Not equal | Case-insensitive for string fields |
| LT | Less than | Numeric and date comparators |
| GT | Greater than | Numeric and date comparators |
| GE | Greater than or equal | Numeric and date comparators |
| LE | Less than or equal | Numeric and date comparators |
| SW | Starts with | Case-insensitive for string fields |
| IN | List of values | `<field>.IN:[value1,value2]`; case-insensitive |

Date format rules:
- Transaction date fields (invoice date, payment date): `YYYY-MM-DD` without quotes.
- Timestamp fields (`updateddate`): ISO 8601 datetime literal, e.g. `updateddate.LT:<YYYY-MM-DDTHH:MM:SSZ>`.
- Null filter: `<field>.EQ:null`.
- URL encoding: space → `%20`; IN list brackets → `%5B`, `%5D`.

Fields can only be filtered if listed under `filter[]` of the specific API operation in the API
reference.

### 2.2 Sort grammar

Format: `sort[]=<field>.asc` or `sort[]=<field>.desc`

v2 sort rules (source-observed):
- One field only. Exactly one `sort[]` value is accepted; two or more raise a 400 error.
- No related-object fields. Field names in `sort[]` are translated with the filter and sort key tables of each card; any key not in a table is passed through unchanged.
- Direction tokens: `asc` → `ASC`, `desc` → `DESC`.

### 2.3 v2 filter operators

The v2 filter grammar supports: `EQ`, `NE`, `GT`, `LT`, `SW`, `IN` (expanded to OR-of-EQ conditions at the OQ layer).

**Differences from the public grammar:**
- `GE` and `LE` operators: the public grammar documents GE and LE; v2's parser accepts
  only `EQ|NE|GT|LT|SW|IN`. Customers who used GE/LE-style comparisons in v2 may need to
  rewrite them using GT/LT or adjust their filter logic.
- `IN` operator: v2 expands IN into a series of EQ conditions combined with OR at the OQ
  GraphQL layer. The public OQ REST `IN` operator is
  documented and should be used directly.
- OR across different fields: neither v2 nor the public grammar supports OR across distinct
  fields. Make two calls and combine in code.

### 2.4 Page size and key naming

- Page size: v2 `page_size` accepts 1 to 99. The public Object Query `pageSize` also accepts 1 to 99 (default 10), so a v2 value carries over unchanged.
- Filter, sort and expand names are case-insensitive (for example `invoicedate` and `invoiceDate` are the same); the tables below show the public names as documented.

**Name rule for `fields[]` (observed on a test tenant):** the root object takes `fields[]` or `<object>.fields[]` where the object name is written without underscores or hyphens (`invoice`, `invoices`, `invoiceitem`, `invoiceitems`, `creditmemo`, `creditmemos`); an expanded relation takes its public expand name (`invoiceitems.fields[]`, `rateplans.fields[]`, `billto.fields[]`). A name the API does not know, such as a v2 name with underscores (`invoice_item.fields[]`, `subscription_plans.fields[]`, `items.fields[]`), is silently ignored and the full record is returned.

---

## 3. Card sections

---

### accounts-get

Card: `accounts.get` (GET /accounts/{account_id})
Object: `account`

#### 3.1.1 Filter keys

`accounts.get` is a get-by-key operation. The public Object Query equivalent is
`/object-query/accounts/{key}`. This operation does **not** accept `filter[]`; the account is
identified by the path key.

#### 3.1.2 Sort keys

Not applicable; `accounts.get` returns a single record and does not accept `sort[]`.

#### 3.1.3 Expand relation names

| v2 expand value | public `expand[]` value | Notes |
|---|---|---|
| `subscriptions` | `subscriptions` | Returns an array; per-parent paging is not controllable via public REST |
| `payment_methods` | `paymentmethods` | Returns an array |
| `payments` | `payments` | Returns an array |
| `billing_documents` | `invoices` | Returns the account's invoices as an array (one of three document kinds) |
| `billing_documents` | `creditmemos` | Returns the account's credit memos as an array (one of three document kinds) |
| `billing_documents` | `debitmemos` | Returns the account's debit memos as an array (one of three document kinds) |
| `bill_to` | `billto` | Returns a single contact object |
| `sold_to` | `soldto` | Returns a single contact object |
| `default_payment_method` | `defaultpaymentmethod` | Returns a single payment method object |
| `usage_records` | `usages` | Returns an array |
| `invoices` | `invoices` | Returns an array |
| `credit_memos` | `creditmemos` | Returns an array |
| `debit_memos` | `debitmemos` | Returns an array |

Nested expansions: v2 accepts paths of up to three segments. The public API documents `subscriptions.rateplans` and `subscriptions.rateplans.rateplancharges` for accounts (`subscription_plans` is `rateplans`, `subscription_items` is `rateplancharges`); other nested paths are not documented.

Names are case-insensitive. Array relations return results without per-parent paging control via public REST; for per-parent paging use Object Query GraphQL (see the graphql-parity reference).

#### 3.1.4 Fields namespace rules

Top-level object fields: use `account.fields[]=<field1>,<field2>` (or `accounts.fields[]`).
Nested expansion fields: use `<relation>.fields[]=<field1>,<field2>` after including the
`expand[]` value, e.g. `expand[]=subscriptions&subscriptions.fields[]=id,state`.

v2 field names in `<object>.fields[]` are mapped through the object metadata to public OQ field
names before the upstream GraphQL fetch is narrowed. The public `<object>.fields[]` projection
narrows only the output; it does not narrow the upstream OQ REST fetch.

Output field order is not preserved.

#### Not supported by the public APIs

- `filter[]` on `accounts.get`: the get-by-key operation identifies the account by the path key; it accepts no `filter[]`.
- `page_size` on `accounts.get`: single-record endpoint; not applicable.

---

### accounts-list

Card: `accounts.list` (GET /accounts)
Object: `account`

#### 3.2.1 Filter keys

| v2 filter key | public OQ field name | Identifier kind |
|---|---|---|
| `id` | `Id` | 32-hex record ID |
| `updated_time` | `UpdatedDate` | ISO timestamp |
| `account_number` | `AccountNumber` | string |
| `batch` | `Batch` | string |
| `balance` | `Balance` | number |
| `bill_cycle_day` | `BillCycleDay` | integer |
| `name` | `Name` | string |
| `parent_account_id` | `ParentId` | 32-hex record ID |
| `status` | `Status` | enum (see 3.2.4) |
| `crm_id` | `CrmId` | string |
| `currency` | `Currency` | string |
| `communication_profile_id` | `CommunicationProfileId` | 32-hex record ID |
| `default_payment_method_id` | `DefaultPaymentMethodId` | 32-hex record ID |
| `invoice_template_id` | `InvoiceTemplateId` | 32-hex record ID |
| `last_invoice_date` | `LastInvoiceDate` | date `YYYY-MM-DD` |
| `bill_to_id` | `BillToId` | 32-hex record ID |
| `sold_to_id` | `SoldToId` | 32-hex record ID |

No enum translation for `status`: the value is passed through unchanged.

#### 3.2.2 Sort keys

Same keys and OQ field names as the filter table above apply. One field only; direction ASC or
DESC. Related-object fields cannot be used in `sort[]`.

#### 3.2.3 Expand relation names

Same as `accounts-get` section 3.1.3.

#### 3.2.4 Fields namespace rules

Same as `accounts-get` section 3.1.4. Use `account.fields[]` or `accounts.fields[]` for the
root object; `<relation>.fields[]` for expanded objects.

#### Not supported by the public APIs

- Multi-field sort: v2 raised a 400 error for more than one `sort[]` value; the public API also
  accepts only one sort field. No GraphQL recipe covers multi-field sort; see GP-none.
- OR across different filter fields: use two calls and combine in code.
- Related-object filter keys (e.g. filtering by a subscription field from the account list):
  not supported by the public filter grammar; use Object Query GraphQL (GP-none for this case).

---

### billing_documents-list

Card: `billing_documents.list` (GET /billing_documents)
Object: `billing_document` (union of invoice, credit memo, debit memo)

#### 3.3.1 Filter keys

The `billing_documents.list` operation uses three parallel OQ REST queries (invoices,
credit-memos, debit-memos). The v2 filter keys are mapped differently per document type:

**Invoice filter and sort keys:**

| v2 filter key | public OQ field name | Notes |
|---|---|---|
| `id` | `Id` | 32-hex record ID |
| `updated_time` | `UpdatedDate` | ISO timestamp |
| `account_id` | `AccountId` | 32-hex record ID |
| `document_date` | `InvoiceDate` | date `YYYY-MM-DD` |
| `billing_document_number` | `InvoiceNumber` | string |
| `state` | `Status` | enum (see below) |
| `remaining_balance` | `Balance` | number |
| `reversed` | `Reversed` | boolean |
| `total` | `Amount` | number |
| `due_date` | `DueDate` | date `YYYY-MM-DD` |

Invoice `state` enum translation (v2 → OQ `Status`):

| v2 state value | OQ Status value |
|---|---|
| `draft` | `Draft` |
| `posted` | `Posted` |
| `open` | `Posted` |
| `canceled` | `Canceled` |
| `failed` | `Error` |

**Credit memo and debit memo filter and sort keys:**

| v2 filter key | public OQ field name | Notes |
|---|---|---|
| `id` | `Id` | 32-hex record ID |
| `updated_time` | `UpdatedDate` | ISO timestamp |
| `account_id` | `AccountId` | 32-hex record ID |
| `document_date` | `MemoDate` | date `YYYY-MM-DD` |
| `billing_document_number` | `MemoNumber` | string |
| `state` | `Status` | enum (see below) |
| `remaining_balance` | `Balance` | number |
| `reversed` | not available | The public credit and debit memo APIs have no such field: remove the filter or sort, or apply it in your code |
| `total` | `TotalAmount` | number |

Memo `state` enum translation (v2 → OQ `Status`):

| v2 state value | OQ Status value |
|---|---|
| `draft` | `Draft` |
| `open` | `Posted` |
| `uncollectible` | `Canceled` |
| `failed` | `Error` |

Apply the invoice keys to step s1 (invoices endpoint) and the memo keys to steps
s2 (credit-memos) and s3 (debit-memos) of the three-step union.

#### 3.3.2 Sort keys

Same keys as the filter tables (the invoice keys for invoices, the memo keys for memos).
One field only; direction ASC or DESC. The same sort is applied to all three OQ queries; results
across three collections are not guaranteed to be globally sorted.

#### 3.3.3 Expand relation names

| v2 expand value | public `expand[]` value | Notes |
|---|---|---|
| `items` | `invoiceitems` | Invoice step: returns the invoice items as an array |
| `items` | `creditmemoitems` | Credit memo step: returns the credit memo items as an array |
| `items` | `debitmemoitems` | Debit memo step: returns the debit memo items as an array |

Names are case-insensitive. Array relations return results without per-parent paging control via public REST; for per-parent paging use Object Query GraphQL (see the graphql-parity reference).

#### 3.3.4 Fields namespace rules

v2 accepts three overlapping fields parameter names:
- `fields[]`: top-level fields parameter (treated as the root billing document object fields)
- `billing_document.fields[]` (or `billing_documents.fields[]`): explicit billing document
  fields
- `billing_document_item.fields[]` (or `billing_document_items.fields[]`): fields for line
  items when `items` is expanded

Use `invoice.fields[]` / `creditmemo.fields[]` / `debitmemo.fields[]` on the respective OQ
REST steps. For expanded items use `invoiceitems.fields[]`, `creditmemoitems.fields[]` or `debitmemoitems.fields[]` (the public expand name of the step).

Output field order is not preserved.

#### Not supported by the public APIs

- Multi-field sort: one sort field per request; global cross-collection sort is not supported.
- OR across different filter fields: use two calls and combine in code.
- Per-parent item paging: array relations return without per-parent paging control via public
  REST; use Object Query GraphQL (GP-1/GP-2 for invoice items).

---

### invoice_items-list

Card: `invoice_items.list` (GET /invoice_items)
Object: `invoice_item`

#### 3.4.1 Filter keys

| v2 filter key | public OQ field name | Notes |
|---|---|---|
| `id` | `Id` | 32-hex record ID |
| `updated_time` | `UpdatedDate` | ISO timestamp |
| `subscription_id` | `SubscriptionId` | 32-hex record ID |
| `subscription_plan_id` | `RatePlanChargeId` | 32-hex record ID (maps to same field as subscription_item_id) |
| `subscription_item_id` | `RatePlanChargeId` | 32-hex record ID |
| `plan_id` | `ProductRatePlanChargeId` | 32-hex record ID (maps to same field as price_id) |
| `price_id` | `ProductRatePlanChargeId` | 32-hex record ID |
| `status` | not available | The public invoice item API has no such field: remove the filter or sort, or apply it in your code |
| `invoice_id` | `InvoiceId` | 32-hex record ID |
| `billing_document_id` | `InvoiceId` | 32-hex record ID (aliases invoice_id) |

The public invoice item list requires a filter (an unfiltered call fails with HTTP 500 "A filter is required"); v2 allowed an unfiltered list. For example, use `filter[]=invoiceid.EQ:<invoice id>`.

#### 3.4.2 Sort keys

Same keys as the invoice item filter table; one field only, direction ASC or DESC.

#### 3.4.3 Expand relation names

| v2 expand value | public `expand[]` value | Notes |
|---|---|---|
| `subscription` | `subscription` | Returns a single subscription object |
| `subscription_item` | `rateplancharge` | Returns a single rate plan charge (the subscription item) |
| `taxation_items` | `taxationitems` | Returns an array of taxation items |
| `invoice` | `invoice` | Returns a single invoice object |
| `line_item` | `orderlineitem` | Returns a single order line item |

Names are case-insensitive. Array relations return results without per-parent paging control via public REST; for per-parent paging use Object Query GraphQL (see the graphql-parity reference).

#### 3.4.4 Fields namespace rules

Use `invoiceitem.fields[]` or `invoiceitems.fields[]` for the root object. Use
`<relation>.fields[]` for expanded objects (e.g. `subscription.fields[]`).

Output field order is not preserved.

#### Not supported by the public APIs

- Multi-field sort: one sort field only.
- OR across different filter fields: use two calls and combine in code.
- Related-object filter keys: not supported by the public filter grammar.
- Per-parent paging on `taxation_items`: GP-none.

---

### invoices-get

Card: `invoices.get` (GET /invoices/{invoice_id})
Object: `invoice`

#### 3.5.1 Filter keys

`invoices.get` is a get-by-key operation. The public Object Query equivalent is
`/object-query/invoices/{key}`. This operation does **not** accept `filter[]`.

Key format: if the key is exactly 32 hexadecimal characters, it is treated as the record ID
(`Id`); otherwise it is treated as the invoice number (`InvoiceNumber`).

#### 3.5.2 Sort keys

Not applicable; `invoices.get` returns a single record and does not accept `sort[]`.

#### 3.5.3 Expand relation names

| v2 expand value | public `expand[]` value | Notes |
|---|---|---|
| `account` | `account` | Returns a single account object |
| `items` | `invoiceitems` | Returns an array of invoice items; nested paging via GP-1 |
| `bill_to` | `billtocontact` | Returns a single contact object (GP-3) |
| `sold_to` | not available | No public REST expand: the invoice REST API only offers a snapshot of the sold-to contact (`soldtocontactsnapshot`); the live contact is available through Object Query GraphQL (GP-3) |

Names are case-insensitive. Array relations return results without per-parent paging control via public REST; for per-parent paging use Object Query GraphQL (see the graphql-parity reference).

**Values of `fields[]`:** a `fields[]` value is a public field name, taken from the `target.field` of the matching response items in the route file (for example `invoiceNumber`, `dueDate`), written in the namespace below. v2 snake_case names (`invoice_number`) are not translated by the server and are silently ignored (the full record is returned), so always use the public names.

#### 3.5.4 Fields namespace rules

Use `invoice.fields[]` or `invoices.fields[]` for the root object. Use `invoiceitems.fields[]` for
expanded invoice items. The public `<object>.fields[]` narrows the output response; v2's
GraphQL path narrows the upstream fetch (GP-7 documents the difference).

Output field order is not preserved.

#### Not supported by the public APIs

- `filter[]` on `invoices.get`: single-record get-by-key; no `filter[]`.
- Per-parent nested item paging: use Object Query GraphQL (GP-1).
- Expansions beyond `account`, `items`, `bill_to`, `sold_to`: no vetted GraphQL recipe (GP-none).
- Field narrowing parity with v2 upstream fetch narrowing: GP-7.

---

### invoices-list

Card: `invoices.list` (GET /invoices)
Object: `invoice`

#### 3.6.1 Filter keys

| v2 filter key | public OQ field name | Notes |
|---|---|---|
| `id` | `Id` | 32-hex record ID |
| `updated_time` | `UpdatedDate` | ISO timestamp |
| `account_id` | `AccountId` | 32-hex record ID |
| `document_date` | `InvoiceDate` | date `YYYY-MM-DD` |
| `billing_document_number` | `InvoiceNumber` | string |
| `state` | `Status` | enum (see below) |
| `remaining_balance` | `Balance` | number |
| `reversed` | `Reversed` | boolean |
| `total` | `Amount` | number |
| `due_date` | `DueDate` | date `YYYY-MM-DD` |

Invoice `state` enum translation (v2 → OQ `Status`):

| v2 state value | OQ Status value |
|---|---|
| `draft` | `Draft` |
| `posted` | `Posted` |
| `open` | `Posted` |
| `canceled` | `Canceled` |
| `failed` | `Error` |

#### 3.6.2 Sort keys

Same keys as the invoice filter table. One field only, direction ASC or DESC. The same keys as
the filter table above apply.

#### 3.6.3 Expand relation names

Same as `invoices-get` section 3.5.3. The `items` expansion with `invoices.list` uses GP-2
for per-parent items paging.

#### 3.6.4 Fields namespace rules

Same as `invoices-get` section 3.5.4. The `page_size` parameter applies to both the root
invoice page and the nested items page when `expand[]=items` is active; this behavior is not
replicable via public OQ REST alone (GP-4).

#### Not supported by the public APIs

- Multi-field sort: one sort field only.
- OR across different filter fields: use two calls and combine in code.
- Per-parent nested item paging: use Object Query GraphQL (GP-2).
- Field narrowing parity with v2 upstream fetch narrowing: GP-7.

---

### subscriptions-get

Card: `subscriptions.get` (GET /subscriptions/{subscription_id})
Object: `subscription`

#### 3.7.1 Filter keys

`subscriptions.get` is a get-by-key operation. The public Object Query equivalent is
`/object-query/subscriptions/{key}`. This operation does **not** accept `filter[]`.

Key format: 32-hex → record ID; otherwise → subscription number (`Name`).

#### 3.7.2 Sort keys

Not applicable; `subscriptions.get` returns a single record and does not accept `sort[]`.

#### 3.7.3 Expand relation names

| v2 expand value | public `expand[]` value | Notes |
|---|---|---|
| `subscription_plans` | not an expand: call `GET /object-query/rate-plans` | The card reads the rate plans with `filter[]=subscriptionid.IN:[<subscription ids>]` and follows the cursor to the last page, so there is no `next_page` |
| `subscription_plans.plan` | not an expand: call `GET /object-query/product-rate-plans` | Collect `productRatePlanId` from the rate plans, remove duplicates, look them up with `filter[]=id.IN:[...]` (50 per call) and attach each to the rate plans that use it |
| `subscription_plans.plan.product` | `product` on the product-rate-plans call | Send `expand[]=product` on the product rate plan lookup; the product (with its custom fields) comes back whole and cannot be narrowed to chosen fields |
| `subscription_plans.subscription_items` | `rateplancharges` on the rate-plans call | Send `expand[]=rateplancharges` (and `rateplancharges.rateplanchargetiers` for tiers) on the rate-plans call |
| `subscription_plans.plan.prices` | `productrateplancharges` on the product-rate-plans call | Send `expand[]=productrateplancharges` (and `productrateplancharges.productrateplanchargetiers` for tiers) on the product rate plan lookup; the charges come back as an array (checked on a test tenant) |
| `subscription_plans.subscription` | `subscription` on the rate-plans call | Returns the subscription object on each rate plan (checked on a test tenant); usually not needed, because each rate plan already carries `subscriptionId` |
| `subscription_plans.subscription_items.price` | not an expand on the rate-plans call: call `GET /object-query/rate-plan-charges` | Send `filter[]=rateplanid.IN:[...]` and `expand[]=productrateplancharge`; the product rate plan charge (the price definition) comes back as one object on each charge (checked on a test tenant) |
| `subscription_plans.subscription_items.subscription_plan` | `rateplan` on the rate-plan-charges call | Usually not needed: the charges already come inside their rate plan. Offered on the charges call (checked on a test tenant) |
| `account` | `account` | Returns a single account object |
| `invoice_owner_account` | `invoiceowner` | Returns a single account object |
| `bill_to` | `billtocontact` | Returns a single contact object |
| `sold_to` | `soldtocontact` | Returns a single contact object |
| `invoice_items` | `invoiceitems` | Returns an array of invoice items |
| `invoice_items.taxation_items` | not an expand: call `GET /object-query/invoice-items` | Send `filter[]=subscriptionid.EQ:<id>` (or `subscriptionnumber.EQ:<number>`, or `subscriptionid.IN:[...]`) with `expand[]=taxationitems`, up to 99 per page (fall back to 50 on a 400) and follow the cursor. The public name has no underscore. Checked on a test tenant: filters, expand name and page size are accepted; that tenant had no taxed items, so the shape of the returned tax rows is not confirmed |
| `invoice_items.invoice` | `invoice` on the invoice-items call | Offered on the same call (checked on a test tenant) |
| `invoice_items.subscription` | `subscription` on the invoice-items call | Offered on the same call (checked on a test tenant) |
| `invoice_items.subscription_item` | `rateplancharge` on the invoice-items call | Offered on the same call (checked on a test tenant); the v2 subscription item is the rate plan charge |
| `invoice_items.line_item` | not available | The invoice-items call offers no line item expand (HTTP 400 on a test tenant) |
| `prepaid_balance` | not available | Not an expand in the public REST API: prepaid balances are a separate resource (`/object-query/prepaid-balances`, requires the prepaid feature); no vetted GraphQL example |
| `prepaid_balances` | not available | Not an expand in the public REST API: prepaid balances are a separate resource (`/object-query/prepaid-balances`, requires the prepaid feature); no vetted GraphQL example |

Nested expansions: on the rate-plans call the public API documents `rateplancharges` and `rateplancharges.rateplanchargetiers` (verified on a test tenant); the v2 `price` segment has no documented public equivalent.

**Repeat `expand[]`, do not join.** Send one `expand[]` parameter per value (`expand[]=account&expand[]=invoiceowner`). A comma-joined value (`expand[]=account,invoiceowner`) happens to work on a test tenant but the reference defines `expand[]` as an array, so do not rely on it. Also check each value against the table: an invalid name such as `account.soldto` returns HTTP 400 (the valid name is `soldtocontact`).

Names are case-insensitive. Array relations return results without per-parent paging control via public REST; for per-parent paging use Object Query GraphQL (see the graphql-parity reference).

#### 3.7.4 Fields namespace rules

Use `subscription.fields[]` or `subscriptions.fields[]` for the root subscription. To narrow
the rate plans send `fields[]` on the rate-plans call; use `account.fields[]` for the expanded account,
and so on.

Output field order is not preserved.

#### Not supported by the public APIs

- `filter[]` on `subscriptions.get`: single-record get-by-key; no `filter[]`.
- Per-parent paging on `subscription_plans`, `invoice_items`: GP-none / GP-1 for invoice items.
- Expansions beyond the table above: no vetted GraphQL recipe (GP-none).

---

### subscriptions-list

Card: `subscriptions.list` (GET /subscriptions)
Object: `subscription`

#### 3.8.1 Filter keys

| v2 filter key | public OQ field name | Notes |
|---|---|---|
| `id` | `Id` | 32-hex record ID |
| `account_id` | `AccountId` | 32-hex record ID |
| `contract_effective` | `ContractEffectiveDate` | date `YYYY-MM-DD` |
| `invoice_owner_account_id` | `InvoiceOwnerId` | 32-hex record ID |
| `updated_time` | `UpdatedDate` | ISO timestamp |
| `subscription_number` | `Name` | string |
| `state` | `Status` | enum (see below) |
| `start_date` | `TermStartDate` | date `YYYY-MM-DD` |
| `latest_version` | `IsLatestVersion` | boolean |
| `version` | `Version` | integer |
| `end_date` | `TermEndDate` | date `YYYY-MM-DD` |

Subscription `state` enum translation (v2 → OQ `Status`):

| v2 state value | OQ Status value |
|---|---|
| `draft` | `Draft` |
| `pending_activation` | `Pending Activation` |
| `pending_acceptance` | `Pending Acceptance` |
| `active` | `Active` |
| `expired` | `Expired` |
| `canceled` | `Cancelled` |
| `paused` | `Suspended` |

#### 3.8.2 Sort keys

Same keys as the subscription filter table. One field only, direction ASC or DESC. The same keys
as the filter table above apply.

#### 3.8.3 Expand relation names

Same as `subscriptions-get` section 3.7.3.

#### 3.8.4 Fields namespace rules

Same as `subscriptions-get` section 3.7.4.

#### Not supported by the public APIs

- Multi-field sort: one sort field only.
- OR across different filter fields: use two calls and combine in code.
- Related-object filter keys: not supported by the public filter grammar.
- Per-parent paging on nested arrays: GP-none.

---

### subscriptions-versions

Card: `subscriptions.versions` (GET /subscriptions/{subscription_id}/versions)
Object: `subscription` (all versions, identified via `subscription_id` path → filter)

#### 3.9.1 Filter keys

Same key mapping table as `subscriptions-list` section 3.8.1. The `subscription_id` path
parameter is translated to `filter[]=id.EQ:<value>` (if 32-hex) or
`filter[]=name.EQ:<value>` (otherwise) before combining with user-supplied filters.

#### 3.9.2 Sort keys

Same keys as the subscription filter table. One field only, direction ASC or DESC.

v2 returns the newest version first when no `sort[]` is sent, and the public call has no documented order without one: when the v2 call sends no sort, send `sort[]=version.desc`.

#### 3.9.3 Expand relation names

| v2 expand value | public `expand[]` value | Notes |
|---|---|---|
| `subscription_plans` | not an expand: call `GET /object-query/rate-plans` | The card reads the rate plans with `filter[]=subscriptionid.IN:[<version ids>]` and follows the cursor to the last page, so there is no `next_page` |
| `subscription_plans.plan` | not an expand: call `GET /object-query/product-rate-plans` | Collect `productRatePlanId` from the rate plans, remove duplicates, look them up with `filter[]=id.IN:[...]` (50 per call) and attach each to the rate plans that use it |
| `subscription_plans.plan.product` | `product` on the product-rate-plans call | Send `expand[]=product` on the product rate plan lookup; the product (with its custom fields) comes back whole and cannot be narrowed to chosen fields |
| `subscription_plans.subscription_items` | `rateplancharges` on the rate-plans call | Send `expand[]=rateplancharges` (and `rateplancharges.rateplanchargetiers` for tiers) on the rate-plans call |
| `subscription_plans.plan.prices` | `productrateplancharges` on the product-rate-plans call | Send `expand[]=productrateplancharges` (and `productrateplancharges.productrateplanchargetiers` for tiers) on the product rate plan lookup; the charges come back as an array (checked on a test tenant) |
| `subscription_plans.subscription` | `subscription` on the rate-plans call | Returns the subscription object on each rate plan (checked on a test tenant); usually not needed, because each rate plan already carries `subscriptionId` |
| `subscription_plans.subscription_items.price` | not an expand on the rate-plans call: call `GET /object-query/rate-plan-charges` | Send `filter[]=rateplanid.IN:[...]` and `expand[]=productrateplancharge`; the product rate plan charge (the price definition) comes back as one object on each charge (checked on a test tenant) |
| `subscription_plans.subscription_items.subscription_plan` | `rateplan` on the rate-plan-charges call | Usually not needed: the charges already come inside their rate plan. Offered on the charges call (checked on a test tenant) |
| `account` | `account` | Returns the subscription's current account (`accountId`), not the creator account of the version. For the creator account fetch the account by `creatorAccountId` |
| `invoice_owner_account` | `invoiceowner` | Returns the subscription's current invoice owner account (`invoiceOwnerId`). For the creator invoice owner fetch the account by `creatorInvoiceOwnerId` |
| `bill_to` | `billtocontact` | Returns a single contact object |
| `order` | `order` | Returns the order that created the version |
| `actions` | not available | Not an expand on subscriptions (rejected with HTTP 400). Get the order that created the version with `GET /object-query/orders/{key}` (the version's `orderId`) and `expand[]=orderactions`, or use `GET /v1/orders/subscription/{subscriptionNumber}` for every order of the subscription. Order actions can be filtered only by `orderid` |
| `actions.order` | not available | `actions` is not an expand (see the `actions` row). Read the order that created the version with `GET /object-query/orders/{key}`, passing the version's `orderId` as the key |
| `actions.subscription` | not available | `actions` is not an expand (see the `actions` row). The order actions call offers `expand[]=subscription` when read with `GET /object-query/order-actions` filtered by `orderid` |
| `actions.rate_plans` | not available | `actions` is not an expand (see the `actions` row). The nearest is `orderactions.subscription.rateplans` on the orders call, which returns every rate plan of the action's subscription, not only the plans the action touched |
| `actions.rate_plans.rate_plan_charges` | not available | `actions` is not an expand (see the `actions` row). The nearest is `orderactions.subscription.rateplans.rateplancharges` on the orders call, with the same difference as the row above |

Names are case-insensitive. Array relations return results without per-parent paging control via public REST; for per-parent paging use Object Query GraphQL (see the graphql-parity reference).

#### 3.9.4 Fields namespace rules

Same as `subscriptions-list` section 3.8.4. Use `subscription.fields[]` or
`subscriptions.fields[]` for the root object (the version list returns subscription version
records through the same subscription OQ object).

Output field order is not preserved.

#### Not supported by the public APIs

- Multi-field sort: one sort field only.
- OR across different filter fields: use two calls and combine in code.
- Related-object filter keys: not supported by the public filter grammar.
- Per-parent paging on nested arrays: GP-none.

---

### orders-get

Card: `orders.get` (GET /orders/{order_id})
Object: `order`

#### 3.10.1 Filter keys

`orders.get` is a get-by-key operation. The public Object Query equivalent is
`/object-query/orders/{key}`. This operation does **not** accept `filter[]`; the order is
identified by the path key. v2 declared `filter[]` on this route but ignored it.

Key format: v2 reads a 32-character hexadecimal value as the order record id and any other value
as the order number. Whether the public `key` accepts both forms is **not confirmed**; check it in
a sandbox before relying on the order number form.

#### 3.10.2 Sort keys

Not applicable; `orders.get` returns a single record and does not accept `sort[]`.

#### 3.10.3 Expand relation names

v2 always expanded subscriptions, subscription plans, subscription items, order actions and line
items. The public get-by-key call expands nothing unless asked, so send the full set of expand
values whenever the v2 response shape is needed.

| v2 expand value | public `expand[]` value | Notes |
|---|---|---|
| `account` | `account` | Returns a single account object |
| `order_actions` | `orderactions` | Returns an array of order actions |
| `subscriptions` | `orderactions.subscription` | Returns the subscription of each order action |
| `subscriptions.subscription_plans` | `orderactions.subscription.rateplans` | Returns an array of rate plans (subscription plans) |
| `subscriptions.subscription_plans.subscription_items` | `orderactions.subscription.rateplans.rateplancharges` | Returns an array of rate plan charges (subscription items) |
| `order_actions.subscription` | `orderactions.subscription` | Same call as the `subscriptions` row (checked on a test tenant) |
| `order_actions.rate_plans` | `orderactions.subscription.rateplans` | Nearest public expand: it returns every rate plan of the action's subscription, not only the plans that action added or removed. For the plans an action touched read the order (the v1 order step of this card) |
| `order_actions.rate_plans.rate_plan_charges` | `orderactions.subscription.rateplans.rateplancharges` | Nearest public expand, with the same difference as the row above (checked on a test tenant) |
| `subscriptions.account` | not available | No expand for it on the order call (observed on a test tenant). Read the account with `GET /object-query/accounts/{key}`, passing the `accountId` of the subscription as the key |
| `subscriptions.invoice_owner_account` | not available | No expand for it on the order call (observed on a test tenant). Read the account with `GET /object-query/accounts/{key}` passing `invoiceOwnerId` of the subscription as the key |
| `subscriptions.invoice_items` | not available | No expand for it on the order call (observed on a test tenant). Read `GET /object-query/invoice-items` filtered by `subscriptionid` |
| `line_items` | `orderlineitems` | Returns an array of order line items; `orderlineitems.invoiceitems` is also offered (observed on a test tenant) |

Names are case-insensitive. Array relations return only the first page of related records, with no per-parent paging control via public REST; for per-parent paging read the related records with their own list operations (`/object-query/order-actions`, `/object-query/order-line-items`, `/object-query/rate-plans`) filtered by order id or subscription id.

#### 3.10.4 Fields namespace rules

Use `order.fields[]` or `orders.fields[]` for the root order. Use the public expand name for an
expanded relation (`orderactions.fields[]`, `account.fields[]`). A name the API does not know,
such as a v2 name with underscores, is silently ignored and the full record is returned.

The public `fields[]` projection narrows only the response output, not the upstream fetch.
Output field order is not preserved.

#### Not supported by the public APIs

- `filter[]` on `orders.get`: the get-by-key operation identifies the order by the path key; v2 ignored it too.
- `page_size` on `orders.get`: v2 ignored it; expanded related records are returned as a first page only.
- Per-parent paging on expanded arrays: use the related list operations named above.

---

### subscriptions-patch

Card: `subscriptions.patch` (PATCH /subscriptions/{subscription_id})
Object: `subscription`

`subscriptions.patch` is a write card. v2 treats the request body as one of two things: a body with only
`custom_fields`, `description`, `invoice_separately` or the `start_on` dates updates the subscription **in place**
(no new version); a body with any other key creates an **order** (and a new version). The card has one covered
variant (`custom_fields`) and three variants that are not covered yet; the agent picks the variant from the body keys
at the call site.

#### 3.11.1 Filter keys, sort keys

Not applicable: the update takes no `filter[]`, `sort[]`, `page_size` or cursor (v2 declared `filter[]` and `page_size` on the
route and ignored them).

#### 3.11.2 Body fields

| v2 body key | Public equivalent | Notes |
|---|---|---|
| `custom_fields` | `customFields` in the body of `PUT /v1/subscriptions/{subscriptionNumber}/customFields` | In place, no new version. The call takes the subscription **number**, so a caller that has only the id reads the number first (`GET /object-query/subscriptions/{key}`, field `name`). Custom field names end in `__c`. |
| `description` | none in place | `PUT /v1/subscriptions/{subscription-key}` accepts `notes` but creates a new version and carries billing options; a customer decision |
| `invoice_separately` | none in place | `PUT /v1/subscriptions/{subscription-key}` accepts `invoiceSeparately` but creates a new version and carries billing options; a customer decision |
| `start_on` (contract effective, customer acceptance, service activation) | none in place | The Orders API sets them as trigger dates of an order action: a different operation |
| `add_subscription_plans`, `remove_subscription_plans`, `replace_subscription_plans`, `update_subscription_plans` | not covered yet | v2 creates an order |
| `terms`, `account_id`, `account_number`, `invoice_owner_account_id`, `invoice_owner_account_number`, `bill_to_id`, `sold_to_id`, `payment_terms`, `billing_document_settings`, `change_reason` | not covered yet | v2 creates an order; the billing and payment keys are rejected on their own |
| `renew`, `renewals`, `pause`, `cancel`, `resume` | not covered yet | v2 creates an order |

`PUT /v1/object/subscription/{id}` (the route v2 used internally for the in-place update) is not in the published
reference and is not recommended: never propose it.

#### 3.11.3 Expand relation names, fields

Not applicable to the update. v2 read the subscription again after the update and returned it with the caller's `expand[]`
and `fields[]`; the public update returns no subscription, so send them on the `subscriptions.get` read that follows
(`then_read`), and use its tables (section `subscriptions-get`).

#### Not supported by the public APIs

- The updated subscription in the response: read it again.
- In-place update of `description`, `invoice_separately` and the `start_on` dates: see the table.
- The order variants: not covered yet.

---

## 4. General limitations (applies to all cards)

| Limitation kind | Description | Guidance |
|---|---|---|
| `grammar_limited` | v2 accepted operators (`EQ`, `NE`, `GT`, `LT`, `SW`, `IN`) that map to the public OQ grammar. The public grammar additionally documents `GE` and `LE`; those were not accepted by v2's parser. | Use the documented public operators directly. |
| `paging_not_controllable` | Array expansion results (nested `subscription_plans`, `invoice_items`, `items`, etc.) have no per-parent paging parameter via public OQ REST. | Use Object Query GraphQL; see GP-1/GP-2 for invoice items, GP-none for others. |
| `differs_from_v2` | The public OQ REST API behavior differs from v2 in documented ways. v2 `fields[]` narrows the upstream GraphQL fetch before sending; public OQ REST `fields[]` narrows the response only (GP-7). | Follow the specific row's guidance; for fetch-narrowing parity see GP-7. |
| `fields_not_available` | The public APIs do not return this value. | See the specific row's guidance for alternatives. |
| `not_supported_public` | The feature (e.g. multi-field sort, OR across distinct fields) is not supported by the public API. | For multi-field sort and OR, see GP-none. |
