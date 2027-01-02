const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createRequire}=require('node:module');
const {pathToFileURL}=require('node:url');
const {pipeline,finished}=require('node:stream/promises');
const {Readable,Writable}=require('node:stream');
const {createWriteStream}=require('node:fs');
const assert=require('node:assert/strict');

class CaptureResponse extends Writable{
 statusCode=200;headersSent=false;chunks=[];headers=new Map();
 setHeader(name,value){this.headers.set(name.toLowerCase(),value);}
 _write(chunk,encoding,done){this.headersSent=true;this.chunks.push(Buffer.from(chunk));done();}
}
(async()=>{
 const tools=path.resolve(process.argv[2]||'.');
 const load=createRequire(path.join(tools,'package.json'));
 const {build}=load('@vercel/node');const {FileFsRef}=load('@vercel/build-utils');
 const source=process.cwd();await import(pathToFileURL(path.join(source,'scripts/build-banner-gateway.mjs')).href);const temp=await fs.mkdtemp(path.join(os.tmpdir(),'hueart-vercel-'));
 const workPath=path.join(temp,'project'),out=path.join(temp,'artifact');
 const originalFetch=globalThis.fetch;
 const keys=['HUEART_BACKEND_URL','HUEART_BACKEND_SERVICE_TOKEN','HUEART_BACKEND_BRIDGE_TOKEN','HUEART_PUBLIC_HOSTS','HUEART_BANNERS_ENABLED','BLOB_READ_WRITE_TOKEN'];
 const saved=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 try{
  // Use real dependency files: tracing a directory junction produces a non-portable artifact.
  await fs.mkdir(workPath,{recursive:true});await fs.cp(path.join(source,'node_modules'),path.join(workPath,'node_modules'),{recursive:true,dereference:true});
  const names=['api/backend.ts','api/tsconfig.json','package.json','tsconfig.json']; for(const dir of ['server','src'])for(const name of await fs.readdir(path.join(source,dir),{recursive:true}))if(/\.(ts|tsx|json|mjs)$/.test(name))names.push(dir+'/'+name.replaceAll('\\','/')); const files={};for(const name of names)files[name]=new FileFsRef({fsPath:path.join(source,name)});
  const result=await build({files,entrypoint:'api/backend.ts',workPath,config:{functions:{'api/backend.ts':{installCommand:''}},projectSettings:{nodeVersion:'24.x'}},meta:{isDev:false}});
  assert.equal(result.output.runtime,'nodejs24.x');console.log('Compiler completed; packaging runtime files.');
  for(const[name,file]of Object.entries(result.output.files)){
   let artifactName=name;
   if(path.isAbsolute(name)){
    const root=[workPath,source].find(dir=>path.resolve(name).startsWith(dir+path.sep));
    assert.ok(root,'Unexpected absolute artifact path: '+name);artifactName=path.relative(root,name);
   }
   const target=path.resolve(out,artifactName);assert.ok(target.startsWith(out+path.sep),'Unexpected artifact path: '+name);
   await fs.mkdir(path.dirname(target),{recursive:true});try{await pipeline(file.toStream(),createWriteStream(target));}catch(error){console.error('Failed runtime file:',name);throw error;}
  }
  const {default:handler}=await import(pathToFileURL(path.join(out,'api/backend.js')).href);
  assert.equal(typeof handler,'function');
  Object.assign(process.env,{HUEART_BACKEND_URL:'https://backend.example',HUEART_BACKEND_SERVICE_TOKEN:'fixture-service-only',HUEART_BACKEND_BRIDGE_TOKEN:'cd'.repeat(32),HUEART_PUBLIC_HOSTS:''});
  globalThis.fetch=async(url,init)=>{assert.equal(init.headers.get('Authorization'),'Bearer '+'cd'.repeat(32));if(['/api/admin/submissions','/api/admin/catalog'].includes(new URL(url).pathname))return Response.json({error:'sign in'},{status:401});assert.equal(new URL(url).pathname,'/api/session');return Response.json({isAdmin:false,ownerAuthenticated:true});};
  const req=Readable.from([]);Object.assign(req,{method:'GET',url:'/api/backend?__hueart_route=session',headers:{host:'preview.example'}});
  const res=new CaptureResponse();await handler(req,res);await finished(res);
  assert.equal(res.statusCode,200);assert.equal(JSON.parse(Buffer.concat(res.chunks).toString()).ownerAuthenticated,true);
  const setupReq=Readable.from([]);Object.assign(setupReq,{method:'POST',url:'/api/backend?__hueart_route=admin/zalo-connect',headers:{host:'preview.example',origin:'https://preview.example'},body:{action:'verify',token:'fixture-token-only'}});const setupRes=new CaptureResponse();await handler(setupReq,setupRes);await finished(setupRes);assert.equal(setupRes.statusCode,401,'compiled Zalo setup route requires the existing admin session');
  process.env.BLOB_READ_WRITE_TOKEN='fixture-private-token';const notifyReq=Readable.from([]);Object.assign(notifyReq,{method:'GET',url:'/api/backend?__hueart_route=admin/zalo-notifications',headers:{host:'preview.example'}});const notifyRes=new CaptureResponse();await handler(notifyReq,notifyRes);await finished(notifyRes);assert.equal(notifyRes.statusCode,401,'compiled direct Zalo sender requires the existing admin session before Blob access');
  const revenueReq=Readable.from([]);Object.assign(revenueReq,{method:'GET',url:'/api/backend?__hueart_route=admin/submissions',headers:{host:'preview.example'}});const revenueRes=new CaptureResponse();await handler(revenueReq,revenueRes);await finished(revenueRes);assert.equal(revenueRes.statusCode,401,'compiled revenue consent adapter requires backend authentication before Blob reads');
  const collectionReq=Readable.from([]);Object.assign(collectionReq,{method:'GET',url:'/api/backend?__hueart_route=admin/catalog',headers:{host:'preview.example'}});const collectionRes=new CaptureResponse();await handler(collectionReq,collectionRes);await finished(collectionRes);assert.equal(collectionRes.statusCode,401,'compiled collection adapter requires backend authentication before reading private storage');
  const photoReq=Readable.from([]);Object.assign(photoReq,{method:'POST',url:'/api/backend?__hueart_route=admin/photo-previews/submission-12345678-1234-4234-8234-123456789abc',headers:{host:'preview.example',origin:'https://preview.example'},body:{}});const photoRes=new CaptureResponse();await handler(photoReq,photoRes);await finished(photoRes);assert.equal(photoRes.statusCode,401,'compiled photo quality adapter loads Sharp and requires staff authentication before private image access');
  const pricesReq=Readable.from([]);Object.assign(pricesReq,{method:'GET',url:'/api/backend?__hueart_route=admin/library-prices/submission-12345678-1234-4234-8234-123456789abc',headers:{host:'preview.example'}});const pricesRes=new CaptureResponse();await handler(pricesReq,pricesRes);await finished(pricesRes);assert.equal(pricesRes.statusCode,401,'compiled library pricing adapter requires backend authentication before reading version storage');
  process.env.HUEART_BANNERS_ENABLED='true';delete process.env.BLOB_READ_WRITE_TOKEN;const addonReq=Readable.from([]);Object.assign(addonReq,{method:'GET',url:'/api/backend?__hueart_route=homepage-settings',headers:{host:'preview.example'}});const addonRes=new CaptureResponse();await handler(addonReq,addonRes);await finished(addonRes);assert.equal(addonRes.statusCode,503);console.log('Vercel function artifact: legacy proxy and banner addon runtime passed.');
 }finally{
  globalThis.fetch=originalFetch;
  for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}
  if(path.dirname(path.resolve(temp))!==path.resolve(os.tmpdir())||!path.basename(temp).startsWith('hueart-vercel-'))throw new Error('Unexpected build cleanup directory');await fs.rm(temp,{recursive:true,force:true});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
