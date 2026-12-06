import { StartAuctionError } from '@sellmylot/contracts/modules/Auction/Errors';
import { AuctionId } from '@sellmylot/contracts/modules/Auction/Schemas';
import { Effect, Schema } from 'effect';
import { Command, Component, UiSchema, UiStruct } from 'effect/ui';

import { RequestError, requestErrorMessage } from '#lib/rpc/RequestError.ts';
import { withRequestPolicy } from '#lib/rpc/RequestPolicy.ts';

import { AppRpcClient } from '../../AppRpcClient.ts';

export const StartAuctionFailure = Schema.Union([StartAuctionError, RequestError]);
export type StartAuctionFailure = typeof StartAuctionFailure.Type;

export const startAuctionErrorMessage = (error: StartAuctionFailure) => {
  switch (error._tag) {
    case 'AuctionNotFound':
      return "This auction doesn't exist.";
    case 'OnlyHostCanStart':
      return 'Only the host can start the auction.';
    default:
      return requestErrorMessage(error);
  }
};

export class ShareAuction extends Command.Service<ShareAuction>()('Auction/ShareAuction', {
  args: { auctionId: AuctionId },
  success: Schema.Void,
}) {}

export const HostControlsMessage = UiSchema.TaggedEnum({
  RequestedShare: {},
  RequestedStart: {},
  SucceededStart: {},
  FailedStart: { error: StartAuctionFailure },
});
export type HostControlsMessage = typeof HostControlsMessage.Type;

export class StartAuction extends Command.Service<StartAuction>()('Auction/StartAuction', {
  args: { auctionId: AuctionId },
  success: HostControlsMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* AppRpcClient;
      return ({ auctionId }) =>
        client['Auction.Start']({ auctionId }).pipe(
          withRequestPolicy,
          Effect.match({
            onSuccess: () => HostControlsMessage.SucceededStart(),
            onFailure: (error) => HostControlsMessage.FailedStart({ error }),
          }),
        );
    }),
  );
}

export const HostControlsLayer = StartAuction.layer;

const Starting = UiSchema.TaggedEnum({
  Idle: {},
  Busy: {},
  Started: {},
  Failed: { error: StartAuctionFailure },
});

export const isStartLocked = (starting: typeof Starting.Type) =>
  starting._tag === 'Busy' || starting._tag === 'Started';

export const HostControlsLogic = Component.define({
  name: 'HostControls',
  props: Schema.Struct({ auctionId: AuctionId }),
  model: Schema.Struct({ starting: Starting }),
  message: HostControlsMessage,
  restore: (model) =>
    UiStruct.evolve(model, {
      starting: (starting) => (isStartLocked(starting) ? Starting.Idle() : starting),
    }),
}).logic({
  init: () => ({ starting: Starting.Idle() }),
  update: {
    RequestedShare: ($) =>
      $.run(ShareAuction.make({ auctionId: $.props.auctionId }).pipe(Command.asNoop)),
    RequestedStart: ($) =>
      isStartLocked($.model.starting)
        ? $.model
        : $.evolve({ starting: () => Starting.Busy() }).run(
            StartAuction.make({ auctionId: $.props.auctionId }),
          ),
    SucceededStart: ($) => $.evolve({ starting: () => Starting.Started() }),
    FailedStart: ($, { error }) => $.evolve({ starting: () => Starting.Failed({ error }) }),
  },
});
