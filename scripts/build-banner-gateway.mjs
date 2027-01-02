import {build} from 'esbuild';
await build({entryPoints:['server/libraryPricingGateway.ts'],outfile:'server/library-pricing-gateway.generated.mjs',bundle:true,packages:'external',platform:'node',format:'esm',target:'node24'});
await build({entryPoints:['server/bannerGateway.ts'],outfile:'server/banner-gateway.generated.mjs',bundle:true,packages:'external',platform:'node',format:'esm',target:'node24'});
await build({entryPoints:['server/zaloGateway.ts'],outfile:'server/zalo-gateway.generated.mjs',bundle:true,packages:'external',platform:'node',format:'esm',target:'node24'});
await build({entryPoints:['server/revenueGateway.ts'],outfile:'server/revenue-gateway.generated.mjs',bundle:true,packages:'external',platform:'node',format:'esm',target:'node24'});

await build({entryPoints:['server/collectionGateway.ts'],outfile:'server/collection-gateway.generated.mjs',bundle:true,packages:'external',platform:'node',format:'esm',target:'node24'});

await build({entryPoints:['server/photoQualityGateway.ts'],outfile:'server/photo-quality-gateway.generated.mjs',bundle:true,packages:'external',platform:'node',format:'esm',target:'node24'});
