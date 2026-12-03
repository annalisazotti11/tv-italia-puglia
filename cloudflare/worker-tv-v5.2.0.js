
// TV Italia + Puglia 5.2.2 — Italia 1 HLS diretto
// Una sola sorgente per canale, preferendo la playlist principale.
// Nessun audit remoto di riproduzione richiesto per mostrare il catalogo.

const VERSION = '5.2.2';
const C5_ID = 'tvip_5_canale-5-hd';
const R4_ID = 'tvip_4_rete-4-hd';
const I1_ID = 'tvip_6_italia-1-hd';
const R4_OFFICIAL_PAGE = 'https://mediasetinfinity.mediaset.it/diretta/rete4_cR4';
const C5_OFFICIAL_PAGE = 'https://mediasetinfinity.mediaset.it/diretta/canale5_cC5';
const OFFICIAL_EXTERNAL = Object.freeze({
  [C5_ID]: C5_OFFICIAL_PAGE,
  [R4_ID]: R4_OFFICIAL_PAGE
});
function officialExternalUrl(id) {
  return OFFICIAL_EXTERNAL[id] || null;
}
const GO_TV_OFFICIAL_PAGE = 'https://gotv.go.com.mt/';
const REPO = 'https://raw.githubusercontent.com/annalisazotti11/tv-italia-puglia/refs/heads/main';
const CATALOG = 'tv-italia-puglia';
const PRIMARY = 'https://raw.githubusercontent.com/iptv-org/iptv/master/streams/it.m3u';
const AGE = 36 * 3600000;
// A missed audit must not erase the public-TV catalog. Never extend the
// freshness of third-party routes requiring identity corroboration.
const PUBLIC_AUDIT_GRACE = 7 * 24 * 3600000;
function lastReviewedPublicRoute(s) {
  return s.identity_required !== true &&
    s.source === 'Percorso emittente/CDN già revisionato';
}
const MAX_STREAMS = 1;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS'
};

const MANIFEST = {
  id: 'community.tv-italia-puglia',
  version: VERSION,
  name: 'TV Italia + Puglia',
  description: 'Dirette italiane e pugliesi: playlist IPTV-org e integrazioni pubbliche revisionate. Riproduzione non garantita.',
  resources: ['catalog', 'meta', 'stream'],
  types: ['tv'],
  idPrefixes: ['tvip_'],
  catalogs: [{
    type: 'tv',
    id: CATALOG,
    name: 'TV Italia + Puglia · Canali TV'
  }]
};

const MEMORY = new Map();

function reply(obj, status = 200, seconds = 0) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      ...CORS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': seconds
        ? `public, max-age=${seconds}`
        : 'no-store'
    }
  });
}

function escapeXml(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;'
  }[c]));
}

function slug(v) {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'tv';
}

function attrs(line) {
  return Object.fromEntries(
    [...line.matchAll(/([\w-]+)="([^"]*)"/g)]
      .map(x => [x[1], x[2]])
  );
}

function safeUrl(value) {
  try {
    if (
      typeof value !== 'string' ||
      value.length > 3000 ||
      /[\x00-\x1f]/.test(value)
    ) return false;

    const u = new URL(value);

    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      u.hash ||
      (
        u.port &&
        !['443', '8080', '8081', '8443', '1936']
          .includes(u.port)
      ) ||
      /^\d+(?:\.\d+){3}$|^\[|(?:^|\.)(?:localhost|local|internal)$/
        .test(u.hostname)
    ) return false;

    if (!u.search) return true;

    const allowed = {
      '/TACT/11223/tv8web/master.m3u8': true,
      '/TACT/11219/cieloweb/master.m3u8': true,
      '/TACT/12221/web/master.m3u8': true
    };

    if (
      u.hostname !==
        'hlslive-web-gcdn-skycdn-it.akamaized.net' ||
      !allowed[u.pathname]
    ) return false;

    const keys = [...u.searchParams.keys()];

    if (
      keys.length !== 1 ||
      !['hdnts', 'hdnea'].includes(keys[0])
    ) return false;

    const m =
      /^st=(\d{10})~exp=(\d{10})~acl=\/\*~hmac=[a-f0-9]{64}$/i
        .exec([...u.searchParams.values()][0]);

    const now = Math.floor(Date.now() / 1000);

    return !!m &&
      +m[1] <= now + 300 &&
      +m[2] > now + 600 &&
      +m[2] < now + 3 * 365 * 86400;

  } catch {
    return false;
  }
}

