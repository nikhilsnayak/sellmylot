import { AppRpcSerialization, AppRpcs, rpcPath } from '@sellmylot/contracts/AppRpcs';
import { Context, Layer } from 'effect';
import { RpcClient } from 'effect/rpc';

export class AppRpcClient extends Context.Service<AppRpcClient>()(
  '@sellmylot/client-runtime/AppRpcClient',
  { make: RpcClient.make(AppRpcs) },
) {
  static readonly layer = Layer.effect(this, this.make);

  static readonly layerHttp = this.layer.pipe(
    Layer.provide(RpcClient.layerProtocolHttp({ url: rpcPath })),
    Layer.provide(AppRpcSerialization),
  );
}
