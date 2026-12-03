import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workerSource = await readFile(
  new URL('../cloudflare/worker-tv-v5.1.4.js', import.meta.url),
  'utf8'
);
const { default: worker } = await import(
  'data:text/javascript;base64,' + Buffer.from(workerSource).toString('base64')
);

const repo = 'https://raw.githubusercontent.com/annalisazotti11/tv-italia-puglia/refs/heads/main';
const now = new Date().toISOString();
const raiId = 'tvip_1_rai-1-hd';
const tv8Id = 'tvip_8_tv8';
const excludedId = 'tvip_sat_test_archived';
const excludedUrl = 'https://cdn.example/archive/live.m3u8';
const skyId = 'tvip_community_sky_cinema_due';
const daznId = 'tvip_community_dazn_serie_a';
const bestUrl = 'https://cdn.example/rai1/best.m3u8';
const reserveUrl = 'https://cdn2.example/rai1/reserve.m3u8';
const unreviewedUrl = 'https://community.example/sky-cinema-due/master.m3u8';

function row(url, rank) {
  return {
    url,
    source: 'Percorso emittente/CDN già revisionato',
    kind: 'HLS',
    checked_at: now,
    playback_checked_at: now,
    playback_ready: true,
    has_audio: true,
    has_video: true,
    content_status: 'no_high_confidence_flag',
    sampled_frames: 3,
    playback_height: 1080,
    rank_score: rank
  };
}

const audited = {
  schema: 1,
  mode: 'reviewed_visual_gate_v1',
  generated_at: now,
  summary: { visible: 1, monitored_channels: 2 },
  channels: {
    [raiId]: {
      name: 'Rai 1 HD',
      number: '1',
      group: 'Rai',
      verified: [row(reserveUrl, 100), row(bestUrl, 250)]
    },
    [excludedId]: {name: 'Archived test', group: 'Other', verified: [row(excludedUrl, 999)]},
    [skyId]: {
      name: 'Sky Cinema Due',
      number: '',
      group: 'Canali community da verificare',
      verified: [row(unreviewedUrl, 999)]
    }
  }
};

const policy = {
  schema: 1,
  blocked_hosts: [],
  approved_only: { 'tvip_5_canale-5-hd': [] },
  blocked_by_channel: {}
};

const review = {
  schema: 1,
  channels: { [raiId]: [bestUrl, reserveUrl], [excludedId]: [excludedUrl] },
  identity_required: {}
};

const watchlist = {
  schema: 1,
  channels: [
    {id: excludedId, name: 'Archived test', catalog_excluded: true},
    {
      id: skyId,
      name: 'Sky Cinema Due',
      group: 'Canali community da verificare',
      premium: true,
      discovery_only: true
    },
    {
      id: daznId,
      name: 'DAZN Serie A',
      group: 'Canali community da verificare',
      premium: true,
      discovery_only: true
    }
  ]
};

const files = new Map([
  ['/data/audited-streams.json', JSON.stringify(audited)],
  ['/data/source-quarantine.json', JSON.stringify(policy)],
  ['/data/source-identity-review.json', JSON.stringify(review)],
  ['/TV_Italia_Puglia_con_loghi.m3u',
    '#EXTM3U\n#EXTINF:-1 tvg-chno="1" group-title="Rai",Rai 1 HD\nhttps://cdn.example/rai1/best.m3u8\n'],
  ['/data/additional-channels.m3u', '#EXTM3U\n#EXTINF:-1 tvg-chno="8" group-title="TV",TV8\nhttps://example.org/unused.m3u8\n'],
  ['/data/channel-watchlist.json', JSON.stringify(watchlist)],
  ['/data/epg-guide.json', JSON.stringify({ schema: 1, channels: {} })]
]);

