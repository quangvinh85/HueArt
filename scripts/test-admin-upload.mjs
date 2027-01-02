import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
await build({entryPoints:['tests/admin-upload-batch.test.ts'],outfile:'.work-tests/admin-upload-batch.test.mjs',bundle:true,platform:'node',format:'esm',packages:'external'});
execFileSync(process.execPath,['--test','.work-tests/admin-upload-batch.test.mjs'],{stdio:'inherit'});
