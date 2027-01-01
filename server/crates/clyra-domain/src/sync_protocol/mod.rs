/// The sync wire format's version (`packages/domain/src/sync-protocol`). A client on another
/// version reloads. Kept equal to the TypeScript constant; a test checks it.
pub const SYNC_SCHEMA_VERSION: i64 = 27;

/// Closed issues newer than this come with the bootstrap; older ones load lazily.
pub const EAGER_CLOSED_ISSUE_DAYS: i64 = 30;

/// The most notifications a person keeps (`NOTIFICATION_RETENTION.maxPerUser`).
pub const NOTIFICATIONS_PER_USER: i64 = 2000;

/// The NOTIFY channel that tells open clients their or their workspace's invitations changed.
/// The payload is the group to tell: `ws:<id>` or `user:<id>`.
pub const INVITATIONS_CHANNEL: &str = "invitations";