const originalFetch = globalThis.fetch;
globalThis.fetch = async input => {
  const url = String(input);
  if (!url.startsWith(repo)) throw new Error('Unexpected external request: ' + url);
  const path = url.slice(repo.length);
  if (!files.has(path)) throw new Error('Unexpected repository path: ' + path);
  return new Response(files.get(path), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
};

try {
  let response = await worker.fetch(new Request('https://worker.test/manifest.json'));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).version, '5.1.4');

  response = await worker.fetch(new Request('https://worker.test/debug/channels.json'));
  assert.equal(response.status, 200);
  const debug = await response.json();
  assert.equal(debug.version, '5.1.4');
  assert.equal(debug.watchlistCount, 2);
  assert.equal(debug.discoveryOnlyCount, 2);
  assert.equal(debug.visible, 1);
  assert.equal(debug.directVerified, 1);
  assert.equal(debug.officialWebOnly, 0);
  assert.equal(debug.monitored, 4);
  assert.equal(debug.excludedCount, 1);
  assert.ok(!debug.channels.some(c => c.id === excludedId));

  const sky = debug.channels.find(c => c.id === skyId);
  const dazn = debug.channels.find(c => c.id === daznId);
  assert.ok(sky, 'Sky Cinema Due must be present in the monitored list');
  assert.ok(dazn, 'DAZN Serie A must be present in the monitored list');
  assert.equal(sky.discoveryOnly, true);
  assert.equal(sky.premium, true);
  assert.equal(sky.sources, 0, 'unreviewed community stream must not be exposed');
  assert.equal(dazn.discoveryOnly, true);
  assert.equal(dazn.sources, 0);

  response = await worker.fetch(new Request('https://worker.test/catalog/tv/tv-italia-puglia.json'));
  const catalog = await response.json();
  assert.deepEqual(catalog.metas.map(x => x.id), [raiId],
    'only verified direct streams appear; external pages and unreviewed candidates remain hidden');

  response = await worker.fetch(new Request('https://worker.test/stream/tv/' + raiId + '.json'));
  const best = await response.json();
  assert.equal(best.streams.length, 1, 'only one source may be returned');
  assert.equal(best.streams[0].url, bestUrl, 'highest-ranked reviewed source must win');

  response = await worker.fetch(new Request('https://worker.test/stream/tv/' + tv8Id + '.json'));
  const fallback = await response.json();
  assert.equal(fallback.streams.length, 0, 'no web-only fallback');

  response = await worker.fetch(new Request('https://worker.test/stream/tv/' + skyId + '.json'));
  const hidden = await response.json();
  assert.equal(hidden.streams.length, 0, 'unreviewed candidate must stay hidden');

  response = await worker.fetch(new Request('https://worker.test/stream/tv/' + excludedId + '.json'));
  assert.equal((await response.json()).streams.length, 0, 'archived channel cannot be replayed from a cached ID');

  // A missed visual audit must not erase reviewed public routes.
  const staleDate = new Date(Date.now() - 4 * 86400000).toISOString();
  const stale = JSON.parse(JSON.stringify(audited));
  stale.generated_at = staleDate;
  stale.channels[raiId].verified = [
    {...row(reserveUrl, 100), checked_at: staleDate, playback_checked_at: staleDate},
    {...row(bestUrl, 250), checked_at: staleDate, playback_checked_at: staleDate,
      identity_required: true, identity_status: 'watermark_observed'}
  ];
  files.set('/data/audited-streams.json', JSON.stringify(stale));
  const freshModule = async (label) => (await import(
    'data:text/javascript;base64,' + Buffer.from(workerSource + '\n// ' + label).toString('base64')
  )).default;
  const staleWorker = await freshModule('missed audit');
  const staleCatalog = await (await staleWorker.fetch(new Request('https://worker.test/catalog/tv/tv-italia-puglia.json'))).json();
  assert.deepEqual(staleCatalog.metas.map(x => x.id), [raiId]);
  const staleStream = await (await staleWorker.fetch(new Request('https://worker.test/stream/tv/' + raiId + '.json'))).json();
  assert.equal(staleStream.streams[0].url, reserveUrl, 'only a previously reviewed public route gets grace');
  assert.match(staleStream.streams[0].description, /in attesa di nuovo audit/);
  const oldDate = new Date(Date.now() - 8 * 86400000).toISOString();
  stale.generated_at = oldDate;
  files.set('/data/audited-streams.json', JSON.stringify(stale));
  const expiredWorker = await freshModule('expired audit');
  const expired = await (await expiredWorker.fetch(new Request('https://worker.test/catalog/tv/tv-italia-puglia.json'))).json();
  assert.equal(expired.metas.length, 0, 'grace must expire');
  const local = JSON.parse(JSON.stringify(audited));
  local.channels[raiId].verified = [];
  local.channels[raiId].audit = {failed:{http_403:1}};
  files.set('/data/audited-streams.json', JSON.stringify(local));
  files.set('/data/client-route-evidence.json', JSON.stringify({schema:1,local_candidates:{
    [raiId]:{url:bestUrl,observed_at:now,evidence:'user_reported_exact_route_vlc'}
  },last_visual:{}}));
  const localWorker = await freshModule('local candidate');
  const localStream = await (await localWorker.fetch(new Request('https://worker.test/stream/tv/' + raiId + '.json'))).json();
  assert.equal(localStream.streams[0].url, bestUrl);
  assert.match(localStream.streams[0].description, /disponibilità non garantita/);
  const localDebug = await (await localWorker.fetch(new Request('https://worker.test/debug/channels.json'))).json();
  assert.equal(localDebug.localCandidates, 1);
  assert.equal(localDebug.directVerified, 0);
  local.channels[raiId].audit.failed = {protected_manifest:1};
  files.set('/data/audited-streams.json', JSON.stringify(local));
  const blockedWorker = await freshModule('blocked');
  assert.equal((await (await blockedWorker.fetch(new Request('https://worker.test/stream/tv/' + raiId + '.json'))).json()).streams.length,0);
  console.log('Worker 5.1.4 tests passed: watchlist metadata, visibility gate, identity review and best-source selection.');
} finally {
  globalThis.fetch = originalFetch;
}
