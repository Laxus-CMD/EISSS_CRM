# Decisions

Format: date, decision, reason. Add new entries at the bottom. Accounting changes will also get their own changelog from Phase 3.

| Date | Decision | Reason |
| --- | --- | --- |
| 2026-11-27 | Stack, UI tokens and server patterns follow College Hub (commit 711bd1a), with its MIT notice kept. Guest mode, sign-up, Google sign-in, browser storage of data and student features were left out. | One proven setup, and the brief asks for it. A business app has no guests and keeps no business data in the browser. |
| 2026-11-27 | Navy is the default theme family and System (follow the device) the default mode. The other four families stay. | The brief asks for Navy. System respects the person's device out of the box. |
| 2026-11-27 | Ten roles, including Director, which sees every account and reassigns owners company-wide but edits nothing else. | Accounts must always have someone who can hand them on when no sales manager covers them. Leadership stays read only. |
| 2026-11-27 | Roles add up by taking the widest right. Rights are read from the database on every request, never cached in the session. | A person with two jobs gets both, and a role change or removal applies at once without signing anyone out. |
| 2026-11-27 | One `accounts` table with `is_customer` and `is_supplier`. The owner is a user. Team scope follows the employee reporting tree to any depth. | One company can be both. Access is per login. The tree already says who manages whom. |
| 2026-11-27 | Out-of-scope records answer 404; resources a role has no right to answer 403. | A 403 on a direct lookup would confirm that the record exists. |
| 2026-11-27 | Every editable row has a `version`. Updates, archives and restores match it in the UPDATE itself and bump it in the same statement. A stale save gets 409 with the current record, and the form keeps what was typed. | Two saves from one version can never both win, without locks held across requests. |
| 2026-11-27 | The audit log is append-only: a trigger refuses UPDATE, DELETE and TRUNCATE. Entries are written in the change's transaction and kept forever. Entries about people keep field names, not personal values. Credential-like keys are refused in code. | The brief asks for append-only. Personal data in an undeletable log would outlive the record. |
| 2026-11-27 | Sessions: 32 random bytes in an HttpOnly, SameSite=Lax cookie (`__Host-` and Secure in production), only the SHA-256 stored, 8 hours idle and 72 hours absolute by default, 10 per user. | Server sessions can be ended at once. Business-day idle limit. |
| 2026-11-27 | CSRF: state changes must send JSON, and a browser Origin must be in `APP_ORIGIN`. A cross-site `Sec-Fetch-Site` is refused. GET never changes anything. | Same defense as College Hub, on top of SameSite=Lax. |
| 2026-11-27 | Admins create every user with a first password and can reset one. There is no email reset yet, and no forced change on first sign-in. | No public sign-up. Email delivery would be a new outside service. |
| 2026-11-27 | No legal entity table in Phase 1. It arrives with accounting in Phase 3 and existing rows are backfilled to the single entity. | Nothing in Phase 1 is an accounting record, and later-phase tables are out of scope. |
| 2026-11-27 | Search is ILIKE on names and emails with LIKE wildcards escaped, through the same WHERE clauses as the lists. | Enough for Phase 1 sizes. `pg_trgm` can come later if it is slow. |
| 2026-11-27 | Due work groups (overdue, today, this week, later) are a pure function of the current time and `COMPANY_TIMEZONE`. "This week" is the six days after today. A bare date is due by the end of that day. | Same rule everywhere, testable with fixed dates, and no Monday reset. |
| 2026-11-27 | Overview action items in Phase 1 come only from real data: a leaver whose login is still on (admins), accounts whose owner has no access (anyone who can reassign them), active employees with no department (HR). | The brief forbids made-up numbers. These are true gaps the data already shows. |
| 2026-11-27 | The seed adds two users beyond one per role: a rep in another team and a leaver whose login is still on. | Without them the team rules and the admin to-do cannot be seen locally. |
