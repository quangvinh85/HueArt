import test from 'node:test';
import assert from 'node:assert/strict';
import {zaloConnect} from '../.work-tests/zalo-connect.mjs';
const origin='https://shop.example',token='123456:fixture-token-only',code='HUEART-123456ABCDEF';
const config={backendUrl:'https://old.example',serviceToken:'fixture-service',bridgeToken:'ab'.repeat(32)};
const message=(kind='GROUP',text=code,date=Date.now())=>({event_name:'message.text.received',message:{date,chat:{id:kind==='GROUP'?'group-verified':'person-verified',chat_type:kind},from:{display_name:'Owner',is_bot:false},text}});
function fixture(){
 const calls=[],state={admin:true,temporary:false,canJoin:true,webhook:'',events:[],fail:false};
 const send=async(url,init)=>{
  calls.push({url:String(url),method:init.method,body:init.body});
  if(new URL(url).hostname==='old.example'){assert.equal(new URL(url).pathname,'/api/session');assert.equal(init.method,'GET');assert.equal(init.headers.get('Authorization'),'Bearer '+config.bridgeToken);assert.equal(init.headers.get('oai-authenticated-user-id'),null);return Response.json({isAdmin:state.admin,role:'admin',mustChangePassword:state.temporary});}
  assert.equal(new URL(url).origin,'https://bot-api.zaloplatforms.com');assert.equal(init.method,'POST');assert.equal(init.redirect,'error');assert.ok(init.signal);
  if(state.fail)throw new Error('Network failed '+url);
  const method=String(url).split('/').at(-1);assert.ok(['getMe','getWebhookInfo','getUpdates'].includes(method),'setup never sends messages or changes webhooks');
  if(method==='getUpdates'&&state.events[0]?.providerError){const error_code=state.events.shift().providerError;return Response.json({ok:false,error_code,description:'Untrusted upstream '+token},{status:200});}
  return Response.json({ok:true,result:method==='getMe'?{account_name:'Bot HueArt',can_join_groups:state.canJoin}:method==='getWebhookInfo'?{url:state.webhook}:state.events.shift()||{}});
 };
 const run=(body={action:'verify',token},options={})=>zaloConnect(new Request(origin+'/api/admin/zalo-connect',{method:'POST',headers:{Origin:origin,Cookie:'__Host-hueart_admin='+('cd'.repeat(32)),'oai-authenticated-user-id':'untrusted',...options.headers},body:JSON.stringify(body)}),config,send);
 return {state,calls,run,send};
}
test('setup is isolated and requires the existing authenticated admin session and Origin',async()=>{
 const f=fixture();assert.equal(await zaloConnect(new Request(origin+'/api/orders'),config,f.send),null);assert.equal(f.calls.length,0);
 assert.equal((await f.run(undefined,{headers:{Origin:'https://evil.example'}})).status,403);assert.equal(f.calls.length,0);
 f.state.admin=false;assert.equal((await f.run()).status,401);assert.equal(f.calls.length,1);
 f.state.admin=true;f.state.temporary=true;assert.equal((await f.run()).status,403);assert.equal(f.calls.length,2);
});
test('verify exposes only bot name and actual group capability, never credentials',async()=>{
 const f=fixture();f.state.canJoin=false;const response=await f.run();assert.equal(response.status,200);assert.deepEqual(await response.json(),{name:'Bot HueArt',canJoinGroups:false});
 assert.equal((await f.run({action:'verify',token:'https://evil.example/secret'})).status,400);
});
test('group setup refuses bots without group access before reading messages',async()=>{
 const f=fixture();f.state.canJoin=false;assert.equal((await f.run({action:'discover',token,code,kind:'GROUP'})).status,409);assert.ok(!f.calls.some(call=>call.url.endsWith('getUpdates')));
});
test('group discovery skips unrelated private, stale and wrong-code events and selects only the matching group',async()=>{
 const f=fixture();f.state.events=[message('PRIVATE'),message('GROUP',code,Date.now()-700000),message('GROUP','unrelated'),message()];
 const response=await f.run({action:'discover',token,code,kind:'GROUP'});assert.equal(response.status,200);assert.deepEqual(await response.json(),{chatId:'group-verified',kind:'GROUP',name:'Nhóm Zalo đã xác nhận'});
});
test('existing webhooks are preserved, rather than disabled to find a group',async()=>{
 const f=fixture();f.state.webhook='https://another-service.example/hook';const response=await f.run({action:'discover',token,code,kind:'GROUP'});assert.equal(response.status,409);assert.ok(!f.calls.some(call=>call.url.endsWith('getUpdates')));
});
test('group discovery fails closed when only private or mismatched messages exist',async()=>{
 const f=fixture();f.state.events=[message('PRIVATE'),message('GROUP','wrong')];const response=await f.run({action:'discover',token,code,kind:'GROUP'});assert.equal(response.status,404);assert.equal('chatId' in await response.json(),false);
});
test('personal discovery uses the same challenge and does not require group access',async()=>{
 const f=fixture();f.state.canJoin=false;f.state.events=[message('PRIVATE')];const response=await f.run({action:'discover',token,code,kind:'PRIVATE'});assert.equal(response.status,200);assert.equal((await response.json()).chatId,'person-verified');
});
test('provider exceptions do not expose a token or credential-bearing URL',async()=>{
 const f=fixture();f.state.fail=true;const response=await f.run();assert.equal(response.status,502);const body=await response.text();assert.equal(body.includes(token),false);assert.equal(body.includes('zaloplatforms.com'),false);
});

test('Zalo 408 is an empty poll and a following matching event can still pair',async()=>{
 const f=fixture();f.state.events=[{providerError:408},message('PRIVATE')];
 const response=await f.run({action:'discover',token,code,kind:'PRIVATE'});
 assert.equal(response.status,200);assert.equal((await response.json()).chatId,'person-verified');
});

test('background listening returns pending after one bounded empty poll, then pairs a later message',async()=>{
 const f=fixture();f.state.events=[{providerError:408}];
 const input={action:'discover',token,code,kind:'PRIVATE',listen:true};
 const pending=await f.run(input);assert.equal(pending.status,202);assert.deepEqual(await pending.json(),{pending:true});
 const polls=f.calls.filter(call=>call.url.endsWith('/getUpdates'));assert.equal(polls.length,1);assert.equal(JSON.parse(polls[0].body).timeout,'5');
 f.state.events=[message('PRIVATE')];const paired=await f.run(input);assert.equal(paired.status,200);assert.equal((await paired.json()).chatId,'person-verified');
});

test('background listening never accepts a wrong challenge and preserves active webhooks',async()=>{
 const f=fixture();const input={action:'discover',token,code,kind:'PRIVATE',listen:true};
 f.state.events=[message('PRIVATE','wrong')];assert.equal((await f.run(input)).status,202);
 f.state.webhook='https://other.example/webhook';assert.equal((await f.run(input)).status,409);
 assert.equal(f.calls.filter(call=>call.url.endsWith('/getUpdates')).length,1);
});

test('provider failures expose only a safe code, not raw descriptions or credentials',async()=>{
 for(const providerError of [401,403,409,429,503]){
  const f=fixture();f.state.events=[{providerError}];
  const response=await f.run({action:'discover',token,code,kind:'PRIVATE',listen:true});
  assert.ok(response.status>=400);const body=await response.text();assert.equal(body.includes(token),false);assert.equal(body.includes('Untrusted'),false);
 }
});
