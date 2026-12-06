import { InternalServerError } from '@sellmylot/contracts/lib/Errors';
import { Schema } from 'effect';
import { RpcClientError } from 'effect/rpc';

export const RequestError = Schema.Union([InternalServerError, RpcClientError.RpcClientError]);
export type RequestError = typeof RequestError.Type;

const isUnreachable = (error: RpcClientError.RpcClientError) =>
  error.reason._tag === 'HttpError' && error.reason.kind === 'TransportError';

const timedOutMessage = 'The server did not answer in time.';

export const timeoutError = () =>
  new RpcClientError.RpcClientError({
    reason: new RpcClientError.RpcClientDefect({ message: timedOutMessage, cause: null }),
  });

const isTimedOut = (error: RpcClientError.RpcClientError) =>
  error.reason._tag === 'RpcClientDefect' && error.reason.message === timedOutMessage;

export const requestErrorMessage = (error: RequestError) => {
  if (error._tag === 'InternalServerError') {
    return `Something went wrong on our side. Reference ${error.errorId}.`;
  }
  if (isUnreachable(error)) {
    return "Couldn't reach the server. Check your connection and try again.";
  }
  return isTimedOut(error)
    ? 'The server is taking too long. Try again.'
    : 'Something went wrong. Try again.';
};
