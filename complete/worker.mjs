import BRAND_ASSETS from "./brand-assets-index.mjs";
import {rankedCombine, loadGeo, declared, posterUrl, canonicalKey, cleanName} from "./catalog.mjs";
// Personal aggregator: configure only playlists you are authorized to use.
const KEY="complete-v1";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, OPTIONS"};
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
const attr=(s,k)=>s.match(new RegExp('(?:^|\\s)'+k+'="([^"]*)"','i'))?.[1]||"";
const normalize=s=>cleanName(String(s||"")).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\+\s*(?=\d|$)/g,"plus").replace(/[^a-z0-9]+/g,"");
function sources(env){
  const chunks=[env.PLAYLIST_SOURCES,env.PLAYLIST_SOURCES_2,env.PLAYLIST_SOURCES_3,env.PLAYLIST_SOURCES_4,env.PLAYLIST_SOURCES_5].map(v=>JSON.parse(v||"[]"));
  if(!chunks.every(Array.isArray))throw Error("PLAYLIST_SOURCES: configurazione non valida");
  const a=chunks.flat();
  if(!Array.isArray(a)||a.length>100||!a.every(x=>typeof x.name==="string"&&/^https:\/\//i.test(x.url)))throw Error("PLAYLIST_SOURCES: configurazione non valida");
  if(new Set(a.map(x=>x.name)).size!==a.length)throw Error("Nomi sorgente duplicati");
  return a;
}
export function parse(text,source,base){
  const lines=text.replace(/^\uFEFF/,"").trimStart().split(/\r?\n/);
  if(!lines.shift()?.trim().startsWith("#EXTM3U"))throw Error("Formato M3U non valido");
  if(lines.some(line=>/^#EXT-X-(?:TARGETDURATION|STREAM-INF|MEDIA-SEQUENCE):/i.test(line.trim())))throw Error("Manifest video, non lista canali");
  const entries=[];let entry;
  for(const raw of lines){const line=raw.trim();if(!line)continue;
    if(line.startsWith("#EXTINF:")){
      let q=false,i=0;for(;i<line.length;i++){if(line[i]==='"')q=!q;if(!q&&line[i]===",")break;}
      entry={name:line.slice(i+1).trim()||attr(line,"tvg-name"),logo:attr(line,"tvg-logo"),id:attr(line,"tvg-id"),info:line,opts:[],source};
    }else if(entry&&line.startsWith("#"))entry.opts.push(line);
    else if(entry){try{const u=new URL(line,base);if(["https:","http:"].includes(u.protocol)&&entry.name)entries.push({...entry,url:u.href});}catch{}entry=null;}
  }return entries;
}
const SHARDS=5, BATCH=20;
const shardKey=i=>"complete-v2-shard-"+i;
async function refreshShard(env,i){
  const configured=sources(env).slice(i*BATCH,(i+1)*BATCH);
  const previous=await env.PLAYLISTS.get(shardKey(i),"json");
  const old=previous||await env.PLAYLISTS.get(KEY,"json")||{lists:{},status:{}};
  const lists={},status={};
  for(let j=0;j<configured.length;j+=5)await Promise.all(configured.slice(j,j+5).map(async s=>{
    try{
      const r=await fetch(s.url,{signal:AbortSignal.timeout(15000)});
      if(!r.ok)throw Error("HTTP "+r.status);
      const entries=parse(await r.text(),s.name,r.url||s.url);
      if(!entries.length)throw Error("Playlist vuota");
      lists[s.name]=entries;status[s.name]={count:entries.length,updated:new Date().toISOString()};
    }catch(error){
      if(old.lists?.[s.name])lists[s.name]=old.lists[s.name];
      status[s.name]={count:lists[s.name]?.length||0,retained:!!lists[s.name],updated:old.status?.[s.name]?.updated||null,error:error.name==="TimeoutError"?"timeout":/^HTTP \d+$/.test(error.message||"")?error.message:"file unavailable or invalid"};
    }
  }));
  const geo=i===0?await loadGeo(old.geo||{}):undefined;
  const state={lists,status,...(geo?{geo}:{}),updated:new Date().toISOString()};
  await env.PLAYLISTS.put(shardKey(i),JSON.stringify(state));return state;
}
async function readState(env){
  const configured=sources(env);
  const count=Math.max(1,Math.ceil(configured.length/BATCH));
  const chunks=await Promise.all(Array.from({length:count},(_,i)=>env.PLAYLISTS.get(shardKey(i),"json")));
  const legacy=chunks.some(x=>!x)?await env.PLAYLISTS.get(KEY,"json"):null;
  if(!legacy&&!chunks[0])chunks[0]=await refreshShard(env,0);
  const lists={},status={},times=[];
  for(let i=0;i<count;i++){
    const chunk=chunks[i]||legacy||{lists:{},status:{}};
    for(const s of configured.slice(i*BATCH,(i+1)*BATCH)){
      if(chunk.lists?.[s.name])lists[s.name]=chunk.lists[s.name];
      status[s.name]=chunk.status?.[s.name]||{count:0,pending:true};
    }
    if(chunk.updated)times.push(chunk.updated);
  }
  return {lists,status,geo:chunks[0]?.geo||legacy?.geo||{},updated:times.sort().at(-1)||null};
}
export const combine=rankedCombine;
const AUDIT_ROOT="https://raw.githubusercontent.com/annalisazotti11/tv-italia-puglia/refs/heads/main/data/";
const AUDIT_AGE=36*3600000;
async function auditJson(name){
  const r=await fetch(AUDIT_ROOT+name,{signal:AbortSignal.timeout(10000),cf:{cacheTtl:60}});
  if(!r.ok)throw Error("Audit unavailable");
  return r.json();
}
// Exact channel/URL review, current quarantine and actual A/V results.
// Never treat an advertised HD label, unknown route or failed latest check as verified.
export function measuredSources(audit,review,policy,geo={},now=Date.now()){
  const out=new Map(), conflicts=new Set(), owners=new Map();
  for(const [cid,ch] of Object.entries(audit.channels||{})){
    const key=canonicalKey(ch.name||"",geo);
    if(!key)continue;
    for(const s of ch.verified||[]){
      let u;try{u=new URL(s.url);}catch{continue;}
      if(u.protocol!=="https:"||u.username||u.password||u.search||u.hash||s.identity_required)continue;
      if(!(review.channels?.[cid]||[]).includes(s.url)||
         (policy.blocked_hosts||[]).includes(u.hostname)||
         (policy.blocked_by_channel?.[cid]||[]).includes(s.url)||
         (Object.hasOwn(policy.approved_only||{},cid)&&!policy.approved_only[cid].includes(s.url)))continue;
      const age=now-Date.parse(s.checked_at);
      if(!Number.isFinite(age)||age<0||age>=AUDIT_AGE||s.retained||
         s.playback_ready!==true||s.has_audio!==true||s.has_video!==true||
         s.content_status!=="no_high_confidence_flag"||!(s.sampled_frames>=3)||
         !(Number(s.playback_height)>0))continue;
      if(owners.has(s.url)&&owners.get(s.url)!==key)conflicts.add(s.url);
      owners.set(s.url,key);
      const row={...s,key,name:ch.name};
      if(!out.has(key))out.set(key,[]);
      out.get(key).push(row);
    }
  }
  const num=(v,f=0)=>Number.isFinite(Number(v))&&v!=null?Number(v):f;
  // Clean first attempt before a recovered timeout; then actual resolution,
  // consecutive successes, compatibility and measured probe duration.
  const cmp=(a,b)=>(num(a.attempts,1)-num(b.attempts,1))||
    (num(b.playback_height)-num(a.playback_height))||
    (num(b.success_runs)-num(a.success_runs))||
    (Number(b.video_codec==="h264"&&b.audio_codec==="aac")-Number(a.video_codec==="h264"&&a.audio_codec==="aac"))||
    (num(a.startup_ms,60000)-num(b.startup_ms,60000))||
    a.url.localeCompare(b.url);
  for(const [key,rows] of out){
    const unique=[...new Map(rows.filter(s=>!conflicts.has(s.url)).sort(cmp).reverse().map(s=>[s.url,s])).values()].sort(cmp);
    if(unique.length)out.set(key,unique);else out.delete(key);
  }
  return out;
}
const auditedEntry=s=>({name:s.name,id:"",logo:"",info:"#EXTINF:-1,"+s.name,opts:[],source:"Diretta TV · verificata",url:s.url,measured:s});

// Short per-isolate cache; requests still require the access token.
let cached;
async function getCatalogue(env){
  const configured=sources(env),key=JSON.stringify(configured);
  const now=Date.now();
  if(cached?.key===key&&cached.binding===env.PLAYLISTS&&cached.until>now)return cached.promise;
  const promise=(async()=>{
    const s=await readState(env);
    const allowed=new Set(configured.map(x=>x.name));
    const geo=s.geo||{};
    const [audit,review,policy]=await Promise.all(["audited-streams.json","source-identity-review.json","source-quarantine.json"].map(auditJson));
    if(!audit.channels||!review.channels||!Array.isArray(policy.blocked_hosts)||!policy.blocked_by_channel||!policy.approved_only)throw Error("Invalid audit");
    const measured=measuredSources(audit,review,policy,geo);
    const lists=Object.fromEntries(Object.entries(s.lists).filter(([k])=>allowed.has(k)));
    lists["__verified_audit__"]=[...measured.values()].flat().map(auditedEntry);
    const original=combine({geo,lists});
    // The grouping logic may use aliases; the audit's own canonical name is
    // authoritative. Do not publish a raw playlist URL as a fallback.
    const groups=original.groups.flatMap(g=>{
      const best=measured.get(g.key)?.[0];
      return best?[{...g,entries:[{...auditedEntry(best),number:g.number,displayName:g.name,brandLogo:g.poster||""}]}]:[];
    });
    const data={...original,groups,entries:groups.flatMap(g=>g.entries),alternatives:0};
    return {s,allowed,data};
  })();
  cached={key,binding:env.PLAYLISTS,until:now+20000,promise};
  try{return await promise;}catch(e){if(cached?.promise===promise)cached=undefined;throw e;}
}
const manifest={id:"it.personal.tvitaliacomplete",version:"1.7.0",name:"TV Italia Complete",description:"Una diretta per canale, selezionata da audit audio/video recenti e risoluzione misurata.",types:["tv"],resources:["catalog","meta","stream"],idPrefixes:["tvic:"],catalogs:[{type:"tv",id:"italia",name:"TV Italia Complete",extra:[{name:"search",isRequired:false}]}]};
function brand(g,origin){
  const asset=BRAND_ASSETS[g.key];
  const original=asset?.logo||g.poster||undefined;
  // Only public branding is served on this path. No private addon token.
  return {poster:asset?origin+asset.path+"?v=167":(g.publicLogo?posterUrl(g.publicLogo):undefined)||original,logo:original};
}
const meta=(g,origin)=>({id:g.id,type:"tv",name:g.number+" · "+g.name,...brand(g,origin),posterShape:"square",description:g.entries[0].measured.playback_height+"p · audio/video verificati"});
async function handle(req,env){
  const u=new URL(req.url),parts=u.pathname.split("/").filter(Boolean);
  if(!env.ACCESS_TOKEN||env.ACCESS_TOKEN.length<32||parts.shift()!==env.ACCESS_TOKEN)return json({error:"Not found"},404);
  if(req.method==="OPTIONS")return new Response(null,{headers:cors});
  if(req.method!=="GET")return json({error:"Method not allowed"},405);
  const p=parts.join("/");
  if(p==="manifest.json")return json(manifest);
  if(!env.PLAYLISTS)return json({error:"KV non configurato"},503);
  const {s,allowed,data}=await getCatalogue(env);
  if(p==="status.json")return json({updated:s.updated,configuredPlaylists:allowed.size,readablePlaylists:Object.values(s.status).filter(x=>x.count>0&&!x.retained).length,retainedPlaylists:Object.values(s.status).filter(x=>x.retained).length,pendingPlaylists:Object.values(s.status).filter(x=>x.pending).length,entries:data.entries.length,channels:data.groups.length,alternatives:data.alternatives,excludedChannels:data.excluded,mergedNames:data.mergedNames,identityConflicts:data.identityConflicts,displayConflicts:data.displayConflicts,sharedLogoGroups:data.sharedLogoGroups,priorityMissing:data.priorityMissing,priorityDiagnostics:data.priorityDiagnostics,premiumCoverage:data.premiumCoverage,channelsWithAudience:data.groups.filter(g=>g.audience!==null).length,channelsWithoutAudience:data.groups.filter(g=>g.audience===null).length,firstChannels:data.groups.slice(0,20).map(g=>g.name),audiencePeriod:"2026-10",catalogOrder:data.groups.map(g=>({name:g.name,position:g.position,orderBlock:g.orderBlock,lcn:g.lcn??null,displayNumber:g.number,averageAudience:g.audience})),regionalMissing:data.regionalMissing,missingLogos:data.groups.filter(g=>!BRAND_ASSETS[g.key]&&!g.poster).map(g=>g.name),generatedLogos:data.groups.filter(g=>BRAND_ASSETS[g.key]).length,sources:Object.fromEntries(Object.entries(s.status).filter(([k])=>allowed.has(k)))});
  if(p==="italia-completa.m3u")return new Response("#EXTM3U\n"+data.entries.map(e=>{let info=e.info;let q=false,i=0;for(;i<info.length;i++){if(info[i]==='"')q=!q;if(!q&&info[i]===",")break;}let head=info.slice(0,i).replace(/\s+(?:tvg-chno|tvg-lcn|channel-number|lcn|tvg-logo)="[^"]*"/gi,"");return [head+(e.brandLogo?' tvg-logo="'+e.brandLogo.replace(/"/g,"%22")+'"':"")+' tvg-chno="'+e.number+'",'+e.number+" · "+e.displayName,...e.opts,e.url].join("\n");}).join("\n")+"\n",{headers:{...cors,"Content-Type":"audio/x-mpegurl","Cache-Control":"no-store"}});
  if(/^catalog\/tv\/italia(?:\/.*)?\.json$/.test(p)){
    const q=new URLSearchParams(p.replace(/^catalog\/tv\/italia\/?/,"").replace(/\.json$/,"")).get("search")||u.searchParams.get("search")||"";
    return json({metas:data.groups.filter(g=>!q||[g.name,...(g.originalNames||[])].some(n=>normalize(n).includes(normalize(q)))||g.key===canonicalKey(q,s.geo||{})||(/^\d+$/.test(q.trim())&&String(g.number)===q.trim())).map(g=>meta(g,u.origin))});
  }
  const m=p.match(/^(meta|stream)\/tv\/(.+)\.json$/);if(m){
    let id;try{id=decodeURIComponent(m[2]);}catch{return json({error:"ID non valido"},400);}
    const legacyKey=canonicalKey(id.replace(/^tvic:/,""),s.geo||{});
    const g=data.groups.find(x=>x.id===m[2]||decodeURIComponent(x.id)===id||x.id===id||x.key===legacyKey);
    return m[1]==="meta"?json({meta:g?meta(g,u.origin):null}):json({streams:g?.entries.slice(0,1).map(e=>({name:"Diretta TV · migliore verificata",title:e.name+" · "+e.measured.playback_height+"p · audio/video verificati",url:e.url,behaviorHints:{notWebReady:true}}))||[]});
  }return json({error:"Not found"},404);
}
export default {fetch:handle,scheduled(_e,env,ctx){const i=Math.floor(new Date(_e.scheduledTime).getUTCMinutes()/12);ctx.waitUntil(refreshShard(env,i));}};
