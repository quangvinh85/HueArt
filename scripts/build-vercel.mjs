await import('./optimize-images.mjs');
await import('./build-banner-gateway.mjs');
import {execFileSync} from 'node:child_process';
execFileSync(process.execPath,['node_modules/vite/bin/vite.js','build'],{stdio:'inherit',env:{...process.env,VITE_VERCEL_BUILD:'true'}});
