//! The sync service (replaces `packages/sync`, design 05 §4): bootstrap, lazy batches and the live
//! hub; mutations follow (plan 09 R3).

mod actor;
mod batch;
mod bootstrap;
mod documents;
mod error;
mod hub;
mod lines;
mod routes;

pub use actor::{Actor, SignIn, load_actor, sync_groups};
pub use batch::{Batch, batch};
pub use bootstrap::{Chunk, Scope, bootstrap};
pub use documents::visible_root_ids;
pub use error::{ErrorCode, SyncError};
pub use hub::{Hub, Opener, PING_EVERY, close};
pub use routes::{SyncState, router};
