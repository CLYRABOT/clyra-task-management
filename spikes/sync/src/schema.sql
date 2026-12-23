-- Sync spike schema (ADR-0002). Lives in its own Postgres schema; thrown away after the spike.
DROP SCHEMA IF EXISTS spike CASCADE;
CREATE SCHEMA spike;
SET search_path = spike;

CREATE TABLE workspace (
  id            uuid PRIMARY KEY,
  last_sync_id  bigint NOT NULL DEFAULT 0
);

CREATE TABLE team (
  id            uuid PRIMARY KEY,
  workspace_id  uuid NOT NULL REFERENCES workspace(id),
  key           text NOT NULL
);

CREATE TABLE membership (
  user_id  text NOT NULL,
  team_id  uuid NOT NULL REFERENCES team(id),
  PRIMARY KEY (user_id, team_id)
);

CREATE TABLE issue (
  id            uuid PRIMARY KEY,
  workspace_id  uuid NOT NULL REFERENCES workspace(id),
  team_id       uuid NOT NULL REFERENCES team(id),
  title         text NOT NULL,
  status        text NOT NULL,
  priority      int  NOT NULL DEFAULT 0,
  assignee      text,
  sort_order    text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX issue_team ON issue (team_id);

CREATE TABLE sync_action (
  workspace_id  uuid    NOT NULL,
  sync_id       bigint  NOT NULL,
  model         text    NOT NULL,
  model_id      text    NOT NULL,
  action        char(1) NOT NULL,   -- I U D G
  sync_groups   text[]  NOT NULL,
  data          jsonb,
  client_tx_id  text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, sync_id)
);

CREATE TABLE client_tx (
  workspace_id  uuid   NOT NULL,
  client_tx_id  text   NOT NULL,
  sync_id       bigint NOT NULL,
  PRIMARY KEY (workspace_id, client_tx_id)
);
