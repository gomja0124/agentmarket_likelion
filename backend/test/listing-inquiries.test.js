import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiServer } from '../server/app.js';

const buyer='00000000-0000-4000-8000-000000000031';
const seller='00000000-0000-4000-8000-000000000032';
const outsider='00000000-0000-4000-8000-000000000033';
const photo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lD8AAAAASUVORK5CYII=';

async function setup(run) {
  const server=createApiServer({dbPath:':memory:',seed:false,requireVerifiedListings:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const call=async(path,user=buyer,method='GET',body,actor='HUMAN')=>{
    const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json','X-User-Id':user,'X-Actor-Type':actor},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:response.status,value:await response.json()};
  };
  try {
    const draft=(await call('/api/listing-drafts',seller,'POST',{category:'TABLET',model:'Galaxy Tab S8',title:'태블릿 판매',priceKrw:334000,
      storageGb:256,condition:'GOOD',description:'상태 좋은 태블릿이고 펜과 케이스를 포함합니다.',images:[photo]})).value;
    const listing=(await call(`/api/listing-drafts/${draft.id}/publish`,seller,'POST')).value;
    await call(`/api/listings/${listing.id}/verify`,seller,'POST',{ownedBySeller:true,photosAreOfItem:true,conditionAccurate:true,availableForSale:true});
    await run({server,call,listing});
  } finally { await new Promise(resolve=>server.close(resolve));server.store.close(); }
}

test('direct listing inquiries stay private and require seller acceptance before conversation',async()=>setup(async({server,call,listing})=>{
  const created=await call(`/api/listings/${listing.id}/inquiries`,buyer,'POST');
  assert.equal(created.status,201);
  const q=created.value;
  assert.equal(q.status,'PENDING');assert.equal(q.isBuyer,true);
  assert.equal(q.buyerId,undefined);assert.equal(q.sellerId,undefined);
  const repeated=await call(`/api/listings/${listing.id}/inquiries`,buyer,'POST');
  assert.equal(repeated.status,200);assert.equal(repeated.value.id,q.id);
  const mine=(await call('/api/listing-inquiries/mine',seller)).value;
  assert.equal(mine.length,1);assert.equal(mine[0].isBuyer,false);
  assert.equal((await call('/api/listing-inquiries/mine',outsider)).value.length,0);
  const messages=`/api/listing-inquiries/${q.id}/messages`;
  assert.equal((await call(messages)).status,409);
  assert.equal((await call(`/api/listing-inquiries/${q.id}/accept`,buyer,'POST')).status,403);
  assert.equal((await call(`/api/listing-inquiries/${q.id}/accept`,outsider,'POST')).status,403);
  assert.equal((await call(`/api/listing-inquiries/${q.id}/accept`,seller,'POST')).value.status,'ACCEPTED');
  assert.equal((await call(messages,outsider)).status,403);
  assert.equal((await call(messages,buyer,'GET',undefined,'AGENT')).status,403);
  assert.equal((await call(messages,buyer,'POST',{message:'상태를 확인하고 싶어요.'},'AGENT')).status,403);
  const sent=await call(messages,buyer,'POST',{message:'펜도 함께 받을 수 있나요?',senderId:outsider});
  assert.equal(sent.status,201);assert.equal(sent.value.fromMe,true);
  const received=(await call(messages,seller)).value;
  assert.equal(received.length,1);assert.equal(received[0].body,'펜도 함께 받을 수 있나요?');
  assert.equal(received[0].fromMe,false);assert.equal(received[0].senderId,undefined);
  assert.equal((await call(messages,seller,'POST',{message:'네, 펜과 케이스도 포함입니다.'})).status,201);
  assert.equal((await call(messages,buyer)).value.length,2);
  server.store.purgeOldConnectionMessages(new Date(Date.now()+1000).toISOString());
  assert.equal((await call(messages)).value.length,0);
}));

test('inquiries reject self-contact, unverified listings, examples and Agent requests',async()=>setup(async({server,call,listing})=>{
  assert.equal((await call(`/api/listings/${listing.id}/inquiries`,seller,'POST')).status,409);
  assert.equal((await call(`/api/listings/${listing.id}/inquiries`,buyer,'POST',{},'AGENT')).status,403);
  assert.equal((await call('/api/listing-inquiries/mine',buyer,'GET',undefined,'AGENT')).status,403);
  const sampleSeller='00000000-0000-4000-8000-000000000002';
  const sampleDraft=(await call('/api/listing-drafts',sampleSeller,'POST',{
    ...listing,title:'시연용 태블릿',description:'검색용 시연 데이터이며 거래할 수 없습니다.',images:[photo],
  })).value;
  const sample=(await call(`/api/listing-drafts/${sampleDraft.id}/publish`,sampleSeller,'POST')).value;
  assert.equal(sample.isSample,true);
  assert.equal((await call(`/api/listings/${sample.id}/inquiries`,buyer,'POST')).status,409);
  assert.equal((await call('/api/listings/00000000-0000-4000-8000-000000000099/inquiries',buyer,'POST')).status,404);
  server.store.db.prepare('UPDATE listings SET availability_checked_at=NULL WHERE id=?').run(listing.id);
  assert.equal((await call(`/api/listings/${listing.id}/inquiries`,buyer,'POST')).status,409);
}));

test('declined inquiries cannot be repeated and chat limits match existing conversations',async()=>setup(async({server,call,listing})=>{
  const q=(await call(`/api/listings/${listing.id}/inquiries`,buyer,'POST')).value;
  assert.equal((await call(`/api/listing-inquiries/${q.id}/decline`,seller,'POST')).value.status,'DECLINED');
  assert.equal((await call(`/api/listings/${listing.id}/inquiries`,buyer,'POST')).status,409);
  const accepted=(await call(`/api/listings/${listing.id}/inquiries`,outsider,'POST')).value;
  await call(`/api/listing-inquiries/${accepted.id}/accept`,seller,'POST');
  const path=`/api/listing-inquiries/${accepted.id}/messages`;
  for(const message of ['', 'x'.repeat(501),'010-1234-5678','buyer@example.com','https://example.com']){
    assert.equal((await call(path,outsider,'POST',{message})).status,422,message);
  }
  for(let i=0;i<6;i++)assert.equal((await call(path,outsider,'POST',{message:'구성품을 확인하고 싶어요.'})).status,201);
  assert.equal((await call(path,outsider,'POST',{message:'추가 문의입니다.'})).status,429);
  server.store.db.prepare('UPDATE listing_inquiries SET updated_at=? WHERE id=?')
    .run(new Date(Date.now()-31*86400000).toISOString(),accepted.id);
  assert.equal((await call(path,seller,'POST',{message:'답변입니다.'})).status,409);
}));