function tv8Italy(id, url) {
  if (id !== 'tvip_8_tv8') return true;

  try {
    const u = new URL(url);

    return (
      u.hostname ===
        'hlslive-web-gcdn-skycdn-it.akamaized.net' &&
      u.pathname ===
        '/TACT/11223/tv8web/master.m3u8'
    ) || (
      u.hostname ===
        'tvit.leicaflorianrobert.dev' &&
      u.pathname === '/sky/tv8/stream.m3u8' &&
      !u.search
    );

  } catch {
    return false;
  }
}

function safeLogo(url) {
  try {
    if (!safeUrl(url)) return false;

    const u = new URL(url);

    return [
      'raw.githubusercontent.com',
      'cdn.jsdelivr.net',
      'i.imgur.com',
      'upload.wikimedia.org',
      'images.iptv-org.github.io'
    ].includes(u.hostname) &&
      /\.(?:png|jpe?g|webp)$/i.test(u.pathname);

  } catch {
    return false;
  }
}

// ==============================================
// CACHE GITHUB
// ==============================================

async function load(
  key,
  path,
  parse,
  ms,
  limit = 4500000
) {
  let state = MEMORY.get(key);
  const now = Date.now();

  if (state?.value && state.until > now) {
    return state.value;
  }

  if (state?.pending) return state.pending;

  state = state || {
    value: null,
    until: 0,
    pending: null
  };

  MEMORY.set(key, state);

  state.pending = (async () => {
    try {
      const response = await fetch(REPO + path, {
        cf: {
          cacheEverything: true,
          cacheTtl: Math.max(
            30,
            Math.floor(ms / 1000)
          )
        }
      });

      if (!response.ok) {
        throw Error('HTTP ' + response.status);
      }

      const text = await response.text();

      if (text.length > limit) {
        throw Error('File troppo grande');
      }

      const value = parse(text);

      state.value = value;
      state.until = Date.now() + ms;
      state.error = null;

      return value;

    } catch (e) {
      state.error = e.name || 'error';
      state.until = Date.now() + 30000;
      return state.value;

    } finally {
      state.pending = null;
    }
  })();

  return state.pending;
}

function parseM3U(text) {
  if (!text.trimStart().startsWith('#EXTM3U')) {
    throw Error('M3U non valido');
  }

  const items = new Map();

  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('#EXTINF:')) continue;

    const a = attrs(line);
    const p = line.indexOf(',');

    if (p < 0) continue;

    const name = line.slice(p + 1).trim();
    const number = a['tvg-chno'] || '';

    const id =
      `tvip_${number || slug(name)}_${slug(name)}`;

    if (!items.has(id)) {
      items.set(id, {
        id,
        name,
        number,
        group: a['group-title'] || 'TV Italia',
        logo: a['tvg-logo'] || ''
      });
    }
  }

  return [...items.values()];
}

// La verifica audio/video non identifica l'emittente. Applica sempre il
// filtro di identità separato del repository prima di mostrare una sorgente.
function quarantinePolicy() {
  return load('identity', '/data/source-quarantine.json', text => {
    const p = JSON.parse(text);
    if (p.schema !== 1 || !Array.isArray(p.blocked_hosts) ||
        !p.approved_only || !p.blocked_by_channel ||
        !Array.isArray(p.approved_only['tvip_5_canale-5-hd'])) {
      throw Error('Quarantena non valida');
    }
    return p;
  }, 60000, 250000);
}

function identityAllowed(policy, id, url) {
  if (!policy || !safeUrl(url)) return false;
  const u = new URL(url);
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (policy.blocked_hosts.includes(host)) return false;
  if (Object.hasOwn(policy.approved_only, id) &&
      !policy.approved_only[id].includes(url)) return false;
  return !(policy.blocked_by_channel[id] || []).includes(url);
}

