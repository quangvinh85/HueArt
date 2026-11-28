import {execFileSync} from 'node:child_process';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const manifest=JSON.parse(await readFile('server/originals-manifest.json','utf8'));
const out=resolve('.work-tests/private-catalogue-originals');
await mkdir(out,{recursive:true});
const report=[];
for(const item of manifest){
 if(!/^[a-z0-9-]+\.jpg$/.test(item.filename))throw new Error('Unexpected original filename');
 const bytes=execFileSync('git',['show','74e3383^:public/images/hue/'+item.filename],{maxBuffer:30*1048576});
 const sha256=createHash('sha256').update(bytes).digest('hex');
 if(sha256!==item.sha256||bytes.length!==item.size)throw new Error('Original checksum mismatch: '+item.id);
 await writeFile(join(out,item.filename),bytes,{mode:0o600});report.push({id:item.id,sha256,bytes:bytes.length});
}
await writeFile(join(out,'checksums.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({recovered:report.length,bytes:report.reduce((n,item)=>n+item.bytes,0),directory:out}));
