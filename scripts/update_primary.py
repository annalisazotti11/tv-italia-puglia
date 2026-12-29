"""Publish channel-scoped matches from the Italian playlist; retain the last usable selection."""
import json
import re
import shutil
from datetime import datetime, timezone
import subprocess
from collections import Counter
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "data"
INDEX = ROOT / "primary-selection.json"


def read(name):
    return json.loads((ROOT / name).read_text())


def playlist(text):
    lines = text.lstrip("\ufeff").splitlines()
    if not lines or lines[0].strip() != "#EXTM3U" and not lines[0].startswith("#EXTM3U "):
        raise ValueError("Invalid M3U header")
    entries = {}
    pending = None
    for line in map(str.strip, lines[1:]):
        if line.startswith("#EXT-X-"):
            raise ValueError("Expected a channel list")
        if line.startswith("#EXTINF:"):
            pending = re.search(r'tvg-id="([^"]*)"', line)
        elif line and not line.startswith("#"):
            if pending and line.startswith(("https://", "http://")):
                entries[line] = pending[1]
            pending = None
    return entries


def has_av(url):
    try:
        p = subprocess.run(["ffprobe", "-v", "error", "-rw_timeout", "5000000",
                            "-read_intervals", "%+2", "-count_packets", "-show_entries",
                            "stream=codec_type,nb_read_packets", "-of", "json", url],
                           capture_output=True, timeout=16, check=True)
        return {"audio", "video"} <= {s["codec_type"] for s in json.loads(p.stdout)["streams"]
                                      if str(s.get("nb_read_packets", "")).isdigit() and int(s["nb_read_packets"]) > 0}
    except FileNotFoundError as exc:
        # A missing dependency is an update failure, not a bad stream.
        raise RuntimeError("ffprobe is unavailable; install the ffmpeg package. "
                           "Previous selection retained.") from exc
    except (subprocess.SubprocessError, ValueError, KeyError):
        return False


def select(entries, previous, config, review, policy, probe):
    # A truncated download must not replace yesterday's snapshot.
    if len(entries) < max(1, previous["entryCount"] * 0.8):
        raise ValueError("Incomplete primary playlist; previous selection retained")
    selected = {}
    owners = Counter(u for urls in review["channels"].values() for u in set(urls))
    for cid, channel in config["channels"].items():
        old = previous["channels"].get(cid)
        approved = [u for u in review["channels"].get(cid, []) if u.startswith("https://") and owners[u] == 1
                    and urllib.parse.urlsplit(u).hostname not in policy["blocked_hosts"]
                    and u not in policy["blocked_by_channel"].get(cid, [])
                    and u in policy["approved_only"].get(cid, [u])
                    and u not in review["identity_required"].get(cid, {})]
        if old and old["url"] in approved and (old["url"] not in entries or entries[old["url"]] == old.get("tvgId")):
            selected[cid] = old
        # A known supplement or an unchanged match needs no repeat playback probe.
        for url in dict.fromkeys([channel.get("supplement"), old and old["url"], *approved]):
            if url not in entries or url not in approved:
                continue
            if old and old.get("tvgId") and entries[url] != old["tvgId"]:
                continue
            if url == channel.get("supplement") or (old and old["url"] == url) or probe(url):
                selected[cid] = {"url": url, "tvgId": entries[url]}
                break
    return {"schema": 1, "entryCount": len(entries), "channels": selected}


def main():
    if shutil.which("ffprobe") is None:
        raise RuntimeError("ffprobe is unavailable; install the ffmpeg package. "
                           "Previous selection retained.")
    config = read("simple-playlist.json")
    with urllib.request.urlopen(config["primary"], timeout=25) as response:
        body = response.read(2_000_001)
    if len(body) > 2_000_000:
        raise ValueError("Oversize playlist")
    previous = read(INDEX.name)
    result = select(playlist(body.decode("utf-8-sig")), previous, config,
                    read("source-identity-review.json"), read("source-quarantine.json"), has_av)
    if all(previous.get(k) == v for k, v in result.items()):
        return
    result["updated"] = datetime.now(timezone.utc).isoformat()
    tmp = INDEX.with_suffix(".tmp")
    tmp.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
    tmp.replace(INDEX)
    print(f"{len(result['channels'])} primary matches, {result['entryCount']} distinct entries")


if __name__ == "__main__":
    main()
