import type { Role } from "@shared/roles";

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
}

declare module "express-session" {
  interface SessionData {
    userId?: string;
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
