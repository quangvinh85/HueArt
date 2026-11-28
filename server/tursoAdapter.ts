import {createClient,type Client,type InValue} from '@libsql/client/web';

// Preserve the existing prepared-statement/optimistic concurrency semantics.
export function tursoDatabase(client:Client){
 return {prepare(sql:string){
  const statement=(args:InValue[])=>{
   const execute=async()=>{const result=await client.execute({sql,args});return {result,rows:result.rows.map(row=>Object.fromEntries(result.columns.map((column,index)=>[column,row[index]])))};};
   return {
    bind(...values:unknown[]){return statement(values as InValue[]);},
    async first<T=any>():Promise<T|null>{return ((await execute()).rows[0] as T)||null;},
    async all<T=any>(){return {results:(await execute()).rows as T[]};},
    async run(){return {meta:{changes:(await execute()).result.rowsAffected}};},
   };
  };
  return statement([]);
 }};
}
export function connectTurso(url:string,authToken:string){
 const parsed=new URL(url);
 if(!['libsql:','https:'].includes(parsed.protocol)||parsed.username||parsed.password||!authToken)throw new Error('Invalid remote database configuration');
 return tursoDatabase(createClient({url,authToken,intMode:'number'}));
}
