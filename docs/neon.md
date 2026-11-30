# Neon

The API is a long-running Express server using `pg` with a pool, so it needs no Neon-specific driver. Local work and `npm test` still use PGlite. The `neon:*` scripts are opt-in.

## Two addresses, one source

`neon checkout <branch>` writes `.env.local` (git-ignored) with:

| Variable | Address | Used by |
| --- | --- | --- |
| `DATABASE_URL` | pooled (`-pooler` in the host) | the running API |
| `DATABASE_URL_UNPOOLED` | direct | migrations and admin chores |

Every `neon:*` script runs `neon:check` first and stops unless:

- both variables are set, are postgres URLs, belong to the same database, and are the right way round;
- `.env.local` is the only thing choosing them. A value from the shell that differs from the file fails the check. The scripts also load `.env.server.local`, but `.env.local` is read last and wins;
- `TEST_DATABASE_URL`, if set, is a different database. The PostgreSQL tests drop its public schema. `npm run test:pg` and the test harness refuse the Neon database too.

It prints the target (host, database, branch) and never a password.

## Migrations are a separate step

```bash
npm run neon:migrate                          # direct address, owner role
npm run neon:grant-runtime -- app_user        # after CREATE ROLE app_user LOGIN PASSWORD '...'
npm run neon:start                            # pooled address, refuses to start if migrations are pending
```

`neon:start` passes `--no-migrate`. The API then only reads `schema_migrations` and exits with a clear message if any file in `server/migrations/` is not recorded. Setting `MIGRATE_ON_START=false` does the same on a host. Without either, the API still migrates on start, as it always has, so local development is unchanged.

## Runtime role

`grant-runtime <role>` gives an existing login role what the API needs: read and write rows and use sequences. It cannot create or drop anything, cannot update, delete or truncate `audit_log`, and has read-only access to `schema_migrations`. It is safe to repeat, so run it again after a migration adds tables.

On the host, set `DATABASE_URL` to the pooled address with that role's credentials. Keep the owner role for `DATABASE_URL_UNPOOLED` and migrations only. `neon:check` warns while both use the same role.

## Limits

- The PostgreSQL test suite is slow over a network. One file took about 9 minutes against a Neon branch in another region, and three tests hit the 60 second limit. Run it against a local Postgres, or a branch in the nearest region.
- `sslmode=require` in the generated URLs is treated by `pg` as `verify-full` today. A future major version changes that. Use `sslmode=verify-full` explicitly in production.
- Backups, point-in-time recovery and a restore drill are still needed before real data. See [backend.md](backend.md).
