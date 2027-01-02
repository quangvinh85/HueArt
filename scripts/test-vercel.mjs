import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
await import('./build-banner-gateway.mjs');
await build({entryPoints:['server/worker.ts'],outfile:'.work-tests/vercel-worker.mjs',bundle:true,platform:'node',format:'esm'});
await build({entryPoints:['server/vercelProxy.ts'],outfile:'.work-tests/vercel-proxy.mjs',bundle:true,platform:'node',format:'esm'});
await build({entryPoints:['api/backend.ts'],outfile:'.work-tests/vercel-handler.mjs',bundle:true,packages:'external',platform:'node',format:'esm'});
await build({entryPoints:['server/zaloConnect.ts'],outfile:'.work-tests/zalo-connect.mjs',bundle:true,platform:'node',format:'esm'});
execFileSync(process.execPath,['tests/vercel-proxy.test.mjs'],{stdio:'inherit'});
execFileSync(process.execPath,['tests/banner-gateway.test.mjs'],{stdio:'inherit'});
execFileSync(process.execPath,['tests/zalo-connect.test.mjs'],{stdio:'inherit'});
execFileSync(process.execPath,['tests/zalo-gateway.test.mjs'],{stdio:'inherit'});
execFileSync(process.execPath,['tests/revenue-gateway.test.mjs'],{stdio:'inherit'});
execFileSync(process.execPath,['tests/library-pricing-gateway.test.mjs'],{stdio:'inherit'});

execFileSync(process.execPath,['tests/collection-gateway.test.mjs'],{stdio:'inherit'});

execFileSync(process.execPath,['tests/photo-quality-gateway.test.mjs'],{stdio:'inherit'});
