import io
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import update_primary as primary
from update_primary import playlist, select

A = "https://example.com/a.m3u8"
B = "https://example.com/b.m3u8"


class PrimarySelectionTest(unittest.TestCase):
    def result(self, entries, previous, probe=lambda _: False):
        return select(entries, previous, {"channels": {"one": {"supplement": B}}},
                      {"channels": {"one": [A, B]}, "identity_required": {}},
                      {"blocked_hosts": [], "approved_only": {}, "blocked_by_channel": {}}, probe)

    def test_incomplete(self):
        with self.assertRaises(ValueError):
            self.result({}, {"entryCount": 100, "channels": {}})
        with self.assertRaises(ValueError):
            playlist("#EXTM3U\n#EXT-X-TARGETDURATION:6\n")

    def test_retain_or_replace(self):
        prior = {"entryCount": 1, "channels": {"one": {"url": A, "tvgId": "One"}}}
        self.assertEqual(self.result({"https://example.com/other": "Other"}, prior)["channels"], prior["channels"])
        self.assertEqual(self.result({A: "Other"}, prior)["channels"], {})
        self.assertEqual(self.result({B: "One"}, prior)["channels"]["one"]["url"], B)

    def test_probe_changed(self):
        prior = {"entryCount": 0, "channels": {}}
        entries = playlist('#EXTM3U\n#EXTINF:-1 tvg-id="One",One\n' + A)
        self.assertEqual(self.result(entries, prior)["channels"], {})
        self.assertEqual(self.result(entries, prior, lambda _: True)["channels"]["one"]["url"], A)


class ProbeTest(unittest.TestCase):
    def test_requires_audio_and_video_packets(self):
        for streams, expected in [
            ([{"codec_type": "audio", "nb_read_packets": "3"},
              {"codec_type": "video", "nb_read_packets": "5"}], True),
            ([{"codec_type": "video", "nb_read_packets": "5"}], False),
            ([{"codec_type": "audio", "nb_read_packets": "0"},
              {"codec_type": "video", "nb_read_packets": "5"}], False),
            ([{"codec_type": "audio", "nb_read_packets": "3"},
              {"codec_type": "video", "nb_read_packets": "N/A"}], False),
        ]:
            with self.subTest(streams=streams):
                output = json.dumps({"streams": streams}).encode()
                with patch.object(primary.subprocess, "run",
                                  return_value=subprocess.CompletedProcess([], 0, stdout=output)):
                    self.assertEqual(primary.has_av(A), expected)

    def test_failed_probe_rejects_candidate(self):
        for error in (subprocess.TimeoutExpired("ffprobe", 16),
                      subprocess.CalledProcessError(1, "ffprobe")):
            with self.subTest(error=error):
                with patch.object(primary.subprocess, "run", side_effect=error):
                    self.assertFalse(primary.has_av(A))
        with patch.object(primary.subprocess, "run",
                          return_value=subprocess.CompletedProcess([], 0, stdout=b"invalid JSON")):
            self.assertFalse(primary.has_av(A))

    def test_missing_dependency_is_not_a_bad_stream(self):
        with patch.object(primary.subprocess, "run", side_effect=FileNotFoundError("ffprobe")):
            with self.assertRaisesRegex(RuntimeError, "ffprobe is unavailable"):
                primary.has_av(A)

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"),
                         "ffmpeg and ffprobe are required for the local media test")
    def test_real_probe_with_local_media(self):
        with tempfile.TemporaryDirectory() as folder:
            video = Path(folder) / "video.mp4"
            audio_video = Path(folder) / "audio-video.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                            "color=c=black:s=64x64:r=10", "-t", "3", "-c:v",
                            "mpeg4", "-an", str(video)], check=True, timeout=30)
            subprocess.run(["ffmpeg", "-v", "error", "-i", str(video), "-f", "lavfi",
                            "-i", "anullsrc=r=44100:cl=mono", "-shortest", "-c:v",
                            "copy", "-c:a", "aac", str(audio_video)], check=True, timeout=30)
            self.assertFalse(primary.has_av(str(video)))
            self.assertTrue(primary.has_av(str(audio_video)))


class UpdateSafetyTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.index = root / "primary-selection.json"
        files = {
            "primary-selection.json": {
                "entryCount": 1, "channels": {"one": {"url": A, "tvgId": "One"}}},
            "simple-playlist.json": {
                "primary": "https://example.com/italy.m3u", "channels": {"one": {}, "two": {}}},
            "source-identity-review.json": {
                "channels": {"one": [A], "two": [B]}, "identity_required": {}},
            "source-quarantine.json": {
                "blocked_hosts": [], "approved_only": {}, "blocked_by_channel": {}},
            "epg-guide.json": {"sentinel": "existing guide"},
        }
        for name, value in files.items():
            (root / name).write_text(json.dumps(value) + "\n")
        self.before = {path.name: path.read_bytes() for path in root.iterdir()}
        for name, value in (("ROOT", root), ("INDEX", self.index)):
            change = patch.object(primary, name, value)
            change.start()
            self.addCleanup(change.stop)

    def assert_snapshots_unchanged(self):
        self.assertEqual({path.name: path.read_bytes() for path in self.index.parent.iterdir()},
                         self.before)

    def test_missing_ffprobe_aborts_before_download(self):
        with patch.object(primary.shutil, "which", return_value=None):
            with patch.object(primary.urllib.request, "urlopen") as download:
                with self.assertRaisesRegex(RuntimeError, "ffprobe is unavailable"):
                    primary.main()
                download.assert_not_called()
        self.assert_snapshots_unchanged()

    def test_ffprobe_disappearing_during_update_preserves_snapshots(self):
        response = io.BytesIO(('#EXTM3U\n#EXTINF:-1 tvg-id="One",One\n' + A +
                               '\n#EXTINF:-1 tvg-id="Two",Two\n' + B + '\n').encode())
        with patch.object(primary.shutil, "which", return_value="/usr/bin/ffprobe"):
            with patch.object(primary.urllib.request, "urlopen", return_value=response):
                with patch.object(primary.subprocess, "run", side_effect=FileNotFoundError("ffprobe")):
                    with self.assertRaisesRegex(RuntimeError, "ffprobe is unavailable"):
                        primary.main()
        self.assert_snapshots_unchanged()
