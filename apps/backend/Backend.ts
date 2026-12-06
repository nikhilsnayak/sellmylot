import * as Cloudflare from '@alchemy.run/cloudflare';
import * as AlchemyCloudflareCluster from '@effect/platform-cloudflare/AlchemyCloudflareCluster';
import { compatibility } from '@sellmylot/infra/Compatibility';
import { Config, Effect, Layer, Logger } from 'effect';

import { snakeCaseColumns } from '#lib/db/ColumnNames.ts';
import { Auction, AuctionLayer } from '#modules/Auction/Auction.ts';

import { HttpApp } from './src/AppLayer.ts';

const LogFormat = Config.Literals(['json', 'pretty'], 'LOG_FORMAT').pipe(
  Config.withDefault('json'),
);

export default class Backend extends Cloudflare.Worker<Backend>()(
  'Backend',
  {
    main: import.meta.url,
    compatibility,
    workersDev: false,
  },
  Effect.gen(function* () {
    const logFormat = yield* LogFormat;
    const loggers = new Set([logFormat === 'pretty' ? Logger.consolePretty() : Logger.consoleJson]);
    const cluster = yield* AlchemyCloudflareCluster.make({
      entities: [Auction],
      layer: Layer.merge(AuctionLayer, HttpApp.layer),
      durableObjectSqlClient: snakeCaseColumns,
    });
    return {
      fetch: cluster
        .provide(Effect.flatten(HttpApp))
        .pipe(Effect.provideService(Logger.CurrentLoggers, loggers)),
    };
  }).pipe(Effect.provide(Cloudflare.Telemetry())),
) {}
