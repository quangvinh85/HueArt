import {build} from 'esbuild';
await build({entryPoints:['server/bannerGateway.ts'],outfile:'server/banner-gateway.generated.mjs',bundle:true,packages:'external',platform:'node',format:'esm',target:'node24'});
