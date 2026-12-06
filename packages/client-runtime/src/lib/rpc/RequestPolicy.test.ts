import { assert, it } from '@effect/vitest';
import { Effect, Fiber, Option, Ref, Stream } from 'effect';
import { RpcClientError } from 'effect/rpc';
import { TestClock } from 'effect/testing';

import { requestErrorMessage } from './RequestError.ts';
import { withRequestPolicy, withStreamPolicy } from './RequestPolicy.ts';

const lostConnection = new RpcClientError.RpcClientError({
  reason: new RpcClientError.RpcClientDefect({ message: 'lost', cause: null }),
});

it.effect('gives up on a request the server never answers after 15 seconds', () =>
  Effect.gen(function* () {
    const request = yield* Effect.forkChild(Effect.flip(withRequestPolicy(Effect.never)));
    yield* TestClock.adjust('14900 millis');
    assert.isUndefined(request.pollUnsafe());
    yield* TestClock.adjust('100 millis');
    const error = yield* Fiber.join(request);
    assert.strictEqual(error._tag, 'RpcClientError');
    assert.strictEqual(requestErrorMessage(error), 'The server is taking too long. Try again.');
  }),
);

it.effect('retries an attempt that hangs', () =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0);
    const request = Ref.updateAndGet(attempts, (n) => n + 1).pipe(
      Effect.flatMap((n) => (n === 1 ? Effect.never : Effect.succeed('placed'))),
    );
    const fiber = yield* Effect.forkChild(withRequestPolicy(request));
    yield* TestClock.adjust('6 seconds');
    const result = yield* Fiber.join(fiber);
    const tries = yield* Ref.get(attempts);
    assert.strictEqual(result, 'placed');
    assert.strictEqual(tries, 2);
  }),
);

it.effect('retries a request that fails in transit', () =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0);
    const request = Ref.updateAndGet(attempts, (n) => n + 1).pipe(
      Effect.flatMap((n) => (n < 3 ? Effect.fail(lostConnection) : Effect.succeed('placed'))),
    );
    const fiber = yield* Effect.forkChild(withRequestPolicy(request));
    yield* TestClock.adjust('5 seconds');
    const result = yield* Fiber.join(fiber);
    const tries = yield* Ref.get(attempts);
    assert.strictEqual(result, 'placed');
    assert.strictEqual(tries, 3);
  }),
);

it.effect('reports a silent connection as lost and opens a new one', () =>
  Effect.gen(function* () {
    const opened = yield* Ref.make(0);
    const watch = Stream.unwrap(
      Ref.updateAndGet(opened, (n) => n + 1).pipe(
        Effect.map((n) => Stream.concat(Stream.make(n), Stream.never)),
      ),
    );
    const fiber = yield* withStreamPolicy(watch).pipe(
      Stream.take(3),
      Stream.runCollect,
      Effect.forkChild,
    );
    yield* TestClock.adjust('42 seconds');
    const seen = yield* Fiber.join(fiber);
    assert.deepStrictEqual(seen, [Option.some(1), Option.none(), Option.some(2)]);
  }),
);

it.effect('reconnects after a stream fails in transit', () =>
  Effect.gen(function* () {
    const opened = yield* Ref.make(0);
    const watch = Stream.unwrap(
      Ref.updateAndGet(opened, (n) => n + 1).pipe(
        Effect.map((n) =>
          n === 1 ? Stream.concat(Stream.make(n), Stream.fail(lostConnection)) : Stream.make(n),
        ),
      ),
    );
    const fiber = yield* withStreamPolicy(watch).pipe(
      Stream.take(3),
      Stream.runCollect,
      Effect.forkChild,
    );
    yield* TestClock.adjust('2 seconds');
    const seen = yield* Fiber.join(fiber);
    assert.deepStrictEqual(seen, [Option.some(1), Option.none(), Option.some(2)]);
  }),
);

it.effect('ends a stream whose response cannot be read with a client error', () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(Stream.runDrain(withStreamPolicy(Stream.die('bad frame'))));
    assert.strictEqual(error._tag, 'RpcClientError');
  }),
);