async function snapshot() {
  const [config, policy, review, primary] = await Promise.all([
    load('simpleConfig','/data/simple-playlist.json',text=>{
      const v=JSON.parse(text);
      if(v.schema!==1 || v.primary!==PRIMARY || !v.channels) throw Error('Configurazione non valida');
      return v;
    },300000),
    quarantinePolicy(),
    load('review','/data/source-identity-review.json',text=>{
      const v=JSON.parse(text);
      if(v.schema!==1 || !v.channels) throw Error('Revisione non valida');
      return v;
    },300000),
    load('primary','/data/primary-selection.json',text=>{
      const v=JSON.parse(text);
      if(v.schema!==1 || !v.channels) throw Error('Selezione primaria non valida');
      return v.channels;
    },300000)
  ]);
  if(!config || !policy || !review) return null;
  const owners=new Map(), ambiguous=new Set();
  for(const [id,urls] of Object.entries(review.channels)){
    for(const url of urls){
      if(owners.has(url)&&owners.get(url)!==id) ambiguous.add(url);
      else owners.set(url,id);
    }
  }
  const channels={};
  let fromPrimary=0,fromSupplement=0;
  for(const [id,c] of Object.entries(config.channels)){
    const allowed=url=>typeof url==='string' && !ambiguous.has(url) &&
      (review.channels[id]||[]).includes(url) &&
      !Object.hasOwn(review.identity_required?.[id]||{},url) &&
      identityAllowed(policy,id,url);
    const primaryUrl=primary?.[id]?.url;
    const main=allowed(primaryUrl);
    const url=main?primaryUrl:allowed(c.supplement)?c.supplement:null;
    if(!url) continue;
    if(main) fromPrimary++; else fromSupplement++;
    channels[id]={...c, configured:[{url,source:main?'IPTV-org Italia':'Integrazione emittente/CDN revisionata',
      kind:url.includes('.mpd')?'DASH':'HLS',rank_score:1}]};
    delete channels[id].supplement;
  }
  return {generated_at:new Date().toISOString(),channels,identityPolicy:policy,
    playlists:['IPTV-org Italia'],summary:{mode:'simple_playlist',playlists_configured:1,fromPrimary,fromSupplement,primaryAvailable:!!primary}};
}

function avConfirmed(s) {
  const t = Date.parse(s.playback_checked_at || '');
  return Number.isFinite(t) && Date.now() - t >= 0 && Date.now() - t < AGE &&
    s.playback_ready === true && s.has_video === true && s.has_audio === true;
}

