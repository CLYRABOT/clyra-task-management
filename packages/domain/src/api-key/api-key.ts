import { z } from "zod";

/**
 * Scopes, from narrowest to widest. `read` allows only reads; `write` also allows changes but acts
 * as a member even when the owner is an admin; `admin` keeps the owner's role.
 */
export const API_KEY_SCOPES = ["read", "write", "admin"] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const API_KEY_SCOPE_LABELS: Record<ApiKeyScope, string> = {
  read: "Read",
  write: "Read and write",
  admin: "Admin",
};

/** Every secret starts with this, so leaked keys are easy to recognise and scan for. */
export const API_KEY_PREFIX = "clyra_";

export const createApiKeySchema = z.object({
  label: z.string().trim().min(1, "Give the key a name").max(80),
  scope: z.enum(API_KEY_SCOPES).default("read"),
  /** Restrict the key to these teams. Left out or empty: every team the owner can see. */
  teamIds: z.array(z.uuid()).max(100).optional(),
  /** ISO time; left out, the key doesn't expire. */
  expiresAt: z.iso
    .datetime({ offset: true })
    .optional()
    .refine((v) => v === undefined || Date.parse(v) > Date.now(), "Pick a time in the future"),
});
export type CreateApiKeyInput = z.input<typeof createApiKeySchema>;

export type ApiKeyView = {
  id: string;
  label: string;
  scope: ApiKeyScope;
  teamIds: string[] | null;
  prefix: string;
  principalId: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
};

/** What a request authenticated by a key may do, beyond its owner's own access. */
export type ApiKeyGrant = {
  id: string;
  workspaceId: string;
  scope: ApiKeyScope;
  teamIds: string[] | null;
};
