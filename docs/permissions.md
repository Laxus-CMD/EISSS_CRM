# Permissions (Phases 1 and 2)

The source of truth is `shared/access.ts` (what each role allows) and `server/access/scope.ts` (the same rules as SQL). The API enforces both on every request. The app only hides what someone cannot use.

## Scopes

- **own**: accounts whose owner is me
- **team**: accounts owned by me or by anyone below me in the reporting tree (`employees.manager_id`, any depth, through each person's linked login)
- **all**: company-wide
- **none**: the whole resource answers 403

A role with no right to a resource gets **403**. A record outside your scope answers **404**, exactly like a missing record, so its existence never leaks.

## Matrix

| Resource and action | Employee | Sales rep | Sales manager | Director | Finance staff | Finance approver | Operations | HR | Leadership | Admin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Accounts list, detail, search, counts | 403 | own | team | all | all | all | all | 403 | all | 403 |
| Accounts create | no | own (owner is them) | team | no | Phase 3 | no | Phase 4 (suppliers) | no | no | no |
| Accounts update | no | own | team | no | Phase 3 (billing) | no | Phase 4 | no | no | no |
| Accounts archive, restore | no | own | team | no | no | no | Phase 4 | no | no | no |
| Accounts change owner | no | no | inside team | all | no | no | no | no | no | no |
| Contacts, deals (all actions) | follow the parent account | | | | | | | | | |
| Leads list, detail, search | 403 | own | team | all | all | all | all | 403 | all | 403 |
| Leads create, edit, archive, convert | no | own | team | no | no | no | no | no | no | no |
| Leads change owner | no | no | inside team | all | no | no | no | no | no | no |
| Activities and follow-ups | Follow the lead or account's permissions. An assignee with read access can also complete or reopen their own follow-up. | | | | | | | | | |
| Deal stages read | yes | yes | yes | yes | yes | yes | yes | yes | yes | yes |
| Deal stages add, rename, reorder, archive | no | no | yes | yes | no | no | no | no | no | yes |
| CSV import of accounts and contacts | no | no | team | no | no | no | no | no | no | all owners |
| Customer 360 | same as account detail. Deals Phase 2, invoices and payments Phase 3, orders Phase 4 | | | | | | | | | |
| Employees list, detail, search | self | self | self | self | self | self | self | all | all | all |
| Employees create, edit, set inactive | no | no | no | no | no | no | no | yes | no | no |
| Employees set manager | no | no | no | no | no | no | no | yes | no | yes |
| Employees link a login | no | no | no | no | no | no | no | no | no | yes |
| Departments read | yes | yes | yes | yes | yes | yes | yes | yes | yes | yes |
| Departments create, rename, archive | no | no | no | no | no | no | no | yes | no | no |
| Users, roles, access, password reset | no | no | no | no | no | no | no | no | no | yes, never their own |
| Audit log read | no | no | no | no | no | no | no | no | no | yes |
| Leave and approvals | Phase 5. Anyone with reports approves their team; nobody approves their own | | | | | | | | | |

**Anyone with direct reports** also sees their whole reporting tree under Employees, whatever their roles.

## Rules

- **Roles combine** by taking the widest right any of them gives. Separation-of-duty rules (creator cannot approve) will apply on top from Phase 3, whatever the mix.
- **Moving a contact or deal** needs edit rights on both accounts. Neither can be added to archived accounts.
- **Converting a lead** needs edit rights on the lead. The new account goes to the lead's owner. Adding to an existing account needs edit rights on that account.
- **Assigning a follow-up** is only allowed to someone who can see its lead or account.
- **CSV import** never goes past the importer's import scope. Admins can import for any owner but still cannot read accounts afterwards. A sales manager's duplicate check only looks inside their team, so it never reveals other teams' accounts.
- **Changing an owner** needs the new owner to be active, to hold a sales role or director, and to sit inside your reassign scope.
- **Admins** cannot change their own roles or access, and the last active admin cannot be removed.
- **Permissions are read from the database on every request.** A role change applies on the next request. Turning off access ends every session at once.
- **Fields shown** follow the same split: the login linked to an employee is only returned to HR, admins and the person themselves.
