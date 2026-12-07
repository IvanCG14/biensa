import base64, os, unittest
from app.crypto import PiiCipher, validate_cedula


def make_cedula(prefix9: str) -> str:
    t = 0
    for i, ch in enumerate(prefix9):
        d = int(ch) * (2 if i % 2 == 0 else 1); t += d - 9 if d > 9 else d
    return prefix9 + str((10 - t % 10) % 10)


class Pii(unittest.TestCase):
    def setUp(self): self.c = PiiCipher(os.urandom(32), os.urandom(32))
    def test_roundtrip(self):
        b = self.c.encrypt("María Quishpe", "p1", "full_name"); self.assertEqual(self.c.decrypt(b, "p1", "full_name"), "María Quishpe")
        self.assertNotIn(b"Quishpe", b)
    def test_nonce_unique(self):
        self.assertNotEqual(self.c.encrypt("x", "p", "f"), self.c.encrypt("x", "p", "f"))
    def test_aad_binding(self):
        b = self.c.encrypt("secreto", "p1", "phone")
        for pid, f in (("p2", "phone"), ("p1", "full_name")):
            with self.assertRaises(Exception): self.c.decrypt(b, pid, f)
    def test_tamper(self):
        b = bytearray(self.c.encrypt("x", "p", "f")); b[-1] ^= 1
        with self.assertRaises(Exception): self.c.decrypt(bytes(b), "p", "f")
    def test_blind_index_stable_and_normalized(self):
        self.assertEqual(self.c.blind_index("0912-345 678"), self.c.blind_index("0912345678"))
        self.assertNotEqual(self.c.blind_index("0912345678"), PiiCipher(os.urandom(32), os.urandom(32)).blind_index("0912345678"))
    def test_bad_key_len(self):
        with self.assertRaises(ValueError): PiiCipher(b"short", b"short")


class Cedula(unittest.TestCase):
    def test_valid(self):
        for p in ("090123456", "170000001", "010203040", "300000001"): self.assertTrue(validate_cedula(make_cedula(p)), p)
    def test_invalid(self):
        good = make_cedula("090123456"); bad = good[:-1] + str((int(good[-1]) + 1) % 10)
        for c in (bad, "0912345", "abcdefghij", make_cedula("990123456"), "0962345678"): self.assertFalse(validate_cedula(c), c)


if __name__ == "__main__":
    unittest.main()
