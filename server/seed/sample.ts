import type { Db } from '../db.ts'

/** Sample business records, filled in as each slice lands. Every row is marked is_sample. */
export async function seedSample(_db: Db, _log: (msg: string) => void = () => {}): Promise<void> {}
