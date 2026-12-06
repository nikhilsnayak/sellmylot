import { AppRpcClient } from '@sellmylot/client-runtime/AppRpcClient';
import { Effect, Layer } from 'effect';
import { SecureRandom } from 'effect/crypto';
import { FetchHttpClient } from 'effect/http';
import { Router } from 'effect/ui';
import { BrowserHost, BrowserRouter } from 'effect/ui/html';

import { App } from './App.ts';
import { AppRoute } from './Routes.ts';

import '@fontsource-variable/inter';

import './Global.css';

const PlatformLayer = Layer.mergeAll(SecureRandom.layerWebCrypto, AppRpcClient.layerHttp).pipe(
  Layer.provide(FetchHttpClient.layer),
);

const root = document.getElementById('app');
if (!root) {
  throw new Error('Missing app element');
}
const Main = BrowserHost.mount(App, Router.props(AppRoute), root).pipe(
  Layer.provide(BrowserRouter.layer({ routes: AppRoute })),
  Layer.provide(PlatformLayer),
);

Layer.launch(Main).pipe(Effect.runFork);
