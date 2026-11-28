import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
await build({entryPoints:['server/nativeBackend.ts','server/blobBucket.ts','server/tursoAdapter.ts'],outdir:'.work-tests/native-tests',outExtension:{'.js':'.mjs'},bundle:true,packages:'external',platform:'node',format:'esm'});
execFileSync(process.execPath,['tests/native-backend.test.mjs'],{stdio:'inherit'});
