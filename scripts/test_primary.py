import unittest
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
