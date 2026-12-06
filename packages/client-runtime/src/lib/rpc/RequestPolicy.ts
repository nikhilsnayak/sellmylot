import { Effect, Option, Predicate, Schedule, Stream } from 'effect';
import { RpcClientError } from 'effect/rpc';

import { timeoutError } from './RequestError.ts';

const unreadableResponse = (defect: unknown) =>
  Effect.logError(defect).pipe(
    Effect.andThen(
      Effect.fail(
        new RpcClientError.RpcClientError({
          reason: new RpcClientError.RpcClientDefect({
            message: 'The response could not be read.',
            cause: defect,
          }),
        }),
      ),
    ),
  );

const isTransient = (error: unknown) =>
  Predicate.isTagged(error, 'RpcClientError') || Predicate.isTagged(error, 'InternalServerError');

export const withRequestPolicy = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.timeoutOrElse({ duration: '5 seconds', orElse: () => Effect.fail(timeoutError()) }),
    Effect.catchDefect(unreadableResponse),
    Effect.retry(($) =>
      $(Schedule.exponential('250 millis').pipe(Schedule.jittered)).pipe(
        Schedule.upTo({ times: 3 }),
        Schedule.while(({ input }) => isTransient(input)),
      ),
    ),
    Effect.timeoutOrElse({ duration: '15 seconds', orElse: () => Effect.fail(timeoutError()) }),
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
