import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../cloudflare/worker-tv-v5.2.0.js',import.meta.url),'utf8');
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const primary='https://raw.githubusercontent.com/iptv-org/iptv/master/streams/it.m3u';
const repo='https://raw.githubusercontent.com/annalisazotti11/tv-italia-puglia/refs/heads/main';
const id='tvip_1_rai-1-hd', local='tvip_puglia_telenorba', blocked='tvip_5_canale-5-hd', unknown='tvip_other_test';
const a='https://example.org/a.m3u8',b='https://example.org/b.m3u8',c='https://example.org/c.m3u8',d='https://example.org/d.m3u8';
const files={
 '/data/simple-playlist.json':{schema:1,primary,channels:{[id]:{name:'Rai 1 HD',number:'1',supplement:b},[local]:{name:'Telenorba',supplement:c},[blocked]:{name:'Canale 5',supplement:d},[unknown]:{name:'Unknown',supplement:'https://example.org/unknown.m3u8'}}},
 '/data/source-identity-review.json':{schema:1,channels:{[id]:[a,b],[local]:[c],[blocked]:[d]},identity_required:{}},
 '/data/source-quarantine.json':{schema:1,blocked_hosts:[],approved_only:{[blocked]:[]},blocked_by_channel:{}},
 '/data/channel-watchlist.json':{schema:1,channels:[]},
 '/data/epg-guide.json':{schema:1,channels:{}},
 '/TV_Italia_Puglia_con_loghi.m3u':'#EXTM3U\n#EXTINF:-1 tvg-chno="1",Rai 1 HD\n'+a,
 '/data/additional-channels.m3u':'#EXTM3U'
};
globalThis.fetch=async input=>{
 const u=String(input);
 if(u===primary)return new Response('#EXTM3U\n#EXTINF:-1,Rai 1\n'+a+'\n#EXTINF:-1,Unknown\nhttps://example.org/unknown.m3u8');
 if(!u.startsWith(repo))throw Error('Unexpected request '+u);
 const v=files[u.slice(repo.length)];
 return v===undefined?new Response('',{status:404}):new Response(typeof v==='string'?v:JSON.stringify(v));
};
const get=async p=>await (await worker.fetch(new Request('https://test.example'+p))).json();
assert.equal((await get('/manifest.json')).version,'5.2.0');
const cat=await get('/catalog/tv/tv-italia-puglia.json');
assert.deepEqual(new Set(cat.metas.map(x=>x.id)),new Set([id,local]));
assert.equal((await get('/stream/tv/'+id+'.json')).streams[0].url,a);
assert.equal((await get('/stream/tv/'+local+'.json')).streams[0].url,c);
assert.equal((await get('/stream/tv/'+blocked+'.json')).streams.length,0);
assert.equal((await get('/stream/tv/'+unknown+'.json')).streams.length,0);
const debug=await get('/debug/channels.json');
assert.equal(debug.directConfigured,2);assert.equal(debug.directVerified,0);
assert.equal(debug.summary.fromPrimary,1);assert.equal(debug.summary.fromSupplement,1);
console.log('Simple playlist tests passed.');
