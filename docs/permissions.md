# Permissions (Phases 1 to 4)

The source of truth is `shared/access.ts` (what each role allows) and `server/access/scope.ts` (the same rules as SQL). The API enforces both on every request. The app only hides what someone cannot use.

## Scopes

- **own**: accounts whose owner is me
- **team**: accounts owned by me or by anyone below me in the reporting tree (`employees.manager_id`, any depth, through each person's linked login)
- **all**: company-wide
- **none**: the whole resource answers 403

A role with no right to a resource gets **403**. A record outside your scope answers **404**, exactly like a missing record, so its existence never leaks.

## Accounting capabilities

Six flags in `shared/access.ts` cover money. Each is enforced on the server. A role without the flag gets 403.

| Capability | Roles | What it allows | Routes |
| --- | --- | --- | --- |
| `accountingRead` | Finance staff, finance approver, leadership | Read entities, setup, periods, journals, documents, reports, chart, tax rates and posting mappings. Export invoices | `GET /api/accounting/...` |
| `journalPost` | Finance staff | Post manual journals. Create and post documents. Void a draft or approved document | `POST /journals`, `POST /documents`, `/documents/:id/post`, `/documents/:id/void` |
| `accountingClose` | Finance approver | Reverse journals, close a period, add the next period. Approve documents (not your own). Void a posted document | `/journals/:id/reverse`, `/periods`, `/periods/:id/close`, `/documents/:id/approve`, `/documents/:id/void` |
| `accountingConfig` | Finance approver | Add and edit the chart of accounts, tax rates and posting mappings | `POST` and `PUT` on `/chart`, `/tax-rates`, `/posting-mappings` |
| `receivablesRead` | Sales rep, sales manager, director, finance staff, finance approver, leadership | Invoices, payments received and balance on Customer 360. Collections on Overview. Rows follow `accountsRead` | `GET /api/receivables/accounts/:id`, Overview |
| export | Same as `accountingRead` | Invoice export as JSON or CSV. There is no separate flag | `GET /documents/export`, `/documents/:id/export` |

Notes:
- A void of a draft or approved document needs `journalPost` or `accountingClose`. A void of a posted document needs `accountingClose`.
- Documents are created and posted on synthetic sample entities only. Other entities answer 404 on create.
- Invoices and expenses need no approval. Bills, receipts and bill payments do, by someone other than the creator.
- The approver cannot post. Finance staff cannot approve, close or change settings. The two roles together can do both, but never approve their own document.

## Operations capabilities

Eleven flags in `shared/access.ts` cover Phase 4. Each is a plain boolean, enforced on the server, and roles add up. `itemsRead`, `itemsWrite` and `suppliersWrite` are used in slices 4.1a and 4.1b, and `salesRead` and `salesWrite` in slice 4.2a. The others are reserved for later slices and no route uses them yet.

| Capability | Roles | What it allows | Routes |
| --- | --- | --- | --- |
| `itemsRead` | Sales rep, sales manager, director, operations, finance staff, finance approver, leadership | List and read items | `GET /api/operations/items` |
| `itemsWrite` | Operations | Create, edit, archive and restore items | `POST`, `PATCH`, `/archive`, `/restore` on `/api/operations/items` |
| `stockWrite` | Operations | Record an issue or an adjustment of a tracked item. Stock on hand and movements are read with `itemsRead`. A receipt movement has no stock route: receiving (4.3b) writes it with `purchasingWrite` | `GET /api/operations/stock`, `GET /stock/items/:id/movements`, `POST /stock/movements` |
| `suppliersWrite` | Operations | Create and edit supplier-only accounts and their contacts, and archive them. Never customers or both-flag accounts | `/api/accounts` and `/api/contacts` |
| `salesRead` | Same roles as `itemsRead` | List and read quotes. Rows follow `accountsRead` through the quote's account (rep own, manager team, the others all). Outside the scope answers 404. Orders follow the same rule through the order's account | `GET /api/operations/quotes`, `/:id`, `GET /api/operations/sales-orders` and `/:id` |
| `salesWrite` | Sales rep, sales manager | Create a draft quote, replace its lines, send, accept, reject and cancel it. The same for orders: create a draft directly or from an accepted quote, replace its lines, confirm and cancel it. The row must also be editable through `accountsWrite` (the account's owner or team), else 403 | `POST /api/operations/quotes`, `PUT /:id`, `POST /:id/send`, `/accept`, `/reject`, `/cancel`, and `POST /api/operations/sales-orders`, `PUT /:id`, `POST /:id/confirm`, `/cancel` |
| `purchasingRead` | Operations, finance staff, finance approver, leadership, director | List and read purchase orders and their lines (every row, no account scope). Shows the Purchasing and Suppliers tabs | all |
| `purchasingWrite` | Operations | Create a draft purchase order, replace its lines, submit and cancel it. Receive goods against an approved one (a PO with anything received cannot be cancelled) | `POST /api/operations/purchase-orders/:id/receipts` and the PO routes |
| `purchasingRead` and `journalPost` | Finance staff | Make one draft bill from a goods receipt. Operations and the other readers get 403 | `POST /api/operations/receipts/:id/bill` |
| `purchasingApprove` | Finance approver, director | Approve or reject a submitted purchase order, but never one they created or submitted | all |
| `projectsRead` | Operations, finance staff, finance approver, director, leadership | List and read projects with their budget (every row, no account scope). Shows the Projects tab. Read which project a document is tagged to. Read a project's summary: the project for everyone, and the actuals only with `accountingRead` (for anyone else the actual, variance, pending and document keys do not exist, they are never zero) | `GET /api/operations/projects`, `/:id`, `/:id/summary`, `/documents/:documentId` (the project of a document, without who tagged it) |
| `projectsWrite` | Operations | Create and edit projects, change their status (a close is audited), archive and restore | `POST`, `PATCH`, `/archive`, `/restore` on `/api/operations/projects` |
| `territoryRead` | Director, finance approver, leadership | Company-wide sales reporting by territory: targets, booked sales and reporting snapshots. Counts only together with `accountsRead` `all`, so a total never covers rows the person may not read. Someone with a narrower scope sees only their own scope, labelled so. No route reads it yet (Sales Pursuits phase C); the Territory Intelligence page is gated on it. | planned: `/api/territory/*` |
| `targetsWrite` | Admin | Set sales targets and import reporting snapshots. Never reads them: reading is `territoryRead`. Snapshots never change once imported. | planned: `/api/territory/targets`, `/api/territory/snapshots` |
| `projectsRead` and `journalPost` | Finance staff | Tag an unposted bill or expense to an active project. A tag is never changed or removed. Operations and the other readers get 403 | `POST /api/operations/projects/:id/documents` |

Notes:
- Stock: a role without `itemsRead` gets 403 on the whole resource. `POST /stock/movements` needs `stockWrite` and answers 403 before the body is read. Rows are not scoped. Archived items may be issued and adjusted. A service or an item that does not track stock is refused. There is no value, price or cost field anywhere in stock.
- Items are company-wide. A role without `itemsRead` gets 403 on the whole resource, and a role without `itemsWrite` gets 403 on every write before the body is read.
- Quotes: a role without `salesRead` gets 403 on the whole resource, and a role without `salesWrite` gets 403 on every write before the body or id is read. A writer who can see a quote but not edit its account (for example a rep who is also finance) gets 403 on writes. The record carries `canEdit`. A quote needs a customer account. No tax and no cost appear on quotes.
- Purchase orders: a role without `purchasingRead` gets 403 on the whole resource. Write routes need `purchasingWrite` and approve and reject need `purchasingApprove`, each answered 403 before the body or id is read. Rows are not scoped (all). The record carries `canEdit` (the actor holds `purchasingWrite`) and `canDecide` (the actor holds `purchasingApprove`, the PO is submitted and the actor neither created nor submitted it). A creator or submitter who also holds `purchasingApprove` gets 403 with a clear message, in the service and again from a database CHECK. There is no value threshold: any approver may approve any amount. A supplier price on a line is an agreed price, not a cost.
- Receiving: `GET /purchase-orders/:id/receipts` and `GET /receipts/:id` need `purchasingRead`. `POST /purchase-orders/:id/receipts` needs `purchasingWrite` and answers 403 before the body or id is read. `POST /receipts/:id/bill` needs `purchasingRead` and `journalPost`, also answered 403 before the body is read, then 404 for a missing receipt, then 400 for a bad body. The receipt record carries `canBill` (finance staff, no bill yet). The supplier is not rechecked when goods arrive, so an archived supplier does not block receiving. The bill is a draft: someone other than its creator approves it, then it is posted, as for every bill.
- Sales orders: the same 403 and 404 rules as quotes. Turning an order into an invoice (`POST /api/operations/sales-orders/:id/invoice`) needs `journalPost` and `salesRead`, so only finance staff can do it. Sales reps, sales managers and operations get 403 before the body or id is read. The order must be in the actor's account scope (404 otherwise) but need not be editable, so a rep who is also finance staff may invoice an order they cannot edit. The record carries `canEdit` and `canInvoice`. The invoice is a draft in a sample entity and is posted and approved in Accounting by the usual rules.
- Operations manages an account only when it is supplier-only. The rule is the SQL helper `accountsManageable`, used by accounts and contacts. Deals, activities and leads still use `accountsEditable`, so operations cannot work them. The account record carries `canEdit` (as sales) and `canManage` (in the accounts module).
- A supplier-only account may be owned by an operations user. Reading follows `accountsRead`, so a rep never sees an account owned by operations.

## Sales visibility

A sales rep reads no accounting screen and no accounting API. They see invoices, payments received and balance for their own accounts on Customer 360, and collections for their own accounts on Overview. A sales manager sees the same for the team. The director sees every account. They never see bills, journals or reports.

## Matrix

| Resource and action | Employee | Sales rep | Sales manager | Director | Finance staff | Finance approver | Operations | HR | Leadership | Admin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Accounts list, detail, search, counts | 403 | own | team | all | all | all | all | 403 | all | 403 |
| Accounts create | no | own (owner is them) | team | no | no | no | supplier-only, owned by them | no | no | no |
| Accounts update | no | own | team | no | no | no | supplier-only accounts, never adding customer | no | no | no |
| Accounts archive, restore | no | own | team | no | no | no | supplier-only accounts | no | no | no |
| Accounts change owner | no | no | inside team | all | no | no | no | no | no | no |
| Contacts, deals (all actions) | follow the parent account | | | | | | | | | |
| Leads list, detail, search | 403 | own | team | all | all | all | all | 403 | all | 403 |
| Leads create, edit, archive, convert | no | own | team | no | no | no | no | no | no | no |
| Leads change owner | no | no | inside team | all | no | no | no | no | no | no |
| Activities and follow-ups | Follow the lead or account's permissions. An assignee with read access can also complete or reopen their own follow-up. | | | | | | | | | |
| Deal stages read | yes | yes | yes | yes | yes | yes | yes | yes | yes | yes |
| Deal stages add, rename, reorder, archive | no | no | yes | yes | no | no | no | no | no | yes |
| CSV import of accounts and contacts | no | no | team | no | no | no | no | no | no | all owners |
| Customer 360 | same as account detail. Deals Phase 2, orders Phase 4 | | | | | | | | | |
| Customer 360 invoices, payments received and balance (`receivablesRead`) | 403 | own | team | all | all | all | 403 | 403 | all | 403 |
| Overview collections (unpaid invoices by due date) | no | own accounts | team | all | all | all | no | no | all | no |
| Overview bills due | no | no | no | no | yes | yes | no | no | yes | no |
| Employees list, detail, search | self | self | self | self | self | self | self | all | all | all |
| Employees create, edit, set inactive | no | no | no | no | no | no | no | yes | no | no |
| Employees set manager | no | no | no | no | no | no | no | yes | no | yes |
| Employees link a login | no | no | no | no | no | no | no | no | no | yes |
| Departments read | yes | yes | yes | yes | yes | yes | yes | yes | yes | yes |
| Departments create, rename, archive | no | no | no | no | no | no | no | yes | no | no |
| Users, roles, access, password reset | no | no | no | no | no | no | no | no | no | yes, never their own |
| Audit log read | no | no | no | no | no | no | no | no | no | yes |
| Accounting periods, journals, chart of accounts, tax rates, posting mappings and reports (including aging) read | no | no | no | no | yes | yes | no | no | yes | no |
| Post manual journals | no | no | no | no | yes | no | no | no | no | no |
| Reverse journals, close a period, add the next period | no | no | no | no | no | yes | no | no | no | no |
| Documents list and detail | no | no | no | no | yes | yes | no | no | yes | no |
| Export a posted invoice (JSON or CSV, audited) | no | no | no | no | yes | yes | no | no | yes | no |
| Create and post documents (sample entities only) | no | no | no | no | yes | no | no | no | no | no |
| Approve bills, receipts and bill payments (not your own) | no | no | no | no | no | yes | no | no | no | no |
| Void a draft or approved document that was never posted | no | no | no | no | yes | yes | no | no | no | no |
| Void a posted document (reverses its journal) | no | no | no | no | no | yes | no | no | no | no |
| Chart of accounts, tax rates and posting mappings add and edit | no | no | no | no | no | yes | no | no | no | no |
| Items list and detail (`itemsRead`) | 403 | yes | yes | yes | yes | yes | yes | 403 | yes | 403 |
| Items create, edit, archive, restore (`itemsWrite`) | 403 | no | no | no | no | no | yes | 403 | no | 403 |
| Quotes list and detail (`salesRead`, rows by account scope) | 403 | own | team | all | all | all | all | 403 | all | 403 |
| Quotes create, edit draft, send, accept, reject, cancel (`salesWrite`, own or team accounts) | 403 | own | team | no | no | no | no | 403 | no | 403 |
| Orders list and detail (`salesRead`, rows by account scope) | 403 | own | team | all | all | all | all | 403 | all | 403 |
| Orders create, edit draft, confirm, cancel (`salesWrite`, own or team accounts) | 403 | own | team | no | no | no | no | 403 | no | 403 |
| Invoice an order (`journalPost` and `salesRead`) | 403 | no | no | no | yes | no | no | 403 | no | 403 |
| Purchase orders list and detail (`purchasingRead`, every row) | 403 | 403 | 403 | all | all | all | all | 403 | all | 403 |
| Purchase orders create, edit draft, submit, cancel (`purchasingWrite`) | 403 | 403 | 403 | no | no | no | all | 403 | no | 403 |
| Purchase orders approve and reject (`purchasingApprove`, never the creator or the submitter) | 403 | 403 | 403 | yes | no | yes | no | 403 | no | 403 |
| Receive goods (`purchasingWrite`) | 403 | 403 | 403 | no | no | no | yes | 403 | no | 403 |
| Receipts list and detail (`purchasingRead`, every row) | 403 | 403 | 403 | all | all | all | all | 403 | all | 403 |
| Bill a receipt (`purchasingRead` and `journalPost`) | 403 | 403 | 403 | no | yes | no | no | 403 | no | 403 |
| Stock on hand and movements (`itemsRead`) | 403 | yes | yes | yes | yes | yes | yes | 403 | yes | 403 |
| Stock issue and adjustment (`stockWrite`) | 403 | no | no | no | no | no | yes | 403 | no | 403 |
| Projects list, detail and budget (`projectsRead`, every row) | 403 | 403 | 403 | all | all | all | all | 403 | all | 403 |
| Projects create, edit, status, archive, restore (`projectsWrite`) | 403 | 403 | 403 | no | no | no | yes | 403 | no | 403 |
| Project actuals, variance, pending and tagged documents (`projectsRead` and `accountingRead`) | 403 | 403 | 403 | absent | yes | yes | absent | 403 | yes | 403 |
| Tag a bill or expense to a project (`projectsRead` and `journalPost`) | 403 | 403 | 403 | no | yes | no | no | 403 | no | 403 |
| Link a project on a draft purchase order (`purchasingWrite` and `projectsRead`) | 403 | 403 | 403 | no | no | no | yes | 403 | no | 403 |
| Leave and approvals | Phase 5. Anyone with reports approves their team; nobody approves their own | | | | | | | | | |

**Anyone with direct reports** also sees their whole reporting tree under Employees, whatever their roles.

## Rules

- **Receivables** (`receivablesRead`) has no scope of its own. Its rows follow `accountsRead`: a rep sees invoices of own accounts, a manager of the team, the others of every account. Out-of-scope accounts answer 404. Operations, HR, admin and employees have no right and get 403 (and no panel). Bills are not account data and need `accountingRead`.

- **Roles combine** by taking the widest right any of them gives. Separation-of-duty rules apply on top, whatever the mix: nobody approves a document they created.
- **Moving a contact or deal** needs edit rights on both accounts. Neither can be added to archived accounts.
- **Converting a lead** needs edit rights on the lead. The new account goes to the lead's owner. Adding to an existing account needs edit rights on that account.
- **Assigning a follow-up** is only allowed to someone who can see its lead or account.
- **CSV import** never goes past the importer's import scope. Admins can import for any owner but still cannot read accounts afterwards. A sales manager's duplicate check only looks inside their team, so it never reveals other teams' accounts.
- **Changing an owner** needs the new owner to be active, to hold a sales role or director, and to sit inside your reassign scope.
- **Admins** cannot change their own roles or access, and the last active admin cannot be removed.
- **Permissions are read from the database on every request.** A role change applies on the next request. Turning off access ends every session at once.
- **Fields shown** follow the same split: the login linked to an employee is only returned to HR, admins and the person themselves.
- **Invoice export** needs `accountingRead`, like the documents API. Every export, single or batch, writes a `document.exported` audit entry in the same transaction, and a failed audit write fails the export. Party names follow the reader's CRM scope and are null outside it. The file never holds creator, approver or internal mapping ids.
- **Accounting configuration** is edited by the finance approver only (`accountingConfig`). That covers the chart of accounts, tax rates with their rounding and posting mappings. Finance staff post journals and documents but do not change the accounts, rates or mappings they post against. Reading follows `accountingRead`.
- **Posted history stays true.** An account with posted journal lines keeps its code and classification; its name can change. An unclassified account can be classified once. A tax rate or posting mapping that documents used is never edited; a change is a new row with its start date, after the latest document that used the old one.
- **Periods** are added one at a time, the calendar month after the latest one. A closed period is never reopened.
