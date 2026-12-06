import { Context } from 'effect';
import { RpcMiddleware } from 'effect/rpc';

import { SessionDigest } from './Schemas.ts';

export class CurrentSession extends Context.Service<CurrentSession, SessionDigest>()(
  '@sellmylot/contracts/Session/CurrentSession',
) {}

export class SessionMiddleware extends RpcMiddleware.Service<
  SessionMiddleware,
  { provides: CurrentSession }
>()('@sellmylot/contracts/Session/SessionMiddleware') {}
