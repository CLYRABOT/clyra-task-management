# ADR-0011: Personal data in the user sync group; notifications fanned out by the worker

**Status:** Accepted · 2026-12-24

## Context

Favorites, subscriptions, the inbox, email notifications and reminders are the first features whose rows
belong to one person. The design reserves a `user:{id}` sync group for "personal views, notifications,
drafts, preferences" (system design §5), and every connection already joins it, but no model used it yet.
Notifications also have to be produced from other people's writes (an assignment, a comment, a status change),
which raises where the fan-out runs and how it stays exactly-once.

## Decision

- **Personal rows sync to `user:{id}` only.** Favorites, favorite folders, subscriptions, notifications,
  reminders and per-team notification settings carry the owner's id, are written by commands that check the
  owner, and are bootstrapped filtered by principal. Nobody else's client ever receives them.
- **A favorite may only point at something its owner can see** when it is created. Losing access later doesn't
  delete it: the client hides favorites whose target isn't in its replica, so access coming back restores them.
  Issues, projects and initiatives are soft-deleted, so favorites of deleted items are hidden the same way.
- **Favorites have one row per target** (`favorite.kind` plus one foreign key, or a `view` for team views and
  workspace pages), unique per person. Folders and loose favorites share one float `sort_order`, so a drag
  writes a single row.
- **Subscriptions are written inside the commands that cause them** (create, assign, mention), in the same
  transaction, keeping the single write path. An explicit unsubscribe is a row with `active = false`, so
  auto-subscribe doesn't undo it. Subscriptions sync only to their owner (not to the team), so moving an issue
  between teams never re-sends them; the issue page doesn't list other subscribers.
- **Notifications are fanned out in the worker**, not in the writing command: a `notify.fanout` job consumes the
  outbox events and calls an internal command that writes notification rows and their sync actions. A unique key
  `(source_event_id, user_id)` makes job retries harmless. Recipients are filtered by visibility, by the actor
  (no notifications for your own actions) and by the recipient's preferences. When one event gives a person
  several reasons (assigned and the status changed), they get one notification, the highest-ranked.
- **Notification preferences are their own column** (`user.notification_preferences`), read and written through
  `/api/v1/me/notification-preferences`, not inside the appearance `preferences`: those drive the theme store,
  which compares flat values. Team bell options stay per-team rows.
- **The inbox groups by subject** (one row per issue, project or initiative) on the client; actions on a row
  apply to all its notifications. Snoozed notifications come back on the client when their time passes, so no
  job wakes them. The daily prune drops notifications older than 90 days or past 2,000 per person, with delete
  sync actions.
- **Email waits for the inbox.** A cron job emails only notifications still unread after a delay (immediate mode
  or digest), and stamps them so two workers never send twice.
- **Slack and push notifications are deferred.** The team notification menu shows Slack as "Coming soon".

## Consequences

- `SYNC_SCHEMA_VERSION` went to 5 with the favorite models, 6 with subscriptions and 7 with notifications; open
  clients reload once.
- The worker needs the mailer in its job context (it was API-only).
- The fan-out adds latency of one outbox relay hop (sub-second normally); the inbox is not transactional with
  the write that caused it, which is acceptable for notifications.
