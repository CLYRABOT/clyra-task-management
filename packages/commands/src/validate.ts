import type { z } from "zod";
import { CommandError } from "./errors.ts";

export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new CommandError("validation", issue?.message ?? "Invalid input", issue?.path.join("."));
  }
  return result.data;
}
