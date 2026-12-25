import { v7 } from "uuid";

/** Time-ordered UUIDv7. Generated on the client so objects can be created offline. */
export function newId(): string {
  return v7();
}
