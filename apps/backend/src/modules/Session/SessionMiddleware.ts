import { CurrentSession, SessionMiddleware } from '@sellmylot/contracts/modules/Session/Middleware';
import { SessionDigest, SessionId } from '@sellmylot/contracts/modules/Session/Schemas';
import { Duration, Effect, Layer, Option, Schema } from 'effect';
import { Digest, SecureRandom } from 'effect/crypto';
import { HttpEffect, HttpServerRequest, HttpServerResponse } from 'effect/http';

export const sessionCookieName = '__Host-session';

const encodeBase64Url = Schema.encodeSync(Schema.Uint8ArrayFromBase64Url);
const decodeSessionId = Schema.decodeUnknownOption(SessionId);

export const SessionMiddlewareLayer = Layer.effect(
  SessionMiddleware,
  Effect.gen(function* () {
    const random = yield* SecureRandom.SecureRandom;
    const digest = yield* Digest.Digest;

    return SessionMiddleware.of(
      Effect.fnUntraced(function* (effect) {
        const request = yield* Effect.serviceOption(HttpServerRequest.HttpServerRequest);
        if (Option.isNone(request)) {
          return yield* Effect.die(new Error('SessionMiddleware requires an HTTP request.'));
        }

        const sessionId = yield* Option.match(
          decodeSessionId(request.value.cookies[sessionCookieName]),
          {
            onNone: () =>
              random
                .randomBytes(32)
                .pipe(Effect.map((bytes) => SessionId.make(encodeBase64Url(bytes)))),
            onSome: Effect.succeed,
          },
        );
        yield* HttpEffect.appendPreResponseHandler((_request, response) =>
          HttpServerResponse.setCookie(response, sessionCookieName, sessionId, {
            httpOnly: true,
            secure: true,
            sameSite: 'lax',
            path: '/',
            maxAge: Duration.days(30),
          }).pipe(Effect.orDie),
        ).pipe(Effect.provideService(HttpServerRequest.HttpServerRequest, request.value));

        const hash = yield* digest.digest(Digest.sha256, new TextEncoder().encode(sessionId));
        const session = SessionDigest.make(encodeBase64Url(hash));
        return yield* effect.pipe(Effect.provideService(CurrentSession, session));
      }),
    );
  }),
);
