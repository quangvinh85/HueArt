import {build} from 'esbuild';
// Bundle the Worker module graph for Node so extensionless Worker imports do
// not reach the Vercel runtime. Keep SDK dependencies external for file tracing.
await build({entryPoints:['server/nativeBackend.ts'],outfile:'server/native-backend.generated.mjs',bundle:true,packages:'external',platform:'node',format:'esm',target:'node24'});
