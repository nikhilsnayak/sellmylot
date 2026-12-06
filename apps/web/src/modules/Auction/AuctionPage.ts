import { requestErrorMessage } from '@sellmylot/client-runtime/lib/rpc/RequestError';
import {
  AuctionPageLayer,
  AuctionPageLogic,
  AuctionPageMessage,
} from '@sellmylot/client-runtime/modules/Auction/AuctionPageLogic';
import { WatchedAuction } from '@sellmylot/client-runtime/modules/Auction/Queries';
import * as stylex from '@stylexjs/stylex';
import { Cause, Option, Result } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Button } from 'effect/ui/kit';

import { button } from '#theme/controls.ts';
import { animations } from '#theme/motion.ts';
import { surface } from '#theme/surfaces.ts';
import { space, text } from '#theme/tokens.stylex.ts';

import { AppRoute } from '../../Routes.ts';
import { AuctionSkeleton } from './AuctionSkeleton.ts';
import { AuctionStage } from './AuctionStage.ts';
import { ReloadPageLayer } from './ReloadPage.ts';

export const AuctionPage = Html.component(AuctionPageLogic)
  .make({
    view: (h) =>
      h.section.attrs(stylex.attrs(styles.page)).children(
        AsyncResult.match(h.queries.auction, {
          onInitial: () =>
            h.div
              .attr('role', 'status')
              .attr('aria-label', 'Loading auction')
              .children(AuctionSkeleton(h, { props: {} })),
          onFailure: ({ cause, previousSuccess }) =>
            Option.match(
              Option.flatMap(previousSuccess, ({ value }) =>
                value._tag === 'Unreachable' ? Option.none() : Option.some(value.view),
              ),
              {
                onSome: (view) =>
                  h.div.attrs(stylex.attrs(styles.page)).children(
                    h.div
                      .attr('role', 'alert')
                      .attrs(stylex.attrs(surface.card, styles.banner, animations.enter))
                      .children(
                        h.p.children('Live updates stopped. Reload to rejoin the auction.'),
                        Button(h, { onPress: AuctionPageMessage.RequestedReload() })
                          .attrs(stylex.attrs(button.base, button.primary))
                          .children('Reload'),
                      ),
                    AuctionStage(h, { props: { view, connection: 'Stopped' } }),
                  ),
                onNone: () => {
                  const error = Option.getOrUndefined(Result.getSuccess(Cause.findError(cause)));
                  return error?._tag === 'AuctionNotFound'
                    ? h.div
                        .attrs(stylex.attrs(surface.card, styles.empty, animations.enter))
                        .children(
                          h.h1.attrs(stylex.attrs(styles.emptyTitle)).children('Auction not found'),
                          h.p
                            .attrs(stylex.attrs(surface.muted))
                            .children(
                              'Check the link you were sent. You can also run your own auction.',
                            ),
                          h.a
                            .attr('href', AppRoute.Home.href())
                            .attrs(stylex.attrs(button.base, button.primary, styles.action))
                            .children('Create an auction'),
                        )
                    : h.div
                        .attr('role', 'alert')
                        .attrs(stylex.attrs(surface.card, styles.empty, animations.enter))
                        .children(
                          h.h1
                            .attrs(stylex.attrs(styles.emptyTitle))
                            .children("Couldn't load this auction"),
                          h.p
                            .attrs(stylex.attrs(surface.muted))
                            .children(
                              error === undefined
                                ? "This auction couldn't be loaded."
                                : requestErrorMessage(error),
                            ),
                          Button(h, { onPress: AuctionPageMessage.RequestedReload() })
                            .attrs(stylex.attrs(button.base, button.secondary, styles.action))
                            .children('Reload'),
                        );
                },
              },
            ),
          onSuccess: ({ value }) =>
            WatchedAuction.match(value, {
              Connected: ({ view }) =>
                AuctionStage(h, { props: { view, connection: 'Connected' } }),
              Reconnecting: ({ view }) =>
                AuctionStage(h, { props: { view, connection: 'Reconnecting' } }),
              Unreachable: () =>
                h.div
                  .attrs(stylex.attrs(styles.page))
                  .children(
                    h.p
                      .attr('role', 'status')
                      .attrs(stylex.attrs(surface.notice, animations.enter))
                      .children("Can't reach SellMyLot. Trying again…"),
                    AuctionSkeleton(h, { props: {} }),
                  ),
            }),
        }),
      ),
  })
  .pipe(Component.provide([AuctionPageLayer, ReloadPageLayer]));

const styles = stylex.create({
  page: { display: 'flex', flexDirection: 'column', gap: space.md, flex: '1 1 0', minHeight: 0 },
  banner: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  empty: {
    justifyItems: 'center',
    gap: space.sm,
    maxWidth: '28rem',
    marginInline: 'auto',
    marginTop: space.lg,
    textAlign: 'center',
  },
  emptyTitle: { fontSize: text.title, fontWeight: 600 },
  action: { marginTop: space.xs, textDecoration: 'none' },
});
