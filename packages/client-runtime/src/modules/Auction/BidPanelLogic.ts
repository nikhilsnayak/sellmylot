import { PlaceBidError } from '@sellmylot/contracts/modules/Auction/Errors';
import { minimumBid } from '@sellmylot/contracts/modules/Auction/Rules';
import {
  AcceptedBid,
  AuctionId,
  AuctionTerms,
  BidId,
  Rupees,
} from '@sellmylot/contracts/modules/Auction/Schemas';
import { Effect, Equal, Option, Schema } from 'effect';
import { SecureRandom } from 'effect/crypto';
import { Command, Component, UiSchema } from 'effect/ui';

import { encodeBase64Url } from '#lib/Base64Url.ts';
import { RequestError, requestErrorMessage } from '#lib/rpc/RequestError.ts';
import { withRequestPolicy } from '#lib/rpc/RequestPolicy.ts';

import { AppRpcClient } from '../../AppRpcClient.ts';
import { formatRupees } from './Format.ts';

export const PlaceBidFailure = Schema.Union([PlaceBidError, RequestError]);
export type PlaceBidFailure = typeof PlaceBidFailure.Type;

export const placeBidErrorMessage = (error: PlaceBidFailure) => {
  switch (error._tag) {
    case 'BidTooLow':
      return `Someone got there first. The next bid is ${formatRupees(error.minimum)}.`;
    case 'AlreadyLeading':
      return 'You are already on top.';
    case 'BiddingNotOpen':
      return 'Bidding has closed.';
    case 'NotABidder':
      return 'Join the auction to bid.';
    case 'AuctionNotFound':
      return "This auction doesn't exist.";
    case 'BidIdReused':
      return 'Something went wrong. Try again.';
    default:
      return requestErrorMessage(error);
  }
};

export const BidPanelMessage = UiSchema.TaggedEnum({
  RequestedBid: { amount: Rupees },
  SucceededBid: {},
  FailedBid: { error: PlaceBidFailure },
});
export type BidPanelMessage = typeof BidPanelMessage.Type;

export class PlaceBid extends Command.Service<PlaceBid>()('Auction/PlaceBid', {
  args: { auctionId: AuctionId, amount: Rupees },
  success: BidPanelMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* AppRpcClient;
      const random = yield* SecureRandom.SecureRandom;
      return Effect.fnUntraced(function* ({ auctionId, amount }) {
        const bytes = yield* random.randomBytes(16);
        const bidId = BidId.make(encodeBase64Url(bytes));
        return yield* client['Auction.Bid']({ auctionId, bidId, amount }).pipe(
          withRequestPolicy,
          Effect.match({
            onSuccess: () => BidPanelMessage.SucceededBid(),
            onFailure: (error) => BidPanelMessage.FailedBid({ error }),
          }),
        );
      });
    }),
  );
}

export const BidPanelLayer = PlaceBid.layer;

const TopBid = Schema.OptionFromNullOr(BidId);

const Bidding = UiSchema.TaggedEnum({
  Idle: {},
  Busy: { over: TopBid },
  Placed: { over: TopBid },
  Failed: { next: Rupees, error: PlaceBidFailure },
});
type Bidding = typeof Bidding.Type;

export const bidChoices = (terms: AuctionTerms, bids: ReadonlyArray<AcceptedBid>) => {
  const minimum = minimumBid(terms, bids);
  const raisedBy = (raises: number) => Rupees.make(minimum + raises * terms.minimumRaise);
  return [minimum, raisedBy(4), raisedBy(9)] as const;
};

const topBidOf = (bids: ReadonlyArray<AcceptedBid>) => Option.fromNullishOr(bids[0]?.id);

const BidStatus = UiSchema.TaggedEnum({
  Ready: {},
  Busy: {},
  Failed: { error: PlaceBidFailure },
});
type BidStatus = typeof BidStatus.Type;

export const bidStatus = (
  bidding: Bidding,
  terms: AuctionTerms,
  bids: ReadonlyArray<AcceptedBid>,
): BidStatus => {
  switch (bidding._tag) {
    case 'Idle':
      return BidStatus.Ready();
    case 'Busy':
      return BidStatus.Busy();
    case 'Placed':
      return Equal.equals(bidding.over, topBidOf(bids)) ? BidStatus.Busy() : BidStatus.Ready();
    case 'Failed':
      return minimumBid(terms, bids) <= bidding.next
        ? BidStatus.Failed({ error: bidding.error })
        : BidStatus.Ready();
  }
};

export const BidPanelLogic = Component.define({
  name: 'BidPanel',
  props: Schema.Struct({
    auctionId: AuctionId,
    terms: AuctionTerms,
    bids: Schema.Array(AcceptedBid),
    answering: Schema.OptionFromNullOr(Schema.String),
  }),
  model: Schema.Struct({ bidding: Bidding }),
  message: BidPanelMessage,
  restore: () => ({ bidding: Bidding.Idle() }),
}).logic({
  init: () => ({ bidding: Bidding.Idle() }),
  update: {
    RequestedBid: ($, { amount }) => {
      const { auctionId, terms, bids } = $.props;
      return bidStatus($.model.bidding, terms, bids)._tag === 'Busy'
        ? $.model
        : $.evolve({ bidding: () => Bidding.Busy({ over: topBidOf(bids) }) }).run(
            PlaceBid.make({ auctionId, amount }),
          );
    },
    SucceededBid: ($) => {
      const { bidding } = $.model;
      return bidding._tag === 'Busy'
        ? $.evolve({ bidding: () => Bidding.Placed({ over: bidding.over }) })
        : $.model;
    },
    FailedBid: ($, { error }) => {
      const { terms, bids } = $.props;
      const next = error._tag === 'BidTooLow' ? error.minimum : minimumBid(terms, bids);
      return $.model.bidding._tag === 'Busy'
        ? $.evolve({ bidding: () => Bidding.Failed({ next, error }) })
        : $.model;
    },
  },
});
