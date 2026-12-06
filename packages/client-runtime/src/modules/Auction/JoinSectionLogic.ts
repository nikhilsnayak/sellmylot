import { JoinAuctionError } from '@sellmylot/contracts/modules/Auction/Errors';
import { AuctionId, BidderName } from '@sellmylot/contracts/modules/Auction/Schemas';
import { Effect, Option, Schema, SchemaTransformation } from 'effect';
import { Command, Component, UiSchema, UiStruct, Validation } from 'effect/ui';

import { RequestError, requestErrorMessage } from '#lib/rpc/RequestError.ts';
import { withRequestPolicy } from '#lib/rpc/RequestPolicy.ts';

import { AppRpcClient } from '../../AppRpcClient.ts';

const NameInput = Schema.Trim.pipe(
  Schema.decodeTo(
    BidderName,
    SchemaTransformation.transform({
      decode: (name) => name.normalize('NFC'),
      encode: (name) => name,
    }),
  ),
);

const decodeName = Schema.decodeOption(NameInput);

export const JoinForm = Validation.make({
  name: {
    required: 'Enter your name',
    isEmpty: (value) => value.trim() === '',
    rules: [Validation.Rule.fromSchema(NameInput, 'Use at most 40 characters')],
  },
});

export const JoinAuctionFailure = Schema.Union([JoinAuctionError, RequestError]);
export type JoinAuctionFailure = typeof JoinAuctionFailure.Type;

export const joinAuctionErrorMessage = (error: JoinAuctionFailure) => {
  switch (error._tag) {
    case 'AuctionNotFound':
      return "This auction doesn't exist.";
    case 'AuctionClosed':
      return 'This auction has ended.';
    case 'HostCannotJoin':
      return 'You are hosting this auction, so you cannot bid in it.';
    case 'BidderNameTaken':
      return 'Someone in this auction already has that name';
    default:
      return requestErrorMessage(error);
  }
};

export const JoinSectionMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  RequestedJoin: {},
  SucceededJoin: {},
  FailedJoin: { error: JoinAuctionFailure },
});
export type JoinSectionMessage = typeof JoinSectionMessage.Type;

export class JoinAuction extends Command.Service<JoinAuction>()('Auction/JoinAuction', {
  args: { auctionId: AuctionId, name: BidderName },
  success: JoinSectionMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* AppRpcClient;
      return ({ auctionId, name }) =>
        client['Auction.Join']({ auctionId, name }).pipe(
          withRequestPolicy,
          Effect.match({
            onSuccess: () => JoinSectionMessage.SucceededJoin(),
            onFailure: (error) => JoinSectionMessage.FailedJoin({ error }),
          }),
        );
    }),
  );
}

export const JoinSectionLayer = JoinAuction.layer;

const Joining = UiSchema.TaggedEnum({
  Idle: {},
  Busy: {},
  Joined: {},
  Failed: { error: JoinAuctionFailure },
});
type Joining = typeof Joining.Type;

export const isJoinLocked = (joining: Joining) =>
  joining._tag !== 'Idle' && joining._tag !== 'Failed';

export const JoinSectionLogic = Component.define({
  name: 'JoinSection',
  props: Schema.Struct({ auctionId: AuctionId }),
  model: Schema.Struct({ form: JoinForm.State, joining: Joining }),
  message: JoinSectionMessage,
  restore: (model) =>
    UiStruct.evolve(model, {
      joining: (joining) => (isJoinLocked(joining) ? Joining.Idle() : joining),
    }),
}).logic({
  init: () => ({ form: JoinForm.init({ name: '' }), joining: Joining.Idle() }),
  update: {
    UpdatedName: ($, { value }) =>
      isJoinLocked($.model.joining)
        ? $.model
        : $.evolve({
            form: (form) => JoinForm.change(form, 'name', value),
            joining: () => Joining.Idle(),
          }),
    RequestedJoin: ($) => {
      if (isJoinLocked($.model.joining)) {
        return $.model;
      }
      const form = JoinForm.submit($.model.form);
      return Option.match(
        JoinForm.validate(form).value.pipe(Option.flatMap(({ name }) => decodeName(name))),
        {
          onNone: () => $.evolve({ form: () => form }),
          onSome: (name) =>
            $.evolve({ form: () => form, joining: () => Joining.Busy() }).run(
              JoinAuction.make({ auctionId: $.props.auctionId, name }),
            ),
        },
      );
    },
    SucceededJoin: ($) => $.evolve({ joining: () => Joining.Joined() }),
    FailedJoin: ($, { error }) => {
      if (!isJoinLocked($.model.joining)) {
        return $.model;
      }
      return error._tag === 'BidderNameTaken'
        ? $.evolve({
            form: (form) => JoinForm.reject(form, { name: [joinAuctionErrorMessage(error)] }),
            joining: () => Joining.Idle(),
          })
        : $.evolve({ joining: () => Joining.Failed({ error }) });
    },
  },
});
