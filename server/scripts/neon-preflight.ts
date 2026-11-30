/**
 * `npm run neon:check`, and the first step of every other neon:* script.
 * Stops before anything touches Neon unless both URLs are present, `.env.local` is the only thing
 * choosing the database, and the test database is a different one. Prints the target, never a password.
 */
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { checkNeonEnv } from '../neonEnv.ts'

const FILE = '.env.local'
if (!existsSync(FILE)) {
  console.error(`${FILE} not found. Run \`npx neon@latest checkout <branch>\` to pull the Neon variables first.`)
  process.exit(1)
}
const { problems, warnings, target } = checkNeonEnv(process.env, parseEnv(readFileSync(FILE, 'utf8')))
for (const w of warnings) console.warn(`warning: ${w}`)
if (problems.length) {
  console.error(`Neon setup problems:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  process.exit(1)
}
console.log(`Neon target: ${target}`)