// Non seguire mai reindirizzamenti di Canale 5. Una sorgente non confermata
// viene nascosta; la verifica non tenta di aggirare DRM o geo-restrizioni.
async function confirmCanale5(s) {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 3000);
  try {
    const r = await fetch(s.url, {
      redirect: 'manual', signal: abort.signal,
      headers: { Range: 'bytes=0-8191', Accept: 'application/vnd.apple.mpegurl,application/dash+xml,*/*' }
    });
    if (!r.ok || !r.body) return false;
    const reader = r.body.getReader();
    try {
      let body = '', bytes = 0;
      const decoder = new TextDecoder();
      while (bytes < 8192) {
        const {value, done} = await reader.read();
        if (done) break;
        const chunk = value.subarray(0, 8192 - bytes);
        bytes += chunk.length;
        body += decoder.decode(chunk, {stream: true});
      }
      const text = body.trimStart();
      if (text.startsWith('#EXTM3U'))
        return /#EXT-X-(?:STREAM-INF|TARGETDURATION|MEDIA|INF)/.test(text) &&
          !/#EXT-X-SESSION-KEY|#EXT-X-KEY:(?![^\r\n]*METHOD=NONE)/.test(text);
      return /<MPD[\s>]/i.test(text) && !/<ContentProtection\b/i.test(text);
    } finally {
      try { await reader.cancel(); } catch {}
    }
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function channels() {
  return load(
    'channels',
    '/TV_Italia_Puglia_con_loghi.m3u',
    parseM3U,
    300000
  );
}

function additions() {
  return load(
    'additions',
    '/data/additional-channels.m3u',
    parseM3U,
    300000
  );
}

function watchlist() {
  return load(
    'watchlist',
    '/data/channel-watchlist.json',
    text => {
      const v = JSON.parse(text);
      if (v.schema !== 1 || !Array.isArray(v.channels)) {
        throw Error('Watchlist non valida');
      }
      const seen = new Set();
      return v.channels.filter(item => {
        const id = String(item.id || '').trim();
        const name = String(item.name || '').trim();
        if (!/^tvip_[a-z0-9_-]{3,100}$/.test(id) ||
            !name || name.length > 100 || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    },
    300000,
    500000
  );
}

function epg() {
  return load(
    'epg',
    '/data/epg-guide.json',
    text => {
      const v = JSON.parse(text);

      if (v.schema !== 1 || !v.channels) {
        throw Error('Guida non valida');
      }

      return v;
    },
    600000
  );
}

function guideTemplate() {
  return load(
    'gui',
    '/data/guide-ui.html',
    x => x,
    3600000,
    1500000
  );
}

// ==============================================
// RACCOLTA SORGENTI
// ==============================================

function sourceList(snap,id) {
  return snap?.channels?.[id]?.configured || [];
}
function rank(s){return s.rank_score;}
async function streams(snap,id) {
  if(!/^tvip_[a-z0-9_-]{3,100}$/.test(id)) return reply({streams:[]},400);
  const externalUrl = officialExternalUrl(id);
  if (externalUrl) {
    return reply({
      streams: [{
        name: 'Diretta ufficiale · Mediaset Infinity',
        description: 'Apre la diretta ufficiale nel browser; riproduzione esterna a Nuvio.',
        externalUrl
      }],
      cacheMaxAge: 0,
      sourceCount: 1,
      officialExternal: true
    });
  }
  const s=sourceList(snap,id)[0];
  const isItalia1 = id === I1_ID;
  const result=s?[{
    name:'Diretta TV · '+s.source,
    description:isItalia1
      ? 'Sorgente community HLS IPTV-org · riproduzione diretta in Nuvio · non ufficiale.'
      : 'Sorgente configurata · '+s.kind+' · riproduzione non verificata in tempo reale',
    url:s.url,
    behaviorHints:{notWebReady:true}
  }]:[];
  return reply({streams:result,cacheMaxAge:0,sourceCount:result.length});
}

// ==============================================
// CATALOGO CANALI
// ==============================================

function category(c) {
  const s = (
    c.name + ' ' + (c.group || '')
  ).toLowerCase();

  if (
    c.id === 'tvip_103_rai-3-tgr-puglia' ||
    /puglia|norba|telebari|telerama|antenna sud/.test(s)
  ) return 'puglia';

  if (
    /news|tg24|tgcom|rainews|euronews|france 24/.test(s)
  ) return 'news';

  if (
    /sport|dazn|eurosport|supertennis/.test(s)
  ) return 'sport';

  if (
    /radio|rtl|deejay|m2o|kiss kiss/.test(s)
  ) return 'radio';

  return 'nazionali';
}

const SELECTED_LCN = new Set([
  1,2,3,4,5,6,7,8,9,10,
  11,12,13,14,15,16,17,18,19,20,
  21,22,23,24,25,26,27,28,29,30,
  31,32,33,34,35,36,37,38,39,40,
  41,42,43,44,45,46,47,48,49,50,
  51,52,54,55,56,57,58,60,63,64,
  65,66,67,69,70,78,103,145,158
]);

function featured(c) {
  return (
    SELECTED_LCN.has(Number(c.number)) ||
    category(c) === 'puglia' ||
    /^(sky |dazn |eurosport |now |euronews italiano|france 24 italiano)/i
      .test(c.name)
  );
}

function order(c) {
  const n = Number(c.number);
  return n === 103 ? 0.5 : n > 0 ? n : 99999;
}

function program(guide, id) {
  const list = guide?.channels?.[id]?.programmes;

  if (!Array.isArray(list)) {
    return {
      current: null,
      next: null,
      progress: 0
    };
  }

  const now = Date.now();
  let current = null;
  let next = null;

  for (const p of list) {
    const a = Date.parse(p.start);
    const b = Date.parse(p.stop);

    if (
      !Number.isFinite(a) ||
      !Number.isFinite(b) ||
      b <= a
    ) continue;

    if (a <= now && now < b) {
      current = p;
    } else if (
      a > now &&
      (!next || a < Date.parse(next.start))
    ) {
      next = p;
    }
  }

  const progress = current
    ? Math.min(
        100,
        Math.max(
          0,
          Math.round(
            100 *
            (now - Date.parse(current.start)) /
            (
              Date.parse(current.stop) -
              Date.parse(current.start)
            )
          )
        )
      )
    : 0;

  return {
    current,
    next,
    progress
  };
}

function time(date) {
  try {
    return new Intl.DateTimeFormat('it-IT', {
      timeZone: 'Europe/Rome',
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date(date));
  } catch {
    return '';
  }
}

function logo(c, snap) {
  const a = c.logo || '';
  const b =
    snap?.channels?.[c.id]?.logo || '';

  return safeLogo(a)
    ? a
    : safeLogo(b)
      ? b
      : '';
}

function imagePoster(c, origin) {
  return 'https://wsrv.nl/?url=' +
    encodeURIComponent(
      origin +
      '/poster-v512/' +
      encodeURIComponent(c.id) +
      '.svg'
    ) +
    '&w=360&h=540&fit=cover&output=png&v=512';
}

function preview(c, origin, guide, snap) {
  const p = program(guide, c.id);
  const l = logo(c, snap);

  const parts = [
    String(c.number) === '103'
      ? 'Rai 3 · TGR Puglia'
      : c.number
        ? 'Canale ' + c.number + ' · ' + c.group
        : c.group
  ];

  if (!sourceList(snap,c.id).length && !officialExternalUrl(c.id)) parts.push('Diretta temporaneamente non disponibile');
  if (p.current) {
    parts.unshift(
      'ORA IN ONDA · ' +
      time(p.current.start) +
      '–' +
      time(p.current.stop) +
      ' · ' +
      p.current.title
    );

    if (p.next) {
      parts.push(
        'A seguire · ' +
        time(p.next.start) +
        ' · ' +
        p.next.title
      );
    }
  } else {
    parts.unshift('Diretta TV');
  }

  return {
    id: c.id,
    type: 'tv',
    name: c.name,
    poster: imagePoster(c, origin),
    posterShape: 'poster',
    description: parts.join('\n'),
    ...(l ? { logo: l } : {}),
    behaviorHints: {
      isLive: true
    }
  };
}

// ==============================================
// LOCANDINE VIOLA MINIMAL
// ==============================================

function base64(bytes) {
  let out = '';

  for (let i = 0; i < bytes.length; i += 30000) {
    out += String.fromCharCode(
      ...bytes.subarray(i, i + 30000)
    );
  }

  return btoa(out);
}

async function posterSvg(c) {
  let embedded = '';

  for (const url of [c.logo, c.fallbackLogo]) {
    if (!safeLogo(url) || embedded) continue;

    try {
      const r = await fetch(url, {
        redirect: 'manual'
      });

      const mime = (
        r.headers.get('content-type') || ''
      ).split(';')[0].toLowerCase();

      if (
        r.ok &&
        ['image/png', 'image/jpeg', 'image/webp']
          .includes(mime)
      ) {
        const bytes = new Uint8Array(
          await r.arrayBuffer()
        );

        if (
          bytes.length > 100 &&
          bytes.length < 400000
        ) {
          embedded =
            'data:' + mime + ';base64,' + base64(bytes);
        }
      }
    } catch {}
  }

  const number = String(c.number) === '103'
    ? '03'
    : String(c.number || '');

  const art = embedded
    ? '<image href="' + embedded +
      '" x="35" y="177" width="330" height="230" ' +
      'preserveAspectRatio="xMidYMid meet"/>'
    : '<text x="200" y="300" text-anchor="middle" ' +
      'fill="#eae4ff" font-family="Arial" ' +
      'font-size="32" font-weight="700">' +
      escapeXml(c.name.slice(0, 24)) +
      '</text>';

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" ' +
    'width="400" height="600" viewBox="0 0 400 600">' +
    '<defs>' +
    '<linearGradient id="b" x1="0" y1="0" ' +
    'x2="1" y2="1">' +
    '<stop stop-color="#18132f"/>' +
    '<stop offset="1" stop-color="#0c091d"/>' +
    '</linearGradient>' +
    '<radialGradient id="g">' +
    '<stop stop-color="#7255bc" stop-opacity=".35"/>' +
    '<stop offset="1" stop-color="#170c35" stop-opacity="0"/>' +
    '</radialGradient>' +
    '</defs>' +
    '<rect width="400" height="600" rx="22" ' +
    'fill="url(#b)"/>' +
    '<ellipse cx="200" cy="285" rx="180" ry="210" ' +
    'fill="url(#g)"/>' +
    '<rect x="8" y="8" width="384" height="584" rx="18" ' +
    'fill="none" stroke="#77689c" stroke-opacity=".3"/>' +
    (
      number
        ? '<text x="30" y="66" fill="#ded9ed" ' +
          'font-size="38" font-family="Arial">' +
          escapeXml(number) +
          '</text>'
        : ''
    ) +
    art +
    '</svg>'
  );
}

// ==============================================
// GUIDA TV WEB
// ==============================================

function guideCard(c, guide, snap) {
  const p = program(guide, c.id);
  const l = logo(c, snap);
  const g = category(c);

  const colors = {
    puglia: '#3ad3ba',
    news: '#6eaaf9',
    sport: '#6be2a2',
    radio: '#f4be78',
    nazionali: '#ac9cf6'
  };

  const n = Number(c.number) === 103
    ? '3 Puglia'
    : c.number || 'TV';

  const title =
    p.current?.title ||
    'Guida TV non disponibile';

  const clock = p.current
    ? time(p.current.start) + ' – ' + time(p.current.stop)
    : 'Guida TV non disponibile';

  const follow = p.next
    ? '<span class="kicker">A seguire · ' +
      escapeXml(time(p.next.start)) +
      '</span><strong>' +
      escapeXml(p.next.title) +
      '</strong>'
    : '<span class="unknown">' +
      'Prossimo programma non disponibile' +
      '</span>';

  return (
    '<article class="channel" data-search="' +
    escapeXml(
      (
        c.name + ' ' +
        (c.group || '') + ' ' +
        title
      ).toLowerCase()
    ) +
    '" data-group="' + g +
    '" style="--accent:' + colors[g] + '">' +
    '<div class="head">' +
    '<div class="logo">' +
    (
      l
        ? '<img src="' + escapeXml(l) +
          '" alt="" loading="lazy"/>'
        : '<b>' + escapeXml(n) + '</b>'
    ) +
    '</div>' +
    '<div><div class="channel-name">' +
    escapeXml(c.name) +
    '</div>' +
    '<div class="channel-meta">' +
    escapeXml(n) + ' · ' +
    escapeXml(c.group || 'TV') +
    '</div></div>' +
    '<span class="badge-live">' + 'TV' + '</span>' +
    '</div>' +
    '<section class="program">' +
    '<div class="kicker">' +
    (p.current ? 'Ora in onda' : 'Diretta TV') +
    '</div>' +
    '<h2>' + escapeXml(title) + '</h2>' +
    '<div class="time">' + escapeXml(clock) + '</div>' +
    '<div class="track" role="progressbar" ' +
    'aria-valuemin="0" aria-valuemax="100" ' +
    'aria-valuenow="' + p.progress + '">' +
    '<span style="width:' + p.progress + '%"></span>' +
    '</div>' +
    '<div class="next">' + follow + '</div>' +
    '</section></article>'
  );
}

async function guidePage(all, visible, guide, snap) {
  const t = await guideTemplate();

  if (
    !t ||
    !t.includes('<!-- CHANNELS -->')
  ) {
    return new Response(
      'Guida TV temporaneamente non disponibile',
      {
        status: 503,
        headers: CORS
      }
    );
  }

  const count = visible.filter(c =>
    program(guide, c.id).current
  ).length;

  const html = t
    .replace(
      '<!-- CHANNELS -->',
      visible.map(c =>
        guideCard(c, guide, snap)
      ).join('')
    )
    .replace(
      '<!-- VISIBLE_COUNT -->',
      String(visible.length)
    )
    .replace(
      '<!-- EPG_COUNT -->',
      String(count)
    )
    .replace(
      '<!-- MONITORED_COUNT -->',
      String(all.length)
    )
    .replace(
      '<!-- LAST_CHECK -->',
      escapeXml(
        snap?.generated_at || 'non disponibile'
      )
    );

  return new Response(html, {
    headers: {
      ...CORS,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

// ==============================================
// ARCHIVIO CANALI
// ==============================================

function library(original, extra, snap, watched) {
  const lcns = new Set(
    original.map(x => x.number).filter(Boolean)
  );

  const all = [
    ...original,
    ...extra.filter(x =>
      !x.number || !lcns.has(x.number)
    )
  ];

  const ids = new Set(all.map(x => x.id));

  for (
    const [id, v] of Object.entries(snap?.channels || {})
  ) {
    if (!id.startsWith('tvip_') || ids.has(id)) continue;

    all.push({
      id,
      name: v.name || id,
      number: v.number || '',
      group: v.group || 'Canali TV',
      logo: v.logo || ''
    });

    ids.add(id);
  }

  const names = new Set(all.map(c => slug(c.name)));
  for (const item of watched || []) {
    const id = String(item.id || '').trim();
    const name = String(item.name || '').trim();
    if (!/^tvip_[a-z0-9_-]{3,100}$/.test(id) ||
        !name || name.length > 100) continue;

    const existing = all.find(c => c.id === id);
    if (existing) {
      existing.discoveryOnly = item.discovery_only === true;
      existing.premium = item.premium === true;
      continue;
    }

    const key = slug(name);
    if (ids.has(id) || names.has(key)) continue;

    all.push({
      id,
      name,
      number: String(item.number || ''),
      group: String(item.group || 'Canali da monitorare'),
      logo: String(item.logo || ''),
      discoveryOnly: item.discovery_only === true,
      premium: item.premium === true
    });
    ids.add(id);
    names.add(key);
  }

  for (const c of all) {
    const originalLogo = c.logo || '';
    const archivedLogo =
      snap?.channels?.[c.id]?.logo || '';

    c.logo = logo(c, snap);

    c.fallbackLogo =
      safeLogo(archivedLogo) &&
      archivedLogo !== c.logo
        ? archivedLogo
        : (
            safeLogo(originalLogo) &&
            originalLogo !== c.logo
              ? originalLogo
              : ''
          );
  }

  const excluded = new Set((watched || []).filter(c => c.catalog_excluded === true).map(c => c.id));
  return all.filter(c => !excluded.has(c.id));
}

// ==============================================
// CLOUDFLARE WORKER
// ==============================================

export default {
  async scheduled() {},

  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: CORS
      });
    }

    if (!['GET', 'HEAD'].includes(request.method)) {
      return reply({
        error: 'Metodo non consentito'
      }, 405);
    }

    const u = new URL(request.url);
    const path = u.pathname;

    if (path === '/manifest.json') {
      return reply(MANIFEST, 200, 120);
    }

    try {
      // Usa esclusivamente lo snapshot visivo, la revisione corrente e la quarantena.

      const live = path.match(
        /^\/stream\/tv\/([^/]+)\.json$/
      );

      if (live) {
        const id = decodeURIComponent(live[1]);
        const watched = await watchlist();
        if (!watched || watched.some(c => c.id === id && (c.catalog_excluded === true || c.premium === true || c.discovery_only === true))) {
          return reply({streams: [], cacheMaxAge: 0, sourceCount: 0});
        }
        return streams(await snapshot(), id);
      }

      const needsGuide =
        path === '/' ||
        path === '/guida' ||
        path === '/guida-tv' ||
        path === '/api/guida.json' ||
        path.startsWith('/catalog/') ||
        path.startsWith('/meta/');

      const [
        snap,
        original,
        extra,
        guide,
        watched
      ] = await Promise.all([
        snapshot(),
        channels(),
        additions(),
        needsGuide
          ? epg()
          : Promise.resolve(null),
        watchlist()
      ]);

      if (!snap || !watched) return reply({error: 'Catalogo temporaneamente indisponibile'}, 503);
      const all = library(
        original || [],
        extra || [],
        snap,
        watched || []
      );

      const visible = all
        .filter(c =>
          !c.premium && !c.discoveryOnly && (c.id === 'tvip_103_rai-3-tgr-puglia' || sourceList(snap, c.id).length || officialExternalUrl(c.id))
        )
        .sort(
          (a, b) =>
            order(a) - order(b) ||
            a.name.localeCompare(b.name, 'it')
        );

      if (
        path === '/' ||
        path === '/guida' ||
        path === '/guida-tv'
      ) {
        return guidePage(all, visible, guide, snap);
      }

      if (path === '/api/guida.json') {
        return reply({
          version: VERSION,
          generatedAt:
            guide?.generated_at || null,
          channels: visible.map(c => ({
            id: c.id,
            name: c.name,
            logo: logo(c, snap),
            ...program(guide, c.id)
          }))
        }, 200, 60);
      }

      if (
        path === '/debug/fonti.json' ||
        path === '/debug/notte.json' ||
        path === '/debug/channels.json'
      ) {
        return reply({
          version: VERSION,
          generatedAt: snap?.generated_at || null,
          summary: snap?.summary || null,
          mode: 'simple_playlist',
          playlists: snap?.playlists || [],
          sourceIndexCount:
            snap?.summary?.playlists_configured || 0,
          watchlistCount: (watched || []).filter(x => x.catalog_excluded !== true).length,
          excludedCount: (watched || []).filter(x => x.catalog_excluded === true).length,
          discoveryOnlyCount: (watched || []).filter(x => x.catalog_excluded !== true && x.discovery_only === true).length,
          monitored: all.length,
          visible: visible.length,
          directVerified: 0,
          directConfigured: visible.filter(c => sourceList(snap,c.id).length && !officialExternalUrl(c.id)).length,
          officialWebOnly: visible.filter(c => !!officialExternalUrl(c.id)).length,
          channels: all.map(c => ({
            id: c.id,
            name: c.name,
            verified:
              snap?.channels?.[c.id]?.verified?.length || 0,
            candidates:
              snap?.channels?.[c.id]?.candidates?.length || 0,
            avReady:
              snap?.channels?.[c.id]?.av_ready_count || 0,
            sources:
              officialExternalUrl(c.id) ? 0 : sourceList(snap, c.id).length,
            officialExternal: !!officialExternalUrl(c.id),
            playbackMode: officialExternalUrl(c.id) ? 'official_external' : sourceList(snap,c.id).length ? 'direct_configured' : 'unavailable',
            discoveryOnly: c.discoveryOnly === true,
            premium: c.premium === true
          }))
        });
      }

      if (
        path === '/debug/canale5.json' ||
        path === '/debug/velocita.json'
      ) {
        const id = 'tvip_5_canale-5-hd';

        const ss = sourceList(snap, id)
          .sort((a, b) =>
            rank(b, id) - rank(a, id)
          );

        return reply({
          channel: 'Canale 5',
          lastScan:
            snap?.generated_at || null,
          selected: ss[0]?.url || null,
          sources: ss.map(s => ({
            source: s.source,
            kind: s.kind,
            height:
              s.playback_height || s.height || 0,
            hasAudio: s.has_audio ?? null,
            hasVideo: s.has_video ?? null,
            playbackReady: !!s.playback_ready,
            probeMs: s.probe_ms ?? null,
            rank: rank(s, id),
            reason: s.reason || null,
            url: s.url
          }))
        });
      }

      if (path === '/debug/italia.json') {
        return reply({
          version: VERSION,
          country: request.cf?.country || null,
          note:
            'Playlist principale e integrazioni pubbliche. Una sola sorgente per canale.'
        });
      }

      const cat = path.match(
        /^\/catalog\/tv\/([^/]+)(?:\/[^/]+)?\.json$/
      );

      if (cat) {
        return reply({
          metas:
            decodeURIComponent(cat[1]) === CATALOG
              ? visible.map(c =>
                  preview(c, u.origin, guide, snap)
                )
              : []
        }, 200, 60);
      }

      const post = path.match(
        /^\/poster(?:-v\d+)?\/([^/]+)\.svg$/
      );

      if (post) {
        const c = all.find(x =>
          x.id === decodeURIComponent(post[1])
        );

        return c
          ? new Response(await posterSvg(c), {
              headers: {
                ...CORS,
                'Content-Type':
                  'image/svg+xml; charset=utf-8',
                'Cache-Control':
                  'public, max-age=86400'
              }
            })
          : reply({
              error: 'Canale non trovato'
            }, 404);
      }

      const meta = path.match(
        /^\/meta\/tv\/([^/]+)\.json$/
      );

      if (meta) {
        const c = all.find(x =>
          x.id === decodeURIComponent(meta[1])
        );

        return c
          ? reply({
              meta: preview(
                c, u.origin, guide, snap
              )
            })
          : reply({ meta: null }, 404);
      }

      return reply({
        error: 'Percorso non trovato'
      }, 404);

    } catch {
      return reply({
        error: 'Servizio temporaneamente non disponibile'
      }, 503);
    }
  }
};
