export interface AuthContext {
  userId: string;
  /** Session family id: stable across refresh-token rotations; what users see as "a session". */
  sessionId: string;
  deviceId: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by requireAuth from the verified access token. */
      auth?: AuthContext;
    }
  }
}
