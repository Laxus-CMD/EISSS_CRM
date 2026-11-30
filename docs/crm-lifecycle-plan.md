# CRM record lifecycle and activity tracking: design record (ARA) and resume point (VLM)

Builds on `docs/sales-pursuits-plan.md`. Public repository: synthetic data only.

## What was asked

Lead conversion into a pursuit, one pipeline (board and table) over the same records with drag-and-drop and a keyboard and touch alternative, a chronological activity feed on each pursuit (messages, calls, meetings, follow-up tasks, system events), pursuit activity visible on the customer, and a later phase for automation and custom fields. The brief refers to reference screenshots for workflow behaviour. **None were attached to the message, so behaviour below follows the brief's text only.** If the screenshots show something different, say so before phase L3.

## ARA: how the CRM stores these records today (read from the code)

| Thing | Where | Facts that matter |
|---|---|---|
| Lead | `leads` (migration 004) | A standalone record with its own owner, status `new / working / converted / disqualified`, and `converted_at`, `converted_account_id`, `converted_contact_id`, `converted_deal_id`. **No `converted_by`.** No region. No customer PO. |
| Account | `accounts` | Row scope hangs off the owner. `region_id` (migration 019) gives territory. |
| Contact | `contacts` | Belongs to one account. |
| Deal (the pursuit) | `deals` | One row per pursuit: owner, stage, amount, `source_lead_id`, winnability. The tracker, board, table, thread and dashboards all read this table. |
| Stages | `deal_stages` | Live names are still Qualify, Proposal, Negotiation (open), Won, Lost. Migration 020 prepared the mapping but the rename waits on decision D1. |
| Activities | `activities` | Call, email, meeting, note, task. A task is an activity with `due_on`; `done_at` closes it. Belongs to a lead **or** an account (a database CHECK), optionally with a contact and deal on that account. Already has an assignee, versioning, archive, audit. |
| Thread | `pursuit_thread` | Append-only: `post` and `stage_change`, the latter written by a database trigger. |
| Conversion today | `convertLead` in `server/core/leads/service.ts` | **Already atomic**: it claims the lead by version, creates or reuses the account, optionally creates a contact and a deal (with `source_lead_id`), marks the lead converted, audits. A second convert from the same version gets a 409 and creates nothing. |

### Gaps against the brief

1. Conversion cannot pick an **existing contact**; it can only create one from the lead.
2. A retry after a lost response gets a 409 and never learns what the first call created. Safe against duplicates, not safe to retry.
3. The converter and time are only in the audit log, not on the lead.
4. Conversion cannot set the **region** of a new account, so a converted pursuit has no territory until someone edits the account.
5. A lead's activities stay on the lead (the CHECK forbids both a lead and an account). After conversion they would not appear with the pursuit.
6. Stage moves go through `PATCH /deals/:id` with no way to ask "would this move be allowed?" and no rule for entering PO.
7. The thread and activities are two separate stores, so there is no single chronological feed, and follow-up tasks cannot be created from the pursuit.
8. Activity on a customer record does not show pursuit activity.

## ARA decisions

1. **Sales Lead is a stage on the pursuit (the deal). The standalone `leads` table stays as the intake record for unqualified contacts**, and conversion is the only way a lead becomes a pursuit. This keeps one source of truth: once converted, the deal and its stage are the active record and the lead is frozen history (this is already how `convertLead` treats it). A pursuit can also be created directly in Sales Lead without a lead.
2. **Conversion** stays one transaction and is extended, not rewritten: choose an existing account or create one (needs `accountsWrite`; the same permission check `createAccount` already makes), choose an existing contact on that account or create one or none, optionally set the region of a new account, create the pursuit in the Sales Lead stage with the lead's owner. A new `converted_by` column records who. Retries: the request carries a client-generated `requestId`, stored on the lead; a repeat with the same id after success returns the original result (200) and creates nothing; a different id on a converted lead is a 409. Row-version claiming stays for concurrent different requests.
3. **History through conversion:** nothing is moved or rewritten. The pursuit's feed reads its own activities and thread **plus the activities of its `source_lead_id`**, shown in order with their original actors and times. A conversion event is written to the thread (a new `system` entry kind) so the feed says who converted and when.
4. **Activity feed = a read model over existing stores, not a third store.** Kinds: `post` and `stage_change` (thread), `system` (conversion, quote link, order link; written by the service in the transaction that makes the link), and the five activity kinds from `activities`. Tasks are activities with `kind = 'task'`: they keep their assignee, due date and done state, and they are the follow-ups the territory dashboard already counts, so there is one definition of overdue and upcoming. Follow-ups created from a pursuit set `deal_id`; the feed shows them with an open or done state.
5. **Visibility:** the feed obeys the pursuit's account row rule (as the thread does). A customer record shows the activity of its pursuits only when the viewer can read the underlying pursuit, which, since pursuits follow the account, is the same test as reading the account; messages and system events from the thread are shown on the customer only to people with `salesRead` (the same withholding rule the pursuit detail uses for quotes and orders).
6. **Stage moves:** one server entry, `POST /api/pursuits/:id/move` with `{ toStageId, version }`, runs the validation and then the existing deal update (so the database trigger still logs it). Drag-and-drop and the keyboard or touch "Move to" control both call it. A rejection returns a reason the user can act on and the board restores the prior stage. `PATCH /deals/:id` with a stage change is made to go through the same validator so nobody can bypass it.
7. **Entering PO:** the rule is configurable data (`classification_config` key `po_stage_requirements`), enforced by the same validator. Until the owner approves requirements (D7) the shipped default is **no extra requirement**, and the board says so. Whatever is approved, **quota credit never comes from the stage**: it comes only from the confirmed sales order and its customer PO date (migration 021 view `sales_booked`). A pursuit in PO with no confirmed order is estimated pipeline.
8. **Later phase (not built):** automation rules, admin-defined custom fields and configurable layouts. Built now only as the groundwork the brief names: built-in stage history, the audit log and the feed's `system` events. No rule engine, no custom-field tables.

