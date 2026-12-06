import { assert, describe, it } from '@effect/vitest';
import { InternalServerError } from '@sellmylot/contracts/lib/Errors';
import { AuctionIdTaken } from '@sellmylot/contracts/modules/Auction/Errors';
import { AuctionId, AuctionView } from '@sellmylot/contracts/modules/Auction/Schemas';
import { Effect, Fiber, Layer } from 'effect';
import { SecureRandom } from 'effect/crypto';
import { TestClock } from 'effect/testing';
import { Renderer } from 'effect/ui';
import { Story, TestQuery } from 'effect/ui/testing';

import { AppRpcClient } from '../../AppRpcClient.ts';
import { appRpcTestClient } from '../../AppRpcTestClient.ts';
import {
  AuctionForm,
  CreateAuction,
  CreateAuctionPageEvents,
  CreateAuctionPageLogic,
  CreateAuctionPageMessage,
} from './CreateAuctionPageLogic.ts';
import { auctionId, waitingAuction } from './Fixtures.ts';

const errorId = '0193a1b2-0000-7000-8000-0000000000ff';

const filledIn = Effect.map(Story.make(CreateAuctionPageLogic, {}), (s) =>
  s
    .send(CreateAuctionPageMessage.UpdatedField({ field: 'title', value: '  Vintage lamp ' }))
    .send(CreateAuctionPageMessage.UpdatedField({ field: 'startingPrice', value: '500' })),
);

describe('CreateAuctionPageLogic', () => {
  it.effect('refuses a form with missing or invalid fields', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(CreateAuctionPageLogic, {});
      s.send(CreateAuctionPageMessage.UpdatedField({ field: 'title', value: '   ' }))
        .send(CreateAuctionPageMessage.UpdatedField({ field: 'minimumRaise', value: '0.5' }))
        .send(CreateAuctionPageMessage.RequestedCreate())
        .expectNone();

      const fields = AuctionForm.validate(s.model.form).fields;
      assert.strictEqual(s.model.submission._tag, 'Idle');
      assert.strictEqual(fields.title._tag, 'Invalid');
      assert.strictEqual(fields.startingPrice._tag, 'Invalid');
      assert.strictEqual(fields.minimumRaise._tag, 'Invalid');
      assert.strictEqual(fields.minutes._tag, 'Valid');
    }),
  );

  it.effect('holds the terms to ₹1 crore and 24 hours', () =>
    Effect.gen(function* () {
      const s = yield* filledIn;
      s.send(CreateAuctionPageMessage.UpdatedField({ field: 'startingPrice', value: '10000001' }))
        .send(CreateAuctionPageMessage.UpdatedField({ field: 'minutes', value: '1441' }))
        .send(CreateAuctionPageMessage.RequestedCreate())
        .expectNone();

      const { startingPrice, minutes } = AuctionForm.validate(s.model.form).fields;
      assert.deepStrictEqual(startingPrice._tag === 'Invalid' ? startingPrice.errors : [], [
        'Enter whole rupees from ₹1 to ₹1,00,00,000',
      ]);
      assert.deepStrictEqual(minutes._tag === 'Invalid' ? minutes.errors : [], [
        'Enter whole minutes, up to 24 hours',
      ]);
    }),
  );

  it.effect('creates an auction from the decoded terms and announces it', () =>
    Effect.gen(function* () {
      const s = yield* filledIn;
      s.send(CreateAuctionPageMessage.RequestedCreate()).expectExact(CreateAuction);

      assert.deepStrictEqual(s.pending[0]?.command.args, {
        title: 'Vintage lamp',
        terms: waitingAuction().terms,
      });
      s.resolve(CreateAuction, CreateAuctionPageMessage.SucceededCreate({ auctionId })).emitted(
        CreateAuctionPageEvents.CreatedAuction({ auctionId }),
      );
    }),
  );

  it.effect('ignores a second submit while creating', () =>
    Effect.gen(function* () {
      const s = yield* filledIn;
      s.send(CreateAuctionPageMessage.RequestedCreate())
        .expectExact(CreateAuction)
        .keepPending(CreateAuction)
        .send(CreateAuctionPageMessage.RequestedCreate());
      assert.strictEqual(s.pending.length, 1);
      s.resolve(CreateAuction, CreateAuctionPageMessage.SucceededCreate({ auctionId })).emitted(
        CreateAuctionPageEvents.CreatedAuction({ auctionId }),
      );
    }),
  );

  it.effect('keeps the form when the server fails and lets the user try again', () =>
    Effect.gen(function* () {
      const s = yield* filledIn;
      s.send(CreateAuctionPageMessage.RequestedCreate()).resolve(
        CreateAuction,
        CreateAuctionPageMessage.FailedCreate({
          error: new InternalServerError({ errorId }),
        }),
      );
      assert.strictEqual(s.model.form.values.title, '  Vintage lamp ');
      assert.strictEqual(s.model.submission._tag, 'Failed');
      s.send(CreateAuctionPageMessage.RequestedCreate()).expectExact(CreateAuction);
      s.resolve(CreateAuction, CreateAuctionPageMessage.SucceededCreate({ auctionId })).emitted(
        CreateAuctionPageEvents.CreatedAuction({ auctionId }),
      );
    }),
  );
});

const createAuction = (
  create: (
    auctionId: AuctionId,
  ) => Effect.Effect<AuctionView, AuctionIdTaken | InternalServerError>,
) =>
  Effect.gen(function* () {
    const run = yield* CreateAuction;
    return yield* run({ title: 'Vintage lamp', terms: waitingAuction().terms });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        CreateAuction.layer.pipe(
          Layer.provide(
            Layer.effect(
              AppRpcClient,
              appRpcTestClient({ 'Auction.Create': ({ auctionId }) => create(auctionId) }),
            ),
          ),
          Layer.provide(SecureRandom.layerWebCrypto),
        ),
        TestQuery.layer(),
        Layer.succeed(Renderer.Refs, { lookup: () => Effect.succeedNone }),
      ),
    ),
  );

describe('CreateAuction', () => {
  it.effect('retries a server failure with the same auction ID', () =>
    Effect.gen(function* () {
      const attempts: Array<AuctionId> = [];
      const fiber = yield* Effect.forkChild(
        createAuction((auctionId) =>
          Effect.suspend(() => {
            attempts.push(auctionId);
            return attempts.length === 1
              ? Effect.fail(new InternalServerError({ errorId }))
              : Effect.succeed({ ...waitingAuction(), auctionId });
          }),
        ),
      );
      yield* TestClock.adjust('1 second');
      const message = yield* Fiber.join(fiber);
      assert(message._tag === 'SucceededCreate');
      const { auctionId } = message;

      assert.strictEqual(attempts.length, 2);
      assert.strictEqual(attempts[0], auctionId);
      assert.strictEqual(attempts[1], auctionId);
    }),
  );

  it.effect('does not retry a taken auction ID', () =>
    Effect.gen(function* () {
      let attempts = 0;
      const message = yield* createAuction(() =>
        Effect.suspend(() => {
          attempts += 1;
          return Effect.fail(new AuctionIdTaken());
        }),
      );

      assert(message._tag === 'FailedCreate');
      assert.instanceOf(message.error, AuctionIdTaken);
      assert.strictEqual(attempts, 1);
    }),
  );
});
