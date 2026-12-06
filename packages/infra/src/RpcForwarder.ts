import { rpcPath } from '@sellmylot/contracts/AppRpcs';
import { env } from 'cloudflare:workers';

const isRpcRequest = (request: Request) => {
  const { pathname } = new URL(request.url);
  return pathname === rpcPath || pathname.startsWith(`${rpcPath}/`);
};

export default {
  fetch: (request) =>
    isRpcRequest(request) ? env.BACKEND.fetch(request) : new Response(null, { status: 404 }),
} satisfies ExportedHandler;
