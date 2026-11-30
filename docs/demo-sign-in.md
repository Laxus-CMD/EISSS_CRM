# Demo sign-in

The read-only demo (GitHub Pages) opens on the sign-in screen. Two accounts get in:

| Account | Sees | Role switch |
| --- | --- | --- |
| `admin` | The Admin role only: users, the audit log, imports and stages | No |
| `demo` | Every screen, through "Several roles" | Yes, from the notice bar |

The name or the email (`admin@demo.example`, `demo@demo.example`) works, in any case. Both stay read only: the demo refuses every write.

## This is a gate, not security

The demo is a static site, so the password is checked in the visitor's browser (`src/demo/accounts.ts`, called from `src/demo/install.ts`). Anyone with the page's source can read the check or skip it. It keeps casual visitors out and gives the demo a sign-in screen. Nothing private sits behind it, because the demo shows invented data only.

- No password is stored in the repository. Each account holds a random salt and a PBKDF2-SHA-256 hash (120,000 rounds). A short or common password can still be guessed from its hash, so use one that is not used anywhere else.
- A wrong password and an unknown name get the same answer and take the same time.
- Signing in is not remembered: a page reload returns to the sign-in screen. The notice says nothing is saved, and there is no stored flag to set.
- The tests use their own accounts and passwords (`src/demo/signIn.test.tsx`), so the real ones are in no file.

## Changing a password

Make a new random salt and the hash of the new password, then replace that account's `salt` and `hash` in `src/demo/accounts.ts`:

```
node -e "const c=require('crypto');const s=c.randomBytes(16);console.log('salt',s.toString('hex'),'hash',c.pbkdf2Sync(process.argv[1],s,120000,32,'sha256').toString('hex'))" "the new password"
```

Do not write the password in a file or a commit message. The sign-in checks the hash with the browser's own PBKDF2, and a test checks that it matches Node's for the same input.

## The real app

This does not touch the real sign-in. The real app signs in against the server with an email and password, and an admin creates every account (decisions.md). Real accounts are made with `npm run db:create-admin`.
