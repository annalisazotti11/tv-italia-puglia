"""Recover only previously audited, channel-scoped FTA URLs appearing in public IPTV-org, Free-TV and Sfiorini lists.
Never open the media URLs, inspect paid-TV sources, or add unknown routes."""
import json
import pathlib
import re
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
SOURCES = (
    ("IPTV-org Italia", "https://iptv-org.github.io/iptv/countries/it.m3u"),
    ("IPTV-org lingua italiana", "https://iptv-org.github.io/iptv/languages/ita.m3u"),
    ("Free-TV IPTV (globale)", "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8"),
    ("Sfiorini IPTV Italy", "https://raw.githubusercontent.com/sfiorini/IPTV-Italy/main/iptvitaly.m3u"),
)

def read_json(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))

def flat(name):
    import unicodedata
    name = unicodedata.normalize("NFKD", name).lower()
    name = re.sub(r"\s+(?:hd|fhd|sd)$", "", name)
    return re.sub(r"[^a-z0-9]", "", name)

def eligible():
    catalog = (ROOT / "complete/catalog.mjs").read_text(encoding="utf-8")
    names = set()
    for group in ("PERSONAL_LOCAL", "PERSONAL_NATIONAL"):
        match = re.search(r"const " + group + r"=(\[[^\n]+\]);", catalog)
        if not match:
            raise ValueError("FTA catalogue unavailable")
        names.update(map(flat, json.loads(match.group(1))))
    names.update(("skytg24", "italia2", "radiorai2visual", "radio2visual"))
    review = read_json("data/source-identity-review.json")
    policy = read_json("data/source-quarantine.json")
    audit = read_json("data/audited-streams.json")
    by_url = {}
    conflicting = set()
    for cid, ch in audit["channels"].items():
        name = ch.get("name", "")
        if flat(name) not in names:
            continue
        for row in ch.get("verified", []):
            url = row.get("url", "")
            u = urllib.parse.urlsplit(url)
            if u.scheme != "https" or u.username or u.password or u.query or u.fragment:
                continue
            if not u.hostname or u.hostname in policy.get("blocked_hosts", []):
                continue
            if url not in review["channels"].get(cid, []):
                continue
            if url in policy.get("blocked_by_channel", {}).get(cid, []):
                continue
            if cid in policy.get("approved_only", {}) and url not in policy["approved_only"][cid]:
                continue
            if not (row.get("playback_ready") and row.get("has_video") and row.get("has_audio") and row.get("content_status") == "no_high_confidence_flag"):
                continue
            if url in by_url and by_url[url][0] != cid:
                conflicting.add(url)
            by_url[url] = (cid, name)
    return {url: item for url, item in by_url.items() if url not in conflicting}

def playlist_urls(text):
    if not text.lstrip("\ufeff \r\n").startswith("#EXTM3U"):
        raise ValueError("Not M3U")
    if re.search(r"(?m)^#EXT-X-(?:STREAM-INF|TARGETDURATION|MEDIA-SEQUENCE):", text):
        raise ValueError("Not a channel list")
    return {line.strip() for line in text.splitlines() if line.strip().startswith("https://")}

def matches(allowed, text, source):
    rows = []
    for url in sorted(playlist_urls(text) & allowed.keys()):
        _, name = allowed[url]
        rows.append({"name": name, "url": url, "logo": "", "id": "", "info": "#EXTINF:-1," + name,
                     "source": source + " — FTA audit/review match", "opts": []})
    return rows

def main():
    allowed = eligible()
    result = {}
    for source, url in SOURCES:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "TVItaliaComplete-FTA-review/1.0"})
            with urllib.request.urlopen(req, timeout=20) as response:
                body = response.read(6000001)
            if len(body) > 6000000:
                raise ValueError("Playlist too large")
            rows = matches(allowed, body.decode("utf-8-sig"), source)
            for row in rows:
                result.setdefault(row["url"], row)
            print(source + ": " + str(len(rows)) + " previously reviewed FTA matches")
        except Exception as exc:
            print(source + ": unavailable (" + type(exc).__name__ + "); no new routes")
    path = ROOT / "complete/reviewed-iptv-org.mjs"
    path.write_text("// Generated: exact reviewed FTA matches only.\nexport default " +
                    json.dumps(list(result.values()), ensure_ascii=False, indent=2) + ";\n", encoding="utf-8")
    print("Distinct imported FTA matches:", len(result))

if __name__ == "__main__":
    # Offline parser smoke test: no media requests.
    approved = {"https://example.invalid/approved.m3u8": ("id", "Rai 1")}
    sample = "#EXTM3U\n#EXTINF:-1,Rai 1\nhttps://example.invalid/approved.m3u8\n#EXTINF:-1,Other\nhttps://example.invalid/unknown.m3u8\n"
    assert len(matches(approved, sample, "fixture")) == 1
    main()
