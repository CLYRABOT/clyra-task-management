/** The server refused a change; it has already been rolled back locally. */
export class SyncRejectedError extends Error {
  readonly code: string;
  readonly field: string | undefined;
  constructor(code: string, message: string, field?: string) {
    super(message);
    this.name = "SyncRejectedError";
    this.code = code;
    this.field = field;
  }
}
