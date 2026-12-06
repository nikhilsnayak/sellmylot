import { describe, it } from '@effect/vitest';
import { ReloadPage } from '@sellmylot/client-runtime/modules/Auction/AuctionPageLogic';
import { auctionId, openAuction, ravi } from '@sellmylot/client-runtime/modules/Auction/Fixtures';
import { WatchedAuction } from '@sellmylot/client-runtime/modules/Auction/Queries';
import { InternalServerError } from '@sellmylot/contracts/lib/Errors';
import { AuctionNotFound } from '@sellmylot/contracts/modules/Auction/Errors';
import { AuctionRole } from '@sellmylot/contracts/modules/Auction/Schemas';
import { Effect } from 'effect';
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';

import { AuctionPage } from './AuctionPage.ts';

const serverError = new InternalServerError({ errorId: '0b8f3c1e-6a2d-4f5b-9c7e-1d2a3b4c5d6e' });

const bidder = AuctionRole.cases.Bidder.make({ bidderId: ravi });

describe('AuctionPage', () => {
  it.effect('announces the placeholder until the auction arrives', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AuctionPage, { auctionId });
      s.keepPending('auction')
        .expect(HtmlLocator.role('status', { name: 'Loading auction' }))
        .toExist();
    }),
  );

  it.effect('freezes the last view and offers a reload when updates stop', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AuctionPage, { auctionId });
      s.loaded('auction', WatchedAuction.cases.Connected.make({ view: openAuction(bidder) }))
        .loadFailed('auction', serverError)
        .expect(HtmlLocator.role('alert'))
        .toHaveText('Live updates stopped. Reload to rejoin the auction.Reload')
        .click(HtmlLocator.role('button', { name: 'Reload' }))
        .expectExact(ReloadPage);
      s.resolve(ReloadPage, undefined);
    }),
  );

  it.effect('points a wrong link to creating an auction', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AuctionPage, { auctionId });
      s.loadFailed('auction', new AuctionNotFound())
        .expect(HtmlLocator.role('heading', { name: 'Auction not found' }))
        .toExist()
        .expect(HtmlLocator.role('link', { name: 'Create an auction' }))
        .toHaveAttribute('href', '/');
    }),
  );

  it.effect('says the server is unreachable while the first load keeps retrying', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AuctionPage, { auctionId });
      s.loaded('auction', WatchedAuction.cases.Unreachable.make({}))
        .expect(HtmlLocator.role('status'))
        .toHaveText("Can't reach SellMyLot. Trying again…");
    }),
  );

  it.effect('explains a load the client cannot recover from and offers a reload', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AuctionPage, { auctionId });
      s.loadFailed('auction', serverError)
        .expect(Locator.text(`Something went wrong on our side. Reference ${serverError.errorId}.`))
        .toExist()
        .click(HtmlLocator.role('button', { name: 'Reload' }))
        .expectExact(ReloadPage);
      s.resolve(ReloadPage, undefined);
    }),
  );

  it.effect('offers a reload when updates stop after the server was unreachable', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AuctionPage, { auctionId });
      s.loaded('auction', WatchedAuction.cases.Unreachable.make({}))
        .loadFailed('auction', serverError)
        .expect(HtmlLocator.role('heading', { name: "Couldn't load this auction" }))
        .toExist();
    }),
  );
});
