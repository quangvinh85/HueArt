import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
execFileSync(process.execPath,['--test','tests/mascot-guide.test.mjs'],{stdio:'inherit'});
await build({entryPoints:['tests/mascot-render.tsx'],outfile:'.work-tests/mascot-render.mjs',bundle:true,platform:'node',format:'esm',packages:'external',loader:{'.css':'empty'},define:{'import.meta.env':JSON.stringify({VITE_VERCEL_BUILD:'true'})}});
execFileSync(process.execPath,['.work-tests/mascot-render.mjs'],{stdio:'inherit'});
