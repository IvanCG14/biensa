import json, unittest
from datetime import datetime, timezone, timedelta
from app.ingest import protocol as P

NOW = datetime(2026, 11, 23, 12, 0, tzinfo=timezone.utc)
REC = {"b": 1, "s": 0, "u": 10, "t": 1700000000, "h": 720, "p": 721, "rr": 833, "cv": 28, "e": 6, "q": 100, "f": 1024}


def j(o): return json.dumps(o).encode()


class Topic(unittest.TestCase):
    def test_ok(self):
        self.assertEqual(P.parse_topic("biensa/v1/BIENSA-0001/tele"), ("BIENSA-0001", "tele"))
    def test_bad(self):
        for t in ("biensa/v2/BIENSA-0001/tele", "biensa/v1/BIENSA-1/tele", "biensa/v1/BIENSA-0001/x", "biensa/v1/+/tele"):
            with self.assertRaises(P.ProtocolError): P.parse_topic(t)


class Decode(unittest.TestCase):
    def test_tele_contract_example(self):
        b = P.decode("tele", j({"v": 1, "bk": 0, "r": [REC]}))
        self.assertEqual(b.records[0].h, 720); self.assertEqual(b.bk, 0)
    def test_sync_8(self):
        recs = [dict(REC, s=i) for i in range(8)]
        self.assertEqual(len(P.decode("sync", j({"v": 1, "bk": 52, "r": recs})).records), 8)
    def test_alert_contract_example(self):
        a = P.decode("alert", j({"v": 1, "ev": 1, "a": 16, "b": 1, "s": 20, "t": 1700000020, "h": 1300, "q": 100, "f": 1040}))
        self.assertEqual((a.ev, a.a, a.h), (1, 16, 1300))
    def test_status(self):
        s = P.decode("status", j({"v": 1, "st": "online", "fw": "1.0", "b": 1, "bk": 0, "rssi": -60}))
        self.assertEqual((s.st, s.rssi), ("online", -60))
        self.assertEqual(P.decode("status", j({"v": 1, "st": "offline"})).fw, None)
    def test_unknown_keys_tolerated(self):
        P.decode("tele", j({"v": 1, "x": 9, "r": [dict(REC, zz=1)]}))
    def test_rejects(self):
        bad = [j({"v": 2, "r": [REC]}), j({"v": 1, "r": []}), j({"v": 1, "r": [dict(REC, h=9999999)]}),
               j({"v": 1, "r": [dict(REC, q=True)]}), j({"v": 1, "r": [{k: v for k, v in REC.items() if k != "cv"}]}),
               j({"v": 1, "r": [dict(REC, s=1.5)]}), b"not json", b"[]", b"x" * 5000]
        for p in bad:
            with self.assertRaises(P.ProtocolError, msg=p[:40]): P.decode("tele", p)
        with self.assertRaises(P.ProtocolError): P.decode("alert", j({"v": 1, "ev": 3, "a": 16, "b": 1, "s": 1, "t": 0, "h": 0, "q": 0, "f": 0}))
        with self.assertRaises(P.ProtocolError): P.decode("status", j({"v": 1, "st": "meh"}))


class Time(unittest.TestCase):
    def test_valid(self):
        ts, ok = P.resolve_ts(1700000000, 1024, NOW); self.assertTrue(ok); self.assertEqual(int(ts.timestamp()), 1700000000)
    def test_no_valid_flag_uses_received(self):
        self.assertEqual(P.resolve_ts(1700000000, 0, NOW), (NOW, False))
    def test_t_zero(self):
        self.assertEqual(P.resolve_ts(0, 1024, NOW), (NOW, False))
    def test_future_and_ancient_rejected(self):
        self.assertFalse(P.resolve_ts(int((NOW + timedelta(days=30)).timestamp()), 1024, NOW)[1])
        self.assertFalse(P.resolve_ts(946684800, 1024, NOW)[1])   # año 2000: RTC sin pila
        self.assertFalse(P.resolve_ts(2**62, 1024, NOW)[1])


class Flags(unittest.TestCase):
    def test_masks(self):
        self.assertEqual(P.ALERT_MASK, 112)
        self.assertEqual(P.decode_flags(1024 | 512 | 16), ["HR_HIGH", "STORED_OFFLINE", "TIME_VALID"])


if __name__ == "__main__":
    unittest.main()
