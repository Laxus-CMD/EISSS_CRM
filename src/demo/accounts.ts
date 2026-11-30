/**
 * The two accounts that may open the demo. This is a GATE on a static site, not security: the check
 * runs in the visitor's browser, so anyone with the page's source can read it or skip it. It keeps
 * casual visitors out and gives the demo a sign-in screen. Nothing private sits behind it, because
 * the demo shows invented data only.
 *
 * No password is stored here, only a salted PBKDF2 hash of each, so the repository never holds one
 * in plain text. A short or common password can still be guessed from its hash, so use one that is
 * not used anywhere else. To change one, make a new salt and hash (see docs/demo-sign-in.md).
 */
export interface DemoAccount {
  id: 'admin' | 'demo'
  /** The name shown in the app once signed in. */
  name: string
  email: string
  /** Who the viewer is in the demo: one of the personas in handler.ts. */
  persona: string
  /** Whether the viewer may switch to another role from the notice bar. */
  canSwitchRole: boolean
  salt: string
  hash: string
}

const ITERATIONS = 120_000

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  {
    id: 'admin',
    name: 'Admin',
    email: 'admin@demo.example',
    persona: 'admin',
    canSwitchRole: false,
    salt: '927310df21799a4a4ebbddd5cb625860',
    hash: '8cdfc89ef06346becdf4325bb08a2348789be670dc981587be5d8d862ca0bd03',
  },
  {
    id: 'demo',
    name: 'Demo',
    email: 'demo@demo.example',
    persona: 'all',
    canSwitchRole: true,
    salt: '812726d22d7ffe83c82e49ee7c2cdcd4',
    hash: '90a4c7dd24ed0e6e5168f49814b6c3239bdda5205265c91dce9b57377ac1afa8',
  },
]

/** Used for a name that is not an account, so it takes as long as a wrong password. */
const UNKNOWN_SALT = 'f3a30de2e1e108dfecf620de80874d8e'

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16))
const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')

/** The salted PBKDF2 hash of a password, as hex. Also how a new password's hash is made (docs/demo-sign-in.md). */
export async function hashPassword(password: string, saltHex: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('This browser cannot check the password here. Open the demo over https.')
  const key = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  return hex(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(saltHex), iterations: ITERATIONS }, key, 256))
}

/** The account named by `identifier` (its name or its email, any case) when the password is right, else null. */
export async function authenticate(identifier: string, password: string, accounts: readonly DemoAccount[] = DEMO_ACCOUNTS): Promise<DemoAccount | null> {
  const name = identifier.trim().toLowerCase()
  const account = accounts.find((a) => a.id === name || a.email === name)
  const candidate = await hashPassword(password, account?.salt ?? UNKNOWN_SALT)
  return account && candidate === account.hash ? account : null
}
