import { Effect, Option, Predicate, Schedule, Stream } from 'effect';
import { RpcClientError } from 'effect/rpc';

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
