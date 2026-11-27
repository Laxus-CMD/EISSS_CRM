/**
 * How someone proves who they are. Sessions, roles and the audit log do not care which provider
 * was used. Email and password is the only one now. Company single sign-on (Google or OpenID
 * Connect) becomes a second provider later: it verifies the identity token on the server, finds the
 * user by a linked identity (an `auth_identities` table added then) and returns the same result.
 * No public sign-up either way: an admin creates every user first.
 */

export type SignInResult =
  | { ok: true; userId: string }
  | { ok: false; reason: 'unknown' | 'wrong_password' | 'disabled' | 'locked'; userId?: string }

export interface AuthProvider {
  readonly id: string
  signIn(input: unknown): Promise<SignInResult>
}
