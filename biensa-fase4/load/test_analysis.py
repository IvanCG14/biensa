import unittest
from analysis import histogram, latencies_ms, missing_keys, parse_seq_rows, percentiles, split_by_windows, unseen_live, verdict


class Analysis(unittest.TestCase):
    def test_percentiles_nearest_rank(self):
        self.assertEqual(percentiles(list(map(float, range(1, 101)))), {"p50": 50.0, "p95": 95.0, "p99": 99.0})
        self.assertEqual(percentiles([7.0]), {"p50": 7.0, "p95": 7.0, "p99": 7.0})
        self.assertEqual(percentiles([]), {"p50": None, "p95": None, "p99": None})
        self.assertEqual(percentiles([3.0, 1.0, 2.0], ps=(50,)), {"p50": 2.0})

    def test_latency_only_live_and_seen(self):
        pub = {("D", 1, 1): (100.0, True), ("D", 1, 2): (101.0, True), ("D", 1, 3): (102.0, False), ("D", 1, 4): (103.0, True)}
        arr = {("D", 1, 1): 100.25, ("D", 1, 2): 101.5, ("D", 1, 3): 160.0}          # el 3 se reenvió tras un corte; el 4 nunca llegó al oyente
        self.assertEqual(sorted(latencies_ms(pub, arr)), [250.0, 500.0])

    def test_latency_never_negative(self):
        self.assertEqual(latencies_ms({("D", 1, 1): (100.0, True)}, {("D", 1, 1): 99.9}), [0.0])

    def test_missing(self):
        exp = {("D", 1, s) for s in range(5)}
        self.assertEqual(missing_keys(exp, {("D", 1, 0), ("D", 1, 1), ("D", 1, 3)}), [("D", 1, 2), ("D", 1, 4)])
        self.assertEqual(missing_keys(exp, exp | {("D", 1, 99)}), [])           # sobrantes no cuentan como pérdida

    def test_parse_seq_rows(self):
        out = "BIENSA-9001|17|0,1,2\nBIENSA-9002|17|0,2\nruido\n"
        self.assertEqual(parse_seq_rows(out), {("BIENSA-9001", 17, 0), ("BIENSA-9001", 17, 1), ("BIENSA-9001", 17, 2), ("BIENSA-9002", 17, 0), ("BIENSA-9002", 17, 2)})

    def test_verdict(self):
        ok = verdict(expected=100, missing=0, rejects=0, live_sent=90, live_seen=90, p95_ms=800.0, max_p95_ms=3000)
        self.assertTrue(ok["passed"])
        for kw in ({"missing": 1}, {"rejects": 1}, {"p95_ms": 4000.0}, {"p95_ms": None}, {"live_seen": 50}):
            base = dict(expected=100, missing=0, rejects=0, live_sent=90, live_seen=90, p95_ms=800.0, max_p95_ms=3000); base.update(kw)
            self.assertFalse(verdict(**base)["passed"], kw)

    def test_unseen_split_and_histogram(self):
        pub = {("D", 1, i): (100.0 + i, True) for i in range(40)}; pub[("D", 1, 99)] = (150.0, False)       # el 99 no fue en vivo
        arr = {k: t + 0.05 for k, (t, _) in pub.items() if not (10 <= k[2] <= 12 or k[2] == 30)}             # no vistos: 10,11,12 (cerca del caos) y 30 (lejos)
        un = unseen_live(pub, arr)
        self.assertEqual([k[2] for k, _ in un], [10, 11, 12, 30])
        exp, unexp = split_by_windows(un, [(111.0, 114.0)], pad_before=2, pad_after=10)                       # ventana efectiva 109..124
        self.assertEqual([k[2] for k, _ in exp], [10, 11, 12]); self.assertEqual([k[2] for k, _ in unexp], [30])
        self.assertEqual(histogram(un, 100.0, 5), {10: 3, 30: 1})
        self.assertEqual(split_by_windows(un, [])[1], un)                                                    # sin caos todo es inexplicado

    def test_verdict_unexplained_unseen_fails_even_with_good_coverage(self):
        r = verdict(expected=100, missing=0, rejects=0, live_sent=100, live_seen=99, p95_ms=50.0, max_p95_ms=3000, min_coverage=0.95, unexplained_unseen=1)
        self.assertFalse(r["passed"]); self.assertFalse(r["checks"]["sin_no_vistos_fuera_del_caos"])
        self.assertTrue(verdict(expected=100, missing=0, rejects=0, live_sent=100, live_seen=96, p95_ms=50.0, max_p95_ms=3000, min_coverage=0.95)["passed"])

if __name__ == "__main__":
    unittest.main()
