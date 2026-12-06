import * as CloudflareCluster from '@effect/platform-cloudflare/CloudflareCluster';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { TestRunner } from 'effect/cluster';
import { HttpEffect } from 'effect/http';
import { SqlClient } from 'effect/sql';

import { snakeCaseColumns } from '#lib/db/ColumnNames.ts';
import { AuctionLayer } from '#modules/Auction/Auction.ts';
import { sessionCookieName } from '#modules/Session/SessionMiddleware.ts';

import { HttpApp } from './AppLayer.ts';

const callRpc = (tag: string, payload: unknown, headers: Record<string, string> = {}) =>
  Effect.gen(function* () {
    const app = yield* HttpApp;
    const handler = HttpEffect.toWebHandler(app);
    const web = yield* Effect.promise(() =>
      handler(
        new Request('https://app.test/rpc', {
          method: 'POST',
          headers: { 'content-type': 'application/ndjson', ...headers },
          body: `${JSON.stringify({ _tag: 'Request', id: '1', tag, payload, headers: [] })}\n`,
        }),
      ),
    );
    const body = yield* Effect.promise(() => web.text());
    return { setCookie: web.headers.get('set-cookie'), body };
  });

const callStart = (headers: Record<string, string> = {}) =>
  callRpc('Auction.Start', { auctionId: 'r'.repeat(22) }, headers);

const sessionFrom = (setCookie: string | null) => {
  assert.isNotNull(setCookie);
  const match = new RegExp(`^${sessionCookieName}=([^;]+)`).exec(setCookie ?? '');
  assert.isNotNull(match);
  return match?.[1] ?? '';
};

const AuctionSqlite = Layer.effect(
  CloudflareCluster.DurableObjectSqlClient,
  SqlClient.SqlClient,
).pipe(Layer.provide(SqliteClient.layer({ filename: ':memory:', ...snakeCaseColumns })));

const TestLayer = Layer.merge(HttpApp.layer, AuctionLayer).pipe(
  Layer.provide(TestRunner.layer),
  Layer.provide(AuctionSqlite),
);

describe('Sessions over HTTP', () => {
  it.effect('issues an HttpOnly session cookie on the first request', () =>
    Effect.gen(function* () {
      const { setCookie } = yield* callStart();
      const sessionId = sessionFrom(setCookie);
      assert.strictEqual(sessionId.length, 43);
      assert.include(setCookie, 'HttpOnly');
      assert.include(setCookie, 'Secure');
      assert.include(setCookie, 'SameSite=Lax');
      assert.include(setCookie, 'Path=/');
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect('keeps an existing session', () =>
    Effect.gen(function* () {
      const first = yield* callStart();
      const sessionId = sessionFrom(first.setCookie);
      const second = yield* callStart({
        cookie: `${sessionCookieName}=${sessionId}`,
      });
      assert.strictEqual(sessionFrom(second.setCookie), sessionId);
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect('replaces a malformed session cookie', () =>
    Effect.gen(function* () {
      const { setCookie } = yield* callStart({
        cookie: `${sessionCookieName}=forged`,
      });
      assert.notStrictEqual(sessionFrom(setCookie), 'forged');
    }).pipe(Effect.provide(TestLayer)),
  );
});

describe('A waiting auction over HTTP', () => {
  const auctionId = 'c'.repeat(22);
  const auction = {
    title: 'Lamp',
    terms: { startingPrice: 100, minimumRaise: 10, duration: 'PT5M' },
  };

  const signIn = Effect.gen(function* () {
    const { setCookie } = yield* callStart();
    return { cookie: `${sessionCookieName}=${sessionFrom(setCookie)}` };
  });

  const roleIn = (body: string) => /"role":\{"_tag":"(\w+)"/.exec(body)?.[1];

  it.effect('lets the host retry Create and rejects the auction ID from anyone else', () =>
    Effect.gen(function* () {
      const host = yield* signIn;
      const first = yield* callRpc('Auction.Create', { auctionId, ...auction }, host);
      const retry = yield* callRpc('Auction.Create', { auctionId, ...auction }, host);
      const stranger = yield* signIn;
      const other = yield* callRpc('Auction.Create', { auctionId, ...auction }, stranger);

      assert.strictEqual(roleIn(first.body), 'Host');
      assert.strictEqual(roleIn(retry.body), 'Host');
      assert.include(other.body, 'AuctionIdTaken');
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect('shows each caller their own role as two guests join and the host starts', () =>
    Effect.gen(function* () {
      const host = yield* signIn;
      const asha = yield* signIn;
      const ravi = yield* signIn;
      yield* callRpc('Auction.Create', { auctionId, ...auction }, host);

      const seenByAsha = yield* callRpc('Auction.Join', { auctionId, name: 'Asha' }, asha);
      yield* callRpc('Auction.Join', { auctionId, name: 'Ravi' }, ravi);
      const seenByHost = yield* callRpc('Auction.Start', { auctionId }, host);

      assert.strictEqual(roleIn(seenByHost.body), 'Host');
      assert.include(seenByHost.body, '"_tag":"Open"');
      assert.strictEqual(roleIn(seenByAsha.body), 'Bidder');
      assert.include(seenByHost.body, '"name":"Asha"');
      assert.include(seenByHost.body, '"name":"Ravi"');
      assert.notInclude(seenByHost.body, asha.cookie.slice(sessionCookieName.length + 1));
    }).pipe(Effect.provide(TestLayer)),
  );
});
