import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import originals from '../server/originals-manifest.json' with {type:'json'};
const source=process.argv[2];if(!source)throw new Error('Pass an authorized PRIVATE original-image directory. No public images are used as sources.');
await build({entryPoints:['server/highQualityPhotos.ts'],outfile:'.work-tests/quality-photo-renderer.mjs',bundle:true,platform:'node',format:'esm',packages:'external'});
const {highQualityPhotos}=await import('../.work-tests/quality-photo-renderer.mjs');
await mkdir('public/images/preview-v3',{recursive:true});
for(const original of originals){
 const bytes=await readFile(resolve(source,original.filename));if(createHash('sha256').update(bytes).digest('hex')!==original.sha256)throw new Error('Original hash mismatch: '+original.id);
 for(const preview of await highQualityPhotos(bytes)){await writeFile('public/images/preview-v3/'+original.filename.replace('.jpg','')+'-'+preview.size+'.jpg',preview.bytes);}
 console.log('Watermarked previews ready:',original.id);
}
