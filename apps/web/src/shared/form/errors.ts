import type { AnyFieldLikeMetaBase } from "@tanstack/react-form";
import { ApiError } from "#/shared/lib/api.ts";

/** TanStack Form errors can be strings or Standard Schema issues; normalize for <FieldError>. */
export function toErrors(errors: unknown[]): { message?: string }[] {
  return errors
    .map((e) => (typeof e === "string" ? { message: e } : (e as { message?: string } | undefined)))
    .filter((e): e is { message?: string } => Boolean(e?.message));
}

type MetaSetter<TName extends string> = (
  name: TName,
  updater: (prev: AnyFieldLikeMetaBase) => AnyFieldLikeMetaBase,
) => void;

/**
 * Puts a server error on the field it names (CommandError.field), if the form has that field.
 * Returns a message for the form-level alert otherwise.
 */
export function applyServerError<TName extends string>(
  setFieldMeta: MetaSetter<TName>,
  fields: readonly TName[],
  err: unknown,
): string {
  if (err instanceof ApiError && err.field && (fields as readonly string[]).includes(err.field)) {
    setFieldMeta(err.field as TName, (m) => ({
      ...m,
      isTouched: true,
      errorMap: { ...m.errorMap, onSubmit: err.message },
    }));
    return "";
  }
  return err instanceof Error ? err.message : "Something went wrong. Try again.";
}
