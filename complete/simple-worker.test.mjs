import assert from "node:assert/strict";
import worker,{simpleEntries} from "./worker.mjs";
const primary="https://raw.githubusercontent.com/iptv-org/iptv/master/streams/it.m3u";
const base="https://raw.githubusercontent.com/annalisazotti11/tv-italia-puglia/refs/heads/main/data/";
const a="https://example.org/a.m3u8",b="https://example.org/b.m3u8",c="https://example.org/c.m3u8",d="https://example.org/d.m3u8";
const config={schema:1,primary,channels:{rai:{name:"Rai 1 HD",number:"1",supplement:b},norba:{name:"Telenorba",number:"10",supplement:c},wrong:{name:"Canale 5",supplement:d}}};
const review={schema:1,channels:{rai:[a,b],norba:[c],wrong:[d]},identity_required:{}};
const policy={schema:1,blocked_hosts:[],blocked_by_channel:{},approved_only:{wrong:[]}};
assert.deepEqual(simpleEntries(config,review,policy,{rai:{url:a}}).map(e=>e.url),[a,c]);
assert.deepEqual(simpleEntries(config,review,policy,{}).map(e=>e.url),[b,c]);
const files={"primary-selection.json":{schema:1,entryCount:3,channels:{rai:{url:a}}},"simple-playlist.json":config,"source-identity-review.json":review,"source-quarantine.json":policy,"epg-guide.json":{channels:{}}};
globalThis.fetch=async input=>{
 const u=String(input);

 if(u.startsWith(base)&&files[u.slice(base.length)])return new Response(JSON.stringify(files[u.slice(base.length)]));
 throw Error("Unexpected request "+u);
};
const token="test-token-for-offline-tests-1234567890";
const store=new Map();
const env={ACCESS_TOKEN:token,PLAYLISTS:{get:async k=>store.get(k)||null,put:async(k,v)=>store.set(k,JSON.parse(v))}};
const get=async p=>await (await worker.fetch(new Request("https://test.example/"+token+"/"+p),env)).json();
assert.equal((await get("manifest.json")).version,"1.8.1");
const cat=await get("catalog/tv/italia.json");
assert.deepEqual(new Set(cat.metas.map(x=>x.id)),new Set(["tvic:rai1","tvic:telenorba"]));
assert.equal((await get("stream/tv/tvic:rai1.json")).streams[0].url,a);
assert.equal((await get("stream/tv/tvic:telenorba.json")).streams[0].url,c);
assert.equal((await get("stream/tv/tvic:canale5.json")).streams.length,0);
console.log("Complete simple playlist tests passed.");

// Both addons must expose the same configured lineup, including regional stations.
const {readFile} = await import("node:fs/promises");
const names = ["simple-playlist.json","primary-selection.json","source-identity-review.json","source-quarantine.json"];
for(const name of names)files[name]=JSON.parse(await readFile(new URL("../data/"+name,import.meta.url),"utf8"));
const releaseEnv={...env,PLAYLISTS:{}};
const release=async path=>(await worker.fetch(new Request("https://test.example/"+token+"/"+path),releaseEnv)).json();
const items=(await release("catalog/tv/italia.json")).metas;
assert.equal(items[0].id,"tvic:rai3tgrpuglia");
assert.equal(new Set(items.map(x=>x.id)).size,items.length);
for(const id of ["tvic:raipremium","tvic:canale7puglia","tvic:telesveva","tvic:teledehon"]){
  assert(items.some(x=>x.id===id),id);
  assert.equal((await release("stream/tv/"+id+".json")).streams.length,1);
}
console.log("Release catalogue:", items.length, "channels");
