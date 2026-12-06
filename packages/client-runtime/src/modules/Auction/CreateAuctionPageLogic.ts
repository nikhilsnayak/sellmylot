import { AuctionIdTaken } from '@sellmylot/contracts/modules/Auction/Errors';
import {
  AuctionId,
  AuctionTerms,
  AuctionTitle,
  maximumDuration,
  maximumPrice,
  TermsRupees,
} from '@sellmylot/contracts/modules/Auction/Schemas';
import { Duration, Effect, Option, Schema } from 'effect';
import { SecureRandom } from 'effect/crypto';
import { Command, Component, Head, UiSchema, Validation } from 'effect/ui';

import { encodeBase64Url } from '#lib/Base64Url.ts';
import { RequestError, requestErrorMessage } from '#lib/rpc/RequestError.ts';
import { withRequestPolicy } from '#lib/rpc/RequestPolicy.ts';

import { AppRpcClient } from '../../AppRpcClient.ts';
import { formatRupees } from './Format.ts';

const TitleInput = Schema.Trim.pipe(Schema.decodeTo(AuctionTitle));
const RupeesInput = Schema.FiniteFromString.pipe(Schema.decodeTo(TermsRupees));
const MinutesInput = Schema.FiniteFromString.check(
  Schema.isInt(),
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(Duration.toMinutes(maximumDuration)),
);

const TermsInput = Schema.Struct({
  title: TitleInput,
  startingPrice: RupeesInput,
  minimumRaise: RupeesInput,
  minutes: MinutesInput,
});

const decodeTerms = Schema.decodeOption(TermsInput);

export const AuctionForm = Validation.make({
  title: {
    required: 'Name the item',
    isEmpty: (value) => value.trim() === '',
    rules: [Validation.Rule.fromSchema(TitleInput, 'Use at most 80 characters')],
  },
  startingPrice: {
    required: 'Enter a starting price',
    rules: [
      Validation.Rule.fromSchema(
        RupeesInput,
        `Enter whole rupees from ₹1 to ${formatRupees(maximumPrice)}`,
      ),
    ],
  },
  minimumRaise: {
    required: 'Enter a minimum raise',
    rules: [
      Validation.Rule.fromSchema(
        RupeesInput,
        `Enter whole rupees from ₹1 to ${formatRupees(maximumPrice)}`,
      ),
    ],
  },
  minutes: {
    required: 'Enter how long bidding stays open',
    rules: [Validation.Rule.fromSchema(MinutesInput, 'Enter whole minutes, up to 24 hours')],
  },
});

export const CreateAuctionFailure = Schema.Union([AuctionIdTaken, RequestError]);
export type CreateAuctionFailure = typeof CreateAuctionFailure.Type;

export const createAuctionErrorMessage = (error: CreateAuctionFailure) =>
  error._tag === 'AuctionIdTaken'
    ? "Couldn't create the auction. Try again."
    : requestErrorMessage(error);

export const CreateAuctionPageMessage = UiSchema.TaggedEnum({
  UpdatedField: {
    field: Schema.Literals(['title', 'startingPrice', 'minimumRaise', 'minutes']),
    value: Schema.String,
  },
  RequestedCreate: {},
  SucceededCreate: { auctionId: AuctionId },
  FailedCreate: { error: CreateAuctionFailure },
});

export const CreateAuctionPageEvents = UiSchema.TaggedEnum({
  CreatedAuction: { auctionId: AuctionId },
});

export class CreateAuction extends Command.Service<CreateAuction>()('Auction/CreateAuction', {
  args: { title: AuctionTitle, terms: AuctionTerms },
  success: CreateAuctionPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* AppRpcClient;
      const random = yield* SecureRandom.SecureRandom;
      return Effect.fnUntraced(function* ({ title, terms }) {
        const bytes = yield* random.randomBytes(16);
        const auctionId = AuctionId.make(encodeBase64Url(bytes));
        return yield* client['Auction.Create']({ auctionId, title, terms }).pipe(
          withRequestPolicy,
          Effect.match({
            onSuccess: (view) =>
              CreateAuctionPageMessage.SucceededCreate({ auctionId: view.auctionId }),
            onFailure: (error) => CreateAuctionPageMessage.FailedCreate({ error }),
          }),
        );
      });
    }),
  );
}

export const CreateAuctionPageLayer = CreateAuction.layer;

const Submission = UiSchema.TaggedEnum({
  Idle: {},
  Busy: {},
  Failed: { error: CreateAuctionFailure },
});
type Submission = typeof Submission.Type;

export const isCreating = (submission: Submission) => submission._tag === 'Busy';

const CreateAuctionPageModel = Schema.Struct({ form: AuctionForm.State, submission: Submission });

export const CreateAuctionPageLogic = Component.define({
  name: 'CreateAuctionPage',
  model: CreateAuctionPageModel,
  message: CreateAuctionPageMessage,
  events: CreateAuctionPageEvents,
  restore: (model) =>
    isCreating(model.submission) ? { ...model, submission: Submission.Idle() } : model,
}).logic({
  init: () => ({
    form: AuctionForm.init({ title: '', startingPrice: '', minimumRaise: '10', minutes: '5' }),
    submission: Submission.Idle(),
  }),
  update: {
    UpdatedField: ($, { field, value }) =>
      isCreating($.model.submission)
        ? $.model
        : $.evolve({
            form: (form) => AuctionForm.change(form, field, value),
            submission: () => Submission.Idle(),
          }),
    RequestedCreate: ($) => {
      if (isCreating($.model.submission)) {
        return $.model;
      }
      const form = AuctionForm.submit($.model.form);
      const auction = AuctionForm.validate(form).value.pipe(
        Option.flatMap(decodeTerms),
        Option.map(({ title, startingPrice, minimumRaise, minutes }) => ({
          title,
          terms: { startingPrice, minimumRaise, duration: Duration.minutes(minutes) },
        })),
      );
      return Option.match(auction, {
        onNone: () => $.evolve({ form: () => form }),
        onSome: (auction) =>
          $.evolve({ form: () => form, submission: () => Submission.Busy() }).run(
            CreateAuction.make(auction),
          ),
      });
    },
    SucceededCreate: ($, { auctionId }) =>
      $.emit(CreateAuctionPageEvents.CreatedAuction({ auctionId })),
    FailedCreate: ($, { error }) =>
      isCreating($.model.submission)
        ? $.evolve({ submission: () => Submission.Failed({ error }) })
        : $.model,
  },
  head: () => [Head.title('New auction')],
});
