import BRAND_ASSETS from "./brand-assets-index.mjs";
import {rankedCombine, loadGeo, declared, posterUrl, canonicalKey, cleanName} from "./catalog.mjs";
// Personal aggregator: configure only playlists you are authorized to use.
const KEY="complete-v1";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, OPTIONS"};
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
const attr=(s,k)=>s.match(new RegExp('(?:^|\\s)'+k+'="([^"]*)"','i'))?.[1]||"";
const normalize=s=>cleanName(String(s||"")).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\+\s*(?=\d|$)/g,"plus").replace(/[^a-z0-9]+/g,"");
const PRIMARY="https://raw.githubusercontent.com/iptv-org/iptv/master/streams/it.m3u";
function sources(_env){return [{name:"IPTV-org Italia",url:PRIMARY}];}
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
      if(!Number.isFinite(age)||age<0||age>=AUDIT_AGE||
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
  const cmp=(a,b)=>(Number(!!a.retained)-Number(!!b.retained))||(num(a.attempts,1)-num(b.attempts,1))||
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
// Conservative recovery: verified broadcaster routes only, never unknown
// playlist URLs or routes requiring third-party identity corroboration.
const LOCAL_CHANNELS=new Set(["tvip_1_rai-1-hd","tvip_2_rai-2-hd","tvip_3_rai-3-hd","tvip_101_rai-4k-hbbtv","tvip_21_rai-4","tvip_23_rai-5","tvip_24_rai-movie","tvip_54_rai-storia","tvip_4_rete-4-hd","tvip_5_canale-5-hd","tvip_6_italia-1-hd","tvip_20_20-mediaset-hd","tvip_22_iris","tvip_27_27-twentyseven","tvip_30_la5","tvip_34_cine34","tvip_35_focus","tvip_39_top-crime","tvip_40_boing","tvip_46_cartoonito","tvip_49_italia-2","tvip_55_mediaset-extra","tvip_11_radionorba-tv","tvip_14_antenna-sud","tvip_28_tv2000"]);
const LOCAL_DATE=Date.parse("2026-11-28T09:20:42Z");
const recoverableFailures=new Set(["http_403","http_302","http_502","http_503","http_504","ffprobe_error","ffprobe_timeout","manifest_unavailable","decode_timeout","decode_failed","short_sample"]);
export function recoverSources(measured,audit,legacy,review,policy,geo={},now=Date.now()){
  const owners=new Map();
  for(const [cid,urls] of Object.entries(review.channels||{}))for(const url of new Set(urls)){
    if(!owners.has(url))owners.set(url,new Set());owners.get(url).add(cid);
  }
  const approved=(cid,url)=>{
    let u;try{u=new URL(url);}catch{return false;}
    return u.protocol==="https:"&&!u.username&&!u.password&&!u.search&&!u.hash&&
      owners.get(url)?.size===1&&owners.get(url).has(cid)&&
      !review.identity_required?.[cid]?.[url]&&
      !(policy.blocked_hosts||[]).includes(u.hostname)&&
      !(policy.blocked_by_channel?.[cid]||[]).includes(url)&&
      (!Object.hasOwn(policy.approved_only||{},cid)||policy.approved_only[cid].includes(url));
  };
  const localOfficial=(cid,url)=>{
    if(!approved(cid,url))return false;
    const u=new URL(url);
    return (cid.includes("_rai-")||cid.includes("_rai_"))&&/^(?:rai[a-z0-9]+-live|raievent[0-9]+-elem-live)\.akamaized\.net$/.test(u.hostname)||
      /^(?:live[0-9]+(?:-seg|-col)?\.msf\.cdn\.mediaset\.net|live[0-9]+-mediaset-it\.akamaized\.net)$/.test(u.hostname)||
      (cid==="tvip_11_radionorba-tv"&&u.hostname==="router.xdevel.com")||
      (cid==="tvip_14_antenna-sud"&&u.hostname==="live-antennasud.cdn.netrw.it")||
      (cid==="tvip_28_tv2000"&&u.hostname==="hls-live-tv2000.akamaized.net");
  };
  for(const [cid,ch] of Object.entries(audit.channels||{})){
    const key=canonicalKey(ch.name||legacy.channels?.[cid]?.name||"",geo);
    if(!key||measured.has(key))continue;
    const failures=Object.keys(ch.audit?.failed||{});
    // Never downgrade a positive content/identity rejection or a known dead/protected route.
    if(failures.some(x=>!recoverableFailures.has(x)&&
      !(x==="channel_identity_unconfirmed"&&Object.keys(review.identity_required?.[cid]||{}).length)))continue;
    const recent=(legacy.channels?.[cid]?.verified||[]).filter(s=>{
      const age=now-Date.parse(s.playback_checked_at||"");
      return approved(cid,s.url)&&!s.stale&&Number.isFinite(age)&&age>=0&&age<AUDIT_AGE&&
        s.playback_ready===true&&s.has_audio===true&&s.has_video===true&&Number(s.playback_height)>0;
    }).sort((a,b)=>Number(b.playback_height)-Number(a.playback_height)||Number(b.success_runs||0)-Number(a.success_runs||0)||Number(a.startup_ms||60000)-Number(b.startup_ms||60000));
    if(recent.length){measured.set(key,[{...recent[0],key,name:ch.name||legacy.channels[cid].name,tier:"recent_av"}]);continue;}
    // Previously reported local A/V at channel level. The historic report does
    // not bind numbered routes to URLs, so do NOT assert a measured resolution.
    // Temporary direct broadcaster candidate only; no proxy, token, spoofing
    // or workaround. Expires unless fresh evidence is obtained.
    if(!LOCAL_CHANNELS.has(cid)||now<LOCAL_DATE||now-LOCAL_DATE>72*3600000)continue;
    const routes=(review.channels?.[cid]||[]).filter(url=>localOfficial(cid,url));
    const url=routes.find(u=>u.endsWith("/manifest.mpd"))||routes[0];
    if(url)measured.set(key,[{key,name:ch.name||legacy.channels?.[cid]?.name,url,playback_height:0,tier:cid==="tvip_1_rai-1-hd"&&routes.length===1?"local_reported":"local_candidate"}]);
  }
  return measured;
}
const qualityLabel=s=>s.tier==="local_reported"?"Diretta emittente · riproduzione locale già confermata":s.tier==="local_candidate"?"Diretta emittente · prova locale necessaria":s.tier==="recent_av"?s.playback_height+"p · A/V recente, verifica visiva non conclusiva":s.playback_height+"p · "+(s.retained?"ultimo controllo positivo, nuovo test inconclusivo":"audio/video verificati");
const auditedEntry=s=>({name:s.name,id:"",logo:"",info:"#EXTINF:-1,"+s.name,opts:[],source:"Diretta TV",url:s.url,measured:s});

// One public index, one curated supplement per channel. No remote playback
// audit, timestamp expiration or private playlist imports in this mode.
const PRIMARY_CACHE_KEY="complete-simple-primary-v1";
async function primaryState(env){
  const previous=await env.PLAYLISTS.get(PRIMARY_CACHE_KEY,"json").catch(()=>null);
  if(previous?.entries?.length&&Date.now()-Date.parse(previous.updated)<15*60000)
    return previous;
  try{
    const r=await fetch(PRIMARY,{signal:AbortSignal.timeout(10000),cf:{cacheTtl:900}});
    if(!r.ok)throw Error("HTTP "+r.status);
    const entries=parse(await r.text(),"IPTV-org Italia",PRIMARY);
    if(!entries.length)throw Error("Empty playlist");
    const state={entries,updated:new Date().toISOString()};
    await env.PLAYLISTS.put(PRIMARY_CACHE_KEY,JSON.stringify(state)).catch(()=>{});
    return state;
  }catch{
    return {entries:previous?.entries||[],updated:previous?.updated||null,retained:!!previous?.entries?.length,error:"Playlist temporarily unavailable"};
  }
}
export function simpleEntries(config,review,policy,primary){
  if(config?.schema!==1||config.primary!==PRIMARY||!config.channels||
      review?.schema!==1||!review.channels||policy?.schema!==1||
      !Array.isArray(policy.blocked_hosts)||!policy.blocked_by_channel||!policy.approved_only)
    throw Error("Invalid configuration");
  const primaryUrls=new Set(primary.map(e=>e.url));
  const owners=new Map(),ambiguous=new Set();
  for(const [cid,urls] of Object.entries(review.channels)){
    for(const url of urls){
      if(owners.has(url)&&owners.get(url)!==cid)ambiguous.add(url);
      else owners.set(url,cid);
    }
  }
  const entries=[];
  for(const [cid,ch] of Object.entries(config.channels)){
    const allowed=url=>{
      let u;try{u=new URL(url);}catch{return false;}
      return u.protocol==="https:"&&!u.username&&!u.password&&!u.search&&!u.hash&&
        (!u.port||u.port==="443")&&!/^[\\d.]+$|^\\[|(?:^|\\.)(?:localhost|local|internal)$/.test(u.hostname)&&
        !ambiguous.has(url)&&(review.channels[cid]||[]).includes(url)&&
        !Object.hasOwn(review.identity_required?.[cid]||{},url)&&
        !policy.blocked_hosts.includes(u.hostname)&&!(policy.blocked_by_channel[cid]||[]).includes(url)&&
        (!Object.hasOwn(policy.approved_only,cid)||policy.approved_only[cid].includes(url));
    };
    const options=(review.channels[cid]||[]).filter(url=>primaryUrls.has(url)&&allowed(url));
    const url=(options.includes(ch.supplement)?ch.supplement:options[0])||(allowed(ch.supplement)?ch.supplement:null);
    if(!url)continue;
    const source=primaryUrls.has(url)?"IPTV-org Italia":"Integrazione emittente/CDN revisionata";
    const name=String(ch.name||"").replace(/[\\r\\n"]/g,"").trim();
    if(!name)continue;
    const number=String(ch.number||"").replace(/[^0-9]/g,"");
    const logo=String(ch.logo||"").replace(/[\\r\\n"]/g,"");
    entries.push({name,id:"",logo,info:'#EXTINF:-1 tvg-chno="'+number+'",'+name,opts:[],source,url});
  }
  return entries;
}
let cached;
async function getCatalogue(env){
  const now=Date.now();
  if(cached?.binding===env.PLAYLISTS&&cached.until>now)return cached.promise;
  const promise=(async()=>{
    const [primary,config,review,policy,epg]=await Promise.all([
      primaryState(env),auditJson("simple-playlist.json"),auditJson("source-identity-review.json"),
      auditJson("source-quarantine.json"),auditJson("epg-guide.json").catch(()=>null)]);
    const entries=simpleEntries(config,review,policy,primary.entries);
    const geo={};
    const original=combine({geo,lists:{selected:entries}},{includeBuiltins:false});
    const groups=original.groups.map(g=>({...g,entries:g.entries.slice(0,1)}));
    const data={...original,groups,entries:groups.map(g=>({...g.entries[0],number:g.number,displayName:g.name,brandLogo:g.poster||""})),alternatives:0};
    const s={geo,updated:primary.updated,status:{"IPTV-org Italia":{count:primary.entries.length,updated:primary.updated,retained:!!primary.retained,error:primary.error}}};
    return {s,allowed:new Set(["IPTV-org Italia"]),data,guide:guideByChannel(epg,config,{channels:{}},geo)};
  })();
  cached={binding:env.PLAYLISTS,until:now+60000,promise};
  try{return await promise;}catch(e){if(cached?.promise===promise)cached=undefined;throw e;}
}
const manifest={id:"it.personal.tvitaliacomplete",version:"1.8.0",name:"TV Italia Complete",description:"Una sola playlist IPTV-org e integrazioni pubbliche revisionate. Nessun audit remoto obbligatorio.",types:["tv"],resources:["catalog","meta","stream"],idPrefixes:["tvic:"],catalogs:[{type:"tv",id:"italia",name:"TV Italia Complete",extra:[{name:"search",isRequired:false}]}]};
function brand(g,origin){
  const asset=BRAND_ASSETS[g.key];
  const original=asset?.logo||g.poster||undefined;
  // Only public branding is served on this path. No private addon token.
  return {poster:asset?origin+asset.path+"?v=167":(g.publicLogo?posterUrl(g.publicLogo):undefined)||original,logo:original};
}
// EPG is independent of source ranking and must never hide playable channels.
const clockRome=new Intl.DateTimeFormat("it-IT",{timeZone:"Europe/Rome",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
export function guideDescription(programmes,now=Date.now()){
  const list=(Array.isArray(programmes)?programmes:[]).flatMap(p=>{
    const a=Date.parse(p.start),b=Date.parse(p.stop),title=typeof p.title==="string"?p.title.trim():"";
    return Number.isFinite(a)&&Number.isFinite(b)&&b>a&&title&&b>now?[{a,b,title}]:[];
  }).sort((a,b)=>a.a-b.a);
  const current=list.find(p=>p.a<=now&&now<p.b);
  const next=list.find(p=>p.a>now&&(!current||p.a>=current.b));
  const rows=[];
  if(current)rows.push("Ora in onda · "+clockRome.format(current.a)+"–"+clockRome.format(current.b)+" · "+current.title);
  if(next)rows.push("A seguire · "+clockRome.format(next.a)+" · "+next.title);
  return rows.join("\n")||"Guida TV non disponibile";
}
export function guideByChannel(guide,audit,legacy,geo={}){
  const map=new Map(),ambiguous=new Set();
  for(const [cid,entry] of Object.entries(guide?.channels||{})){
    const name=audit.channels?.[cid]?.name||legacy.channels?.[cid]?.name;
    const key=name?canonicalKey(name,geo):"";
    if(!key||!Array.isArray(entry.programmes))continue;
    if(map.has(key)){ambiguous.add(key);continue;}
    map.set(key,entry.programmes);
  }
  for(const key of ambiguous)map.delete(key);
  return map;
}
const meta=(g,origin,guide)=>({id:g.id,type:"tv",name:g.number+" · "+g.name,...brand(g,origin),posterShape:"square",description:guideDescription(guide.get(g.key))});
async function handle(req,env){
  const u=new URL(req.url),parts=u.pathname.split("/").filter(Boolean);
  if(!env.ACCESS_TOKEN||env.ACCESS_TOKEN.length<32||parts.shift()!==env.ACCESS_TOKEN)return json({error:"Not found"},404);
  if(req.method==="OPTIONS")return new Response(null,{headers:cors});
  if(req.method!=="GET")return json({error:"Method not allowed"},405);
  const p=parts.join("/");
  if(p==="manifest.json")return json(manifest);
  if(!env.PLAYLISTS)return json({error:"KV non configurato"},503);
  const {s,allowed,data,guide}=await getCatalogue(env);
  if(p==="status.json")return json({updated:s.updated,configuredPlaylists:allowed.size,readablePlaylists:Object.values(s.status).filter(x=>x.count>0&&!x.retained).length,retainedPlaylists:Object.values(s.status).filter(x=>x.retained).length,pendingPlaylists:Object.values(s.status).filter(x=>x.pending).length,entries:data.entries.length,channels:data.groups.length,alternatives:data.alternatives,excludedChannels:data.excluded,mergedNames:data.mergedNames,identityConflicts:data.identityConflicts,displayConflicts:data.displayConflicts,sharedLogoGroups:data.sharedLogoGroups,priorityMissing:data.priorityMissing,priorityDiagnostics:data.priorityDiagnostics,premiumCoverage:data.premiumCoverage,channelsWithAudience:data.groups.filter(g=>g.audience!==null).length,channelsWithoutAudience:data.groups.filter(g=>g.audience===null).length,firstChannels:data.groups.slice(0,20).map(g=>g.name),audiencePeriod:"2026-10",catalogOrder:data.groups.map(g=>({name:g.name,position:g.position,orderBlock:g.orderBlock,lcn:g.lcn??null,displayNumber:g.number,averageAudience:g.audience})),regionalMissing:data.regionalMissing,missingLogos:data.groups.filter(g=>!BRAND_ASSETS[g.key]&&!g.poster).map(g=>g.name),generatedLogos:data.groups.filter(g=>BRAND_ASSETS[g.key]).length,sources:Object.fromEntries(Object.entries(s.status).filter(([k])=>allowed.has(k)))});
  if(p==="italia-completa.m3u")return new Response("#EXTM3U\n"+data.entries.map(e=>{let info=e.info;let q=false,i=0;for(;i<info.length;i++){if(info[i]==='"')q=!q;if(!q&&info[i]===",")break;}let head=info.slice(0,i).replace(/\s+(?:tvg-chno|tvg-lcn|channel-number|lcn|tvg-logo)="[^"]*"/gi,"");return [head+(e.brandLogo?' tvg-logo="'+e.brandLogo.replace(/"/g,"%22")+'"':"")+' tvg-chno="'+e.number+'",'+e.number+" · "+e.displayName,...e.opts,e.url].join("\n");}).join("\n")+"\n",{headers:{...cors,"Content-Type":"audio/x-mpegurl","Cache-Control":"no-store"}});
  if(/^catalog\/tv\/italia(?:\/.*)?\.json$/.test(p)){
    const q=new URLSearchParams(p.replace(/^catalog\/tv\/italia\/?/,"").replace(/\.json$/,"")).get("search")||u.searchParams.get("search")||"";
    return json({metas:data.groups.filter(g=>!q||[g.name,...(g.originalNames||[])].some(n=>normalize(n).includes(normalize(q)))||g.key===canonicalKey(q,s.geo||{})||(/^\d+$/.test(q.trim())&&String(g.number)===q.trim())).map(g=>meta(g,u.origin,guide))});
  }
  const m=p.match(/^(meta|stream)\/tv\/(.+)\.json$/);if(m){
    let id;try{id=decodeURIComponent(m[2]);}catch{return json({error:"ID non valido"},400);}
    const legacyKey=canonicalKey(id.replace(/^tvic:/,""),s.geo||{});
    const g=data.groups.find(x=>x.id===m[2]||decodeURIComponent(x.id)===id||x.id===id||x.key===legacyKey);
    return m[1]==="meta"?json({meta:g?meta(g,u.origin,guide):null}):json({streams:g?.entries.slice(0,1).map(e=>({name:"Diretta TV · "+e.source,title:guideDescription(guide.get(g.key)),url:e.url,behaviorHints:{notWebReady:true}}))||[]});
  }return json({error:"Not found"},404);
}
export default {fetch:handle,scheduled(_e,env,ctx){ctx.waitUntil(primaryState(env));}};
