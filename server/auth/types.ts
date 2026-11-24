import type { Role } from "@shared/roles";
import type { SsoProvider } from "@shared/sso";

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
}

declare module "express-session" {
  interface SessionData {
    userId?: string;
    /** One sign-on attempt in flight: checked once on the callback, then deleted. */
    oidc?: { provider: SsoProvider; state: string; nonce: string; codeVerifier: string; createdAt: number };
    /** An SSO identity whose email matches an existing account, waiting for that account's password. */
    pendingSsoLink?: { provider: SsoProvider; externalId: string; email: string; createdAt: number };
  }
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: SessionUser;
    }
  }
}