## Subphases

- **L1, lifecycle server:** migration 024 (`leads.converted_by`, `leads.convert_request_id`, thread kind `system`, stage rename mapping behind D1 only if approved), the extended conversion with replay, the move validator and route, `deal` PATCH routed through it. CRA, then commit.
- **L2, feed server:** `GET /api/pursuits/:id/feed`, task creation from the pursuit, customer-side pursuit activity, the dashboard follow-up check against the same tasks. CRA, then commit.
- **L3, screens:** conversion dialog, drag-and-drop with a rejection that restores and explains, keyboard and touch move control, the feed with composer (message, call, meeting, task), customer panel, demo parity. CRA, then commit.

## Decisions for the owner (new, beyond D1 to D8)

- **L-1:** What must be true before a pursuit may enter PO (customer PO number, date, amount, document)? Default shipped: nothing extra.
- **L-2:** Who may convert a lead and who may create an account during conversion? Default: whoever edits the lead; creating an account needs `accountsWrite`.
- **L-3:** Should a stage move backwards (for example PO back to RFQ) be allowed, and for whom? Default: allowed for whoever edits the account, logged.
- **L-4:** Do Won and Lost remain separate closing stages after PO? (Ties to D1.)
- **L-5:** The reference screenshots.

## CRA focus (what the reviewer must verify)

Conversion retries (same request id replays, different id conflicts, concurrent requests create one pursuit), permission checks (account create, contact on another account, a lead the actor cannot edit), rejected stage moves (state unchanged, reason returned, no thread entry), activity visibility (lead history appears only for people who can read the lead or the account, customer view respects `salesRead`), follow-up accuracy (the dashboard's overdue and upcoming equal the open tasks in the feed).

## Progress and resume point

- ARA design recorded (this file).
- **L1 (lifecycle server): built, reviewed, committed.** Migration 024; conversion now replays the same request for the same person (one pursuit even in parallel), refuses a request id reused on another lead, can link an existing contact and set the region of a new account, records converter and time, and writes a system entry in the thread; one stage-entry validator (`server/core/deals/moves.ts`) used by `POST /api/pursuits/:id/move`, the plain deal update and deal creation, so a pursuit cannot be created straight into PO either. Review: pass with warnings; both blocking items fixed. Verified one worker: typecheck, lint, 41 server files, 674 tests, all exit 0.
- **Carried to L2/L3:** possible-match step for duplicate accounts and contacts; the board must treat a 422 as revert and explain; render system entries; show who converted; inactive-owner message on convert; lead activities on the account when no pursuit is made; no endpoint yet writes `po_requirements`; a malformed rule fails open.
- **Owner decisions added by review:** may disqualified leads convert; does a draft order satisfy the PO requirement (today any non-cancelled order with a customer PO number and date does); should a malformed rule fail closed; is the PO rule entry-only.
- **L2 (feed server): built, reviewed, committed.** `GET /pursuits/:id/feed`, `POST /pursuits/:id/activities`, `GET /pursuits/feed?account=`; tasks are the activities the territory dashboard counts; a lead's own follow-ups show as history, not as tasks; sample records are left out. Review: pass with warnings, fixes in.
- **L3 (screens): built, reviewed, committed.** Board drag and drop and the "Move to" control share one route; a refused move leaves the card, says why in an alert, and is not recorded as a failed save; a pursuit with a move on its way cannot be moved again. The pursuit feed with a composer (message, call, meeting, email, note, follow-up task with a due date) and Mark done. The convert dialog sends one request id per attempt, picks a region for a new account and an existing contact, and opens the new pursuit. A "Pursuit activity" card on the customer page. Demo feed endpoints (the demo stays read-only). Review: pass with warnings; fixed: second-move guard, failed writes refresh the feed, refusals not tracked as failed saves, drop onto a filtered-out column ignored, Convert waits for the contact list, calls and meetings no longer take a due date (only tasks do, so a logged call never becomes an open task). Verified one worker: typecheck, lint, frontend 30 files / 483 tests, server 42 files / 682 tests, both builds, figure scan.
- **Carried forward:** quote and order link events are not yet written to the feed (only conversion is); possible-match step for duplicate accounts and contacts; a pursuit with more than 300 activities shows a capped feed; the customer feed runs several queries per deal (measure, then batch); the detail still loads the thread it no longer shows; no demo tasks; a conflict (409) on a move says to try again but the board is not re-read until reload completes; Postgres-backed tests never run; feed times use the browser time zone.
- **Not built, by design (later phase):** automation rules, admin-defined custom fields, configurable layouts. Groundwork present: stage history, audit log, system events in the feed.
- **Resume point:** the lifecycle brief is built through L3. Next, if wanted: write link events for quotes and orders, the possible-match step, a feed measurement at scale, and re-check the screens against the reference screenshots once they are supplied. The owner decisions listed above and D1 to D8 still gate PO entry rules and live reporting.
