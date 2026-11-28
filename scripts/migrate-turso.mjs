import {createClient} from '@libsql/client';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

// Explicit provisioning command only; request handlers never create/reset tables.
export async function applyMigrations(client,directory=new URL('../drizzle/',import.meta.url)){
 const tables=await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name!='_hueart_migrations'");
 const ledger=await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='_hueart_migrations'");
 if(tables.rows.length&&!ledger.rows.length)throw new Error('Refusing to modify a nonempty database without a verified migration ledger');
 await client.execute('CREATE TABLE IF NOT EXISTS _hueart_migrations (name TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at TEXT NOT NULL)');
 let applied=0;
 for(const name of (await readdir(directory)).filter(name=>/^\d+_.*\.sql$/.test(name)).sort()){
  const sql=await readFile(new URL(name,directory),'utf8'),hash=createHash('sha256').update(sql.replace(/\r\n/g,'\n')).digest('hex');
  const tx=await client.transaction('write');
  try{
   const previous=await tx.execute({sql:'SELECT sha256 FROM _hueart_migrations WHERE name=?',args:[name]});
   if(previous.rows.length){if(previous.rows[0].sha256!==hash)throw new Error('Applied migration checksum changed: '+name);}
   else{await tx.executeMultiple(sql);await tx.execute({sql:'INSERT INTO _hueart_migrations (name,sha256,applied_at) VALUES (?,?,?)',args:[name,hash,new Date().toISOString()]});applied++;}
   await tx.commit();
  }catch(error){await tx.rollback();throw error;}finally{tx.close();}
 }
 return {applied};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const {TURSO_DATABASE_URL:url,TURSO_AUTH_TOKEN:authToken}=process.env;
 if(!url||!authToken||!['libsql:','https:'].includes(new URL(url).protocol))throw new Error('Configure the remote Turso URL and token in your environment');
 const client=createClient({url,authToken});
 try{console.log(JSON.stringify(await applyMigrations(client)));}finally{client.close();}
}
