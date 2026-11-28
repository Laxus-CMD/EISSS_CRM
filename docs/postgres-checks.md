# PostgreSQL checks

Tests run on in-memory PGlite by default. PGlite is single-connection, so it cannot prove anything that depends on true parallelism, row locks or separate snapshots. These tests are skipped unless `TEST_DATABASE_URL` is set (`describe.runIf(onPostgres)`, with `onPostgres` defined in `server/test/harness.ts`). They run only in the PostgreSQL CI job or by hand with `npm run test:pg`. Passing `npm run check` does not prove them.

## How to run

- **CI:** the `postgres` job in `.github/workflows/ci.yml` ("Server tests on PostgreSQL 17"). It starts a `postgres:17` service container, sets `TEST_DATABASE_URL` and runs `npm run test:pg`.
- **Locally:** start a throwaway server and run `TEST_DATABASE_URL=postgres://postgres@localhost:55432/postgres npm run test:pg`. The schema is dropped first. Use an empty database.
- The first CI run on 2026-11-28 (commit 95fc1b0) ran all 304 server tests on PostgreSQL 17 with none skipped, so the race and locking tests passed there. The local machine still has no PostgreSQL, so rerun CI after every change to locks or triggers.

## Skipped tests

34 tests in 12 files. Each block is named `on PostgreSQL` except the ledger one.

### Accounting

| File | Test | What it proves |
| --- | --- | --- |
| `server/accounting/ledger.test.ts` (`PostgreSQL transactions`) | rejects an overlapping period inserted from a stale repeatable-read snapshot | Period overlap protection fails a stale writer with a serialization error |
| | serializes posting and period close on separate connections | Posting and closing a period on two connections are serialized |
| `server/accounting/config.test.ts` | refuses a code change that raced a posting on another connection | An account's code cannot change when a posting lands at the same moment |
| `server/accounting/documents.test.ts` | a rate added while a document holds the tax lock sees that document and is refused | A new tax rate cannot be backdated behind a document being created |
| | a document created while a new rate holds the tax lock uses that rate | A document created at the same moment as a new rate uses it |
| | a mapping added while a document holds the mapping lock sees that document and is refused | Same rule for posting mappings |
| | a document created while a new mapping holds the mapping lock uses that mapping | Same rule for posting mappings, other direction |
| | numbers two concurrent invoice posts N and N+1 | Two parallel posts get numbers N and N+1 |
| `server/accounting/documents-void.test.ts` | a document created together with a new mapping on the same kind and date uses it or is refused, never misses it | The advisory lock per kind makes a race end one way or the other |
| | a document created together with a new tax rate on the same code and date uses it or is refused, never misses it | The same for tax rates |
| | a rate edit racing a document that uses the code never deadlocks | Lock order between config edits and documents has no deadlock |
| | a receipt post waits for a void of its invoice and is then refused | Document, settlement and journal lock order holds |
| | a void of an invoice waits for a receipt post and is then refused | The same, other direction |
| | two concurrent voids: one wins, an identical retry replays and a different request gets 409 | A void happens once |
| | numbers stay unique when posts and voids run together | A void never touches the number counter |

### CRM and identity

| File | Test | What it proves |
| --- | --- | --- |
| `server/core/accounts/accounts.test.ts` | lets only one of many parallel archive and edit requests win | Version check holds under parallel requests |
| `server/core/crm.test.ts` | keeps an active deal out of an archived stage under parallel writes | A deal cannot land in a stage being archived |
| | converts once under truly parallel requests | A lead converts once |
| `server/core/employees/employees.test.ts` | never lets two opposite manager changes at once build a loop | The advisory lock on manager changes works under contention |
| `server/core/users/users.test.ts` | lets only one of many truly parallel saves from the same version through | Version check holds for users |

### Operations

| File | Test | What it proves |
| --- | --- | --- |
| `server/operations/quotes.test.ts` | gives unique gapless numbers to parallel sends | Eight parallel sends take numbers N+1 to N+8 with no duplicate and no gap, because the counter upsert is the last write |
| | lets exactly one of a draft edit and a send of the same version win | The quote row lock and the FOR SHARE read of the parent in the line trigger serialize a line write against a send |
| `server/operations/orders.test.ts` | gives one invoice and one link to 5 parallel conversions with the same request ID | The order row lock serializes them: one 201 and four 200 with the same document, one audit entry |
| | gives one invoice and one link to 5 parallel conversions with different request IDs | One 201 and four 409, one document, one link |
| | makes one order from two parallel conversions of one quote | The quote row lock and `UNIQUE(quote_id)`: one 201 and one 409 |
| | gives unique gapless numbers to parallel confirms | Six parallel confirms take N+1 to N+6 |
| | keeps the invoice consistent with its pinned tax rate when a rate change races a conversion | The tax lock in `createDocument` makes the invoice use the rate it pinned, whichever side wins |
| | keeps the invoice consistent with its pinned mapping when a mapping change races a conversion | The mapping lock in `createDocument` does the same for the posting mapping |
| `server/operations/purchasing.test.ts` | gives unique gapless numbers to parallel submits | Eight parallel submits take numbers N+1 to N+8 with no duplicate and no gap, because the counter upsert is the last write |
| | lets exactly one of a draft edit and a submit of the same version win | The PO row lock and the FOR SHARE read of the parent in the line trigger serialize a line write against a submit |
| | lets exactly one of an approve and a cancel of the same PO win, and the approver is never the creator | Both lock the PO row FOR UPDATE and check the version: one 200 and one 409, repeated four times. The CHECK on the approver holds in every outcome |
| | lets exactly one of an approve and a reject win | The same row lock: one 200 and one 409 |
| `server/operations/suppliers.test.ts` | refuses a contact added to a supplier-only account that a concurrent edit made a customer | A contact add or move takes the account row FOR SHARE, so a flag flip cannot slip through the edit check |

