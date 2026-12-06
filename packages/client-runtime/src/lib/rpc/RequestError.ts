import { InternalServerError } from '@sellmylot/contracts/lib/Errors';
import { Schema } from 'effect';
import { RpcClientError } from 'effect/rpc';

export const RequestError = Schema.Union([InternalServerError, RpcClientError.RpcClientError]);
export type RequestError = typeof RequestError.Type;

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
