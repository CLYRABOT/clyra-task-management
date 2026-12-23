# ADR-0003: Postgres is the only required dependency

**Status:** Accepted · 2026-12-23

## Context

Each extra service (Redis, RabbitMQ, MinIO, OpenSearch) adds RAM, upgrade steps and failure modes for self-hosters. Postgres 16+ can carry queues, pub/sub, full-text search and vectors at small-to-medium scale.

## Decision

- **Required:** PostgreSQL 16+ (17 recommended) with `pgvector` and `pg_trgm`.
- Jobs → pg-boss. Fan-out → LISTEN/NOTIFY. Search → `tsvector` + trigram. Vectors → pgvector HNSW. Files → local disk.
- **Optional, behind interfaces:** Valkey/Redis (`FanoutBus`, rate limiting, cache), S3-compatible storage (`FileStore`), an external search engine (`SearchIndex`, later).

## Consequences

- \+ A two-container install targets under 2 GB RAM for small teams.
- \+ Backups are one `pg_dump` plus the files directory.
- − At large scale NOTIFY throughput and FTS quality hit limits. The interfaces make swapping in Redis or a search engine a configuration change.
