import unittest
from datetime import datetime, timedelta, timezone
from app.refresh_policy import refresh_reuse_decision as d

NOW = datetime(2026, 11, 25, 12, 0, tzinfo=timezone.utc)


class Policy(unittest.TestCase):
    def test_active_rotates(self): self.assertEqual(d(None, None, NOW, 10), "rotate")
    def test_grace_inside_window(self): self.assertEqual(d(NOW - timedelta(seconds=3), NOW - timedelta(seconds=3), NOW, 10), "grace")
    def test_grace_boundary(self): self.assertEqual(d(NOW - timedelta(seconds=10), NOW - timedelta(seconds=10), NOW, 10), "grace")
    def test_outside_window_is_theft(self): self.assertEqual(d(NOW - timedelta(seconds=11), NOW - timedelta(seconds=11), NOW, 10), "theft")
    def test_logout_revoked_is_theft(self): self.assertEqual(d(NOW - timedelta(seconds=1), None, NOW, 10), "theft")   # revocado por logout: nunca gracia
    def test_clock_skew_future_rotated_is_theft(self): self.assertEqual(d(NOW, NOW + timedelta(seconds=5), NOW, 10), "theft")

if __name__ == "__main__":
    unittest.main()