### Stock

| File | Test | What it proves |
| --- | --- | --- |
| `server/operations/stock.test.ts` | never lets parallel issues drive stock below zero | Ten parallel issues of 1 unit against 5 on hand: five succeed, five get 409, on hand ends at 0. The per-item advisory lock serializes the sum and the insert |
| | runs a receive and an adjustment over two items in opposite order without deadlock | `recordReceiptMovements` and the adjust path both take the stock lock of both items in hash order, then write in opposite order, six rounds, no deadlock error and exact totals |
| | serializes two parallel direct inserts on the trigger lock alone | Two raw SQL issues of 600 against 1000 on hand: one succeeds, one gets Not enough stock, no service lock involved |
| | lets a direct insert and an item edit of the unit race without deadlock | A raw insert (advisory lock, then item row FOR SHARE) and an item edit of the unit (advisory lock, then row FOR UPDATE) share one lock order: no deadlock, and an item with a movement never ends with a changed unit |
| | lets a first movement and a tracks_stock change race to one consistent outcome | The movement insert reads the item FOR SHARE and the item update locks it, so exactly one wins and an item with a movement never ends with tracking off |

### Receiving

| File | Test | What it proves |
| --- | --- | --- |
| `server/operations/receiving.test.ts` | never lets parallel receipts pass the ordered quantity | Seven parallel receipts of 1 against 4 ordered: four succeed, three get 409, and received ends at 4. The PO row lock and the PO line FOR UPDATE in the line trigger serialize them |
| | gives parallel receipts unique gapless numbers | Eight parallel receipts take numbers N+1 to N+8 with no duplicate and no gap, because the counter row lock is held to commit |
| | runs a receive and a stock adjustment over the same two items in opposite order without deadlock | `receiveGoods` and a hand-written adjust both take the stock lock of both items in hash order, then write in opposite order, six rounds, no deadlock error and exact on hand |
| | makes one bill from parallel conversions of one receipt, with the same request ID | The receipt row lock serializes them: one 201 and four 200 with the same document, one audit entry |
| | makes one bill from parallel conversions of one receipt, with different request IDs | One 201 and four 409, one document |
| | lets exactly one of a receive and a cancel of an approved PO win | Both lock the PO row FOR UPDATE: a cancel with a receipt is refused, or a receive on a cancelled PO is refused, never both, repeated four times |

Approve of a PO racing a receive does not apply: only an approved PO can be received and nothing un-approves it.

### Projects and tagging

| File | Test | What it proves |
| --- | --- | --- |
| `server/operations/projects.test.ts` | lets a tag racing a post of the same draft land only before the post | The tag holds the document FOR UPDATE (accounting's `readDocument`) and the post takes the same lock. Six rounds: the post always succeeds, and a tag is either written while the document was a draft (201) or refused with 409 because the post won first. A tag never sits on a document that was posted before it |
| | lets a raw tag insert racing a post: the post waits | A direct SQL insert into `project_documents` takes the document FOR SHARE in the trigger, so the post waits for it. The post always succeeds and the tag exists only if the insert committed first |
| | lets parallel tags of one document to two projects have one winner | Both lock the document FOR UPDATE, so they queue. One 201, one 409, one row, five rounds |
| | lets a project close racing a tag have one order | The close locks the project FOR UPDATE, the tag locks it FOR UPDATE after the document lock. Either the tag lands before the close (201, one row) or it is refused (409, no row). The project always ends closed. Six rounds |
| | lets exactly one of two parallel tags win at the cap | With 4999 tags in place, two parallel tags of new documents: the project row lock FOR UPDATE makes counting and inserting atomic, so one 201, one 409, and the project ends at exactly 5000 |
| | lets a PO link racing a project close have one order | The PO insert trigger reads the project FOR SHARE, so a link is either written before the close or refused with 400. Four rounds |

## Not covered by any test yet

- Revoking UPDATE and DELETE on `audit_log` from the app role. It needs a separate app role, set up at deploy.
- Migration from a populated Phase 2 database to the Phase 3 schema (migrations 005 to 010). The tests build the schema from empty.
- Customer 360 reads that run several statements, each with its own snapshot. The shift of one row between statements is accepted in [decisions.md](decisions.md) and not tested under load.
- Aging, Customer 360 and Overview query plans with many documents. Migration 010 adds an index, with no plan test.
- Pooling, timeouts, TLS, collation and ILIKE on the production host. See [backend.md](backend.md).

The first rows of the general PGlite and PostgreSQL comparison are in [backend.md](backend.md#postgresql-versus-pglite).
