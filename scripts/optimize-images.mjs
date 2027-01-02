import {stat} from 'node:fs/promises';
import originals from '../server/originals-manifest.json' with {type:'json'};
for(const item of originals)for(const width of [160,480,960])await stat(`public/images/preview-v2/${item.filename.replace('.jpg','')}-${width}.jpg`);
for(const item of originals)for(const size of [960,1920])await stat(`public/images/preview-v3/${item.filename.replace('.jpg','')}-${size}.jpg`);
console.log('Public image assets: watermarked preview-v3 derivatives up to 1920 pixels; legacy fallbacks retained.');
