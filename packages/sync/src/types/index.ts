/** The logger the service and hub write to (pino in the app). */
export type Log = {
  info: (o: object, m: string) => void;
  warn: (o: object, m: string) => void;
  error: (o: object, m: string) => void;
};

/**
 * Who a request belongs to: a principal id, or that plus the session it came with and how that
 * session signed in (checked against workspace sign-in restrictions).
 */
export type Identity =
  | string
  | { principalId: string; sessionId: string | null; loginMethod?: string | null | undefined }
  | null;

export type Who = { principalId: string; sessionId: string | null; loginMethod?: string | null };
