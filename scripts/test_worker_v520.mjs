import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../cloudflare/worker-tv-v5.2.0.js',import.meta.url),'utf8');
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const primary='https://raw.githubusercontent.com/iptv-org/iptv/master/streams/it.m3u';
const repo='https://raw.githubusercontent.com/annalisazotti11/tv-italia-puglia/refs/heads/main';
const id='tvip_1_rai-1-hd', local='tvip_puglia_telenorba', blocked='tvip_5_canale-5-hd', rete4='tvip_4_rete-4-hd', italia1='tvip_6_italia-1-hd', unknown='tvip_other_test';
const a='https://example.org/a.m3u8',b='https://example.org/b.m3u8',c='https://example.org/c.m3u8',d='https://example.org/d.m3u8',i1='https://example.org/i1.m3u8';
const files={
 '/data/primary-selection.json':{schema:1,channels:{[id]:{url:a},[italia1]:{url:i1}}},
 '/data/simple-playlist.json':{schema:1,primary,channels:{[id]:{name:'Rai 1 HD',number:'1',supplement:b},[local]:{name:'Telenorba',supplement:c},[blocked]:{name:'Canale 5',supplement:d},[italia1]:{name:'Italia 1 HD',number:'6'},[unknown]:{name:'Unknown',supplement:'https://example.org/unknown.m3u8'}}},
 '/data/source-identity-review.json':{schema:1,channels:{[id]:[a,b],[local]:[c],[blocked]:[d],[italia1]:[i1]},identity_required:{}},
 '/data/source-quarantine.json':{schema:1,blocked_hosts:[],approved_only:{[blocked]:[]},blocked_by_channel:{}},
 '/data/channel-watchlist.json':{schema:1,channels:[]},
 '/data/epg-guide.json':{schema:1,channels:{}},
 '/TV_Italia_Puglia_con_loghi.m3u':[
  '#EXTM3U',
  '#EXTINF:-1 tvg-chno="1",Rai 1 HD',a,
  '#EXTINF:-1 tvg-chno="4",Rete 4 HD','https://example.org/r4.m3u8',
  '#EXTINF:-1 tvg-chno="5",Canale 5 HD','https://example.org/c5.m3u8',
  '#EXTINF:-1 tvg-chno="6",Italia 1 HD','https://example.org/i1.m3u8'
 ].join('\n'),
 '/data/additional-channels.m3u':'#EXTM3U'
};
globalThis.fetch=async input=>{
 const u=String(input);

 if(!u.startsWith(repo))throw Error('Unexpected request '+u);
 const v=files[u.slice(repo.length)];
 return v===undefined?new Response('',{status:404}):new Response(typeof v==='string'?v:JSON.stringify(v));
};
const get=async p=>await (await worker.fetch(new Request('https://test.example'+p))).json();
assert.equal((await get('/manifest.json')).version,'5.2.2');
const cat=await get('/catalog/tv/tv-italia-puglia.json');
assert.deepEqual(new Set(cat.metas.map(x=>x.id)),new Set([id,local,blocked,rete4,italia1]));
assert.equal((await get('/stream/tv/'+id+'.json')).streams[0].url,a);
assert.equal((await get('/stream/tv/'+local+'.json')).streams[0].url,c);
for (const [channel,url] of [
  [blocked,'https://mediasetinfinity.mediaset.it/diretta/canale5_cC5'],
  [rete4,'https://mediasetinfinity.mediaset.it/diretta/rete4_cR4']
]) {
  const result=(await get('/stream/tv/'+channel+'.json')).streams[0];
  assert.equal(result.externalUrl,url);
  assert.equal(result.url,undefined);
}
const i1Stream=(await get('/stream/tv/'+italia1+'.json')).streams[0];
assert.equal(i1Stream.url,i1);
assert.equal(i1Stream.externalUrl,undefined);
assert.match(i1Stream.name,/IPTV-org Italia/);
assert.equal((await get('/stream/tv/'+unknown+'.json')).streams.length,0);
const debug=await get('/debug/channels.json');
assert.equal(debug.directConfigured,3);
assert.equal(debug.officialWebOnly,2);
assert.equal(debug.directVerified,0);
assert.equal(debug.summary.fromPrimary,2);assert.equal(debug.summary.fromSupplement,1);
console.log('Simple playlist tests passed.');
