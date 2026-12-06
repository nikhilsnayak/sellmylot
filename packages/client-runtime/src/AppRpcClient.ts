import { AppRpcSerialization, AppRpcs, rpcPath } from '@sellmylot/contracts/AppRpcs';
import { InternalServerError } from '@sellmylot/contracts/lib/Errors';
import { Context, Effect, Layer, Option, Predicate, Schedule, Schema, Stream } from 'effect';
import { RpcClient, RpcClientError } from 'effect/rpc';

export class AppRpcClient extends Context.Service<AppRpcClient>()(
  '@sellmylot/client-runtime/AppRpcClient',
  { make: RpcClient.make(AppRpcs) },
) {
  static readonly layer = Layer.effect(this, this.make);

  static readonly layerHttp = this.layer.pipe(
    Layer.provide(RpcClient.layerProtocolHttp({ url: rpcPath })),
    Layer.provide(AppRpcSerialization),
  );
}

export const RequestError = Schema.Union([InternalServerError, RpcClientError.RpcClientError]);
export type RequestError = typeof RequestError.Type;

const requestTimeout = '10 seconds';

const clientFailure = (message: string, cause: unknown) =>
  new RpcClientError.RpcClientError({
    reason: new RpcClientError.RpcClientDefect({ message, cause }),
  });

const unreadableResponse = (defect: unknown) =>
  Effect.logError(defect).pipe(
    Effect.andThen(Effect.fail(clientFailure('The response could not be read.', defect))),
  );

const isTransient = (error: unknown) =>
  Predicate.isTagged(error, 'RpcClientError') || Predicate.isTagged(error, 'InternalServerError');

export const withRequestPolicy = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.timeoutOrElse({
      duration: requestTimeout,
      orElse: () => Effect.fail(clientFailure('The server did not answer in time.', null)),
    }),
    Effect.catchDefect(unreadableResponse),
    Effect.retry(($) =>
      $(Schedule.exponential('250 millis')).pipe(
        Schedule.upTo({ times: 3 }),
        Schedule.while(({ input }) => isTransient(input)),
      ),
    ),
  );

export const withStreamPolicy = <A, E, R>(stream: Stream.Stream<A, E, R>) =>
  stream.pipe(
    Stream.timeout('40 seconds'),
    Stream.map(Option.some),
    Stream.catchIf(isTransient, () => Stream.empty),
    Stream.concat(Stream.make(Option.none<A>())),
    Stream.concat(Stream.drain(Stream.fromEffect(Effect.sleep('1 second')))),
    Stream.forever,
    Stream.catchDefect((defect) => Stream.fromEffect(unreadableResponse(defect))),
  );

const isUnreachable = (error: RpcClientError.RpcClientError) =>
  error.reason._tag === 'HttpError' && error.reason.kind === 'TransportError';

export const requestErrorMessage = (error: RequestError) => {
  if (error._tag === 'InternalServerError') {
    return `Something went wrong on our side. Reference ${error.errorId}.`;
  }
  return isUnreachable(error)
    ? "Couldn't reach the server. Check your connection and try again."
    : 'Something went wrong. Try again.';
};
