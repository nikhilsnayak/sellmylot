import { AuctionNotFound } from '@sellmylot/contracts/modules/Auction/Errors';
import { AuctionId, AuctionView } from '@sellmylot/contracts/modules/Auction/Schemas';
import { Effect, Option, Schema, Stream } from 'effect';
import { Query } from 'effect/ui';

import { RequestError } from '#lib/rpc/RequestError.ts';
import { withStreamPolicy } from '#lib/rpc/RequestPolicy.ts';

import { AppRpcClient } from '../../AppRpcClient.ts';

export const WatchedAuction = Schema.TaggedUnion({
  Connected: { view: AuctionView },
  Reconnecting: { view: AuctionView },
  Unreachable: {},
});
export type WatchedAuction = typeof WatchedAuction.Type;

const WatchAuctionFailure = Schema.Union([AuctionNotFound, RequestError]);

export class WatchAuction extends Query.StreamService<WatchAuction>()('Auction/WatchAuction', {
  args: { auctionId: AuctionId },
  success: WatchedAuction,
  error: WatchAuctionFailure,
  idleTimeToLive: '10 seconds',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* AppRpcClient;
      return ({ auctionId }) =>
        client['Auction.Watch']({ auctionId }).pipe(
          withStreamPolicy,
          Stream.mapAccum(
            Option.none<AuctionView>,
            (last, next): readonly [Option.Option<AuctionView>, ReadonlyArray<WatchedAuction>] =>
              Option.match(next, {
                onSome: (view) => [next, [WatchedAuction.cases.Connected.make({ view })]],
                onNone: () => [
                  last,
                  [
                    Option.match(last, {
                      onNone: () => WatchedAuction.cases.Unreachable.make({}),
                      onSome: (view) => WatchedAuction.cases.Reconnecting.make({ view }),
                    }),
                  ],
                ],
              }),
          ),
        );
    }),
  );
}
