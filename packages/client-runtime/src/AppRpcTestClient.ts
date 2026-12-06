import { AppRpcs } from '@sellmylot/contracts/AppRpcs';
import { RpcDefectBoundaryMiddleware } from '@sellmylot/contracts/lib/Middleware';
import { CurrentSession, SessionMiddleware } from '@sellmylot/contracts/modules/Session/Middleware';
import { SessionDigest } from '@sellmylot/contracts/modules/Session/Schemas';
import { Effect, Layer } from 'effect';
import { type Rpc, type RpcGroup, RpcTest } from 'effect/rpc';

type AppRpcHandlers = {
  readonly [Current in RpcGroup.Rpcs<typeof AppRpcs> as Current['_tag']]: Rpc.ToHandlerFn<
    Current,
    never
  >;
};

const unexpected = new Error('Unexpected RPC.');

const unusedHandlers: Record<string, () => Effect.Effect<never>> = Object.fromEntries(
  Array.from(AppRpcs.requests.keys(), (tag) => [tag, () => Effect.die(unexpected)]),
);

const testSession = SessionDigest.make('s'.repeat(43));

const middlewareLayer = Layer.mergeAll(
  Layer.succeed(RpcDefectBoundaryMiddleware, (effect) => effect),
  Layer.succeed(SessionMiddleware, (effect) =>
    effect.pipe(Effect.provideService(CurrentSession, testSession)),
  ),
);

export const appRpcTestClient = <const Handlers extends Partial<AppRpcHandlers>>(
  handlers: Handlers,
) =>
  RpcTest.makeClient(AppRpcs).pipe(
    Effect.provide(
      AppRpcs.toLayer({ ...unusedHandlers, ...handlers } as AppRpcHandlers).pipe(
        Layer.provideMerge(middlewareLayer),
      ),
    ),
  );
