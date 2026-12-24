export type CommandErrorCode =
  | "validation"
  | "forbidden"
  | "not_found"
  | "conflict"
  /** The workspace restricts sign-in methods and this session used another one (W2). */
  | "login_method_not_allowed";

/** Expected failures. Surfaces map `code` to a status (HTTP 400/403/404/409, sync rejection). */
export class CommandError extends Error {
  readonly code: CommandErrorCode;
  readonly field: string | undefined;

  constructor(code: CommandErrorCode, message: string, field?: string) {
    super(message);
    this.name = "CommandError";
    this.code = code;
    this.field = field;
  }
}
