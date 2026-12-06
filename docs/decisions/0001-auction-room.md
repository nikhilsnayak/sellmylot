# Host one Effect Cluster entity per auction room on Cloudflare

**Status** Accepted

Bid validation, the deadline, and winner selection all depend on the same room history. Each room needs one authority that survives any participant disconnecting.

Use an Effect Cluster entity addressed by room ID for the full auction lifecycle. Run it directly on Cloudflare with `@effect/platform-cloudflare`. The adapter maps each entity instance to a Durable Object and exposes its SQLite storage to entity handlers. The Worker serves as the entry point. Use the same room identity for commands, reconnects, and the final result.

The adapter supplies persisted messaging and alarm-backed scheduled delivery. SellMyLot owns the auction data and rules. In particular, a retried bid must have one durable outcome, and closing must account for every on-time submission even if validation is still pending. A browser countdown is display state. The room determines eligibility and publishes the winner.

During implementation, verify where durable receipt time and order are captured and how closing observes pending submissions. Handler start time alone cannot implement the agreed cutoff. Live delivery must also let a reconnecting browser recover the committed view after a missed update.

The auction uses room-local Durable Object SQLite; SellMyLot has no shared database. The vendored adapter is reference material. See the [adapter capability table](../../vendor/effect/packages/platform/cloudflare/README.md) and [auction rules](../auction.md).

## Live delivery spike

Verified locally under `pnpm dev` on branch `spike/live-room`. A volatile entity stream RPC, re-exposed as a streaming browser RPC over HTTP NDJSON, delivered each write to an open watcher within tens of milliseconds, survived 75 seconds of silence, and kept the room responsive after 30 watchers connected and dropped.

- The browser RPC server is built inside the cluster layer, because its handlers need the cluster's `Sharding`.
- An open watch is a running handler, so `Watch` runs under `Rpc.fork`. The room keeps the default handler concurrency of 1, which serializes every write.
- The room keeps its state in memory and reloads it from SQLite after each write. Each watcher builds its own view from that state, and wakes at the deadline to announce the close.
- WebSockets were considered and rejected. Effect's Worker request cannot upgrade a connection, and the adapter's Durable Object class has no WebSocket handlers ([#11471](https://github.com/Effect-TS/effect/issues/11471)). A socket would replace only the browser-to-Worker hop and need custom glue.
- A watcher keeps the room's Durable Object from hibernating.
- The Cloudflare edge likely closes responses idle for about 100 seconds, so the backend sends a view every 25 seconds as a keep-alive, and the client resubscribes after 40 seconds of silence. On the deployed app on 2026-12-06, a script speaking the NDJSON RPC protocol directly held a `Watch` on a quiet auction for 3 minutes: it received a view every 25 seconds, and the edge did not close it; the script ended it. Because the keep-alive left no idle gap, neither the edge's idle limit nor the client's resubscribe was exercised on the deployed app.
- On the same day, five `Create` calls on the deployed app, each starting a new auction's Durable Object, took 0.5 to 0.9 seconds, well inside the client's 5-second attempt timeout.

## Adapter patch

`patches/@effect__platform-cloudflare@4.2.0.patch` changes the published adapter in two ways:

- A stream chunk the caller doesn't acknowledge within 10 seconds ends a non-persisted stream. A Worker whose browser disconnected cannot reach the Durable Object to interrupt the `Watch`. Without the timeout, the `Watch` would wait on the acknowledgement for as long as the room stays in memory: its finalizer would not run, and the viewer who left would still count as watching. Local `pnpm dev` never propagates a disconnect, so this is the only cleanup there too. Reported upstream as [#11472](https://github.com/Effect-TS/effect/issues/11472).
- `durableObjectSqlClient` passes options to each entity's SQL client. The backend uses it for snake_case column names. Proposed upstream in [#11473](https://github.com/Effect-TS/effect/pull/11473).

The patch edits only `dist/`, the code that runs. Remove each change when an adapter release includes it.
