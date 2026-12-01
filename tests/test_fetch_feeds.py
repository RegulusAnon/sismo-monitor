"""Testes do parser Python (sem rede).  Rode:  python -m unittest discover tests"""

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import fetch_feeds as ff  # noqa: E402


class TsunamiParserTest(unittest.TestCase):
    def setUp(self):
        self.xml = (ROOT / "tests/fixtures/tsunami_sample.xml").read_bytes()

    def test_parse_entry(self):
        [b] = ff.parse_tsunami_atom(self.xml, "PTWC")
        self.assertEqual(b["level"], "threat")
        self.assertEqual(b["mag"], 7.8)
        self.assertEqual(b["magType"], "Mwp")
        self.assertAlmostEqual(b["lat"], -20.5)
        self.assertAlmostEqual(b["lon"], -71.25)
        self.assertEqual(b["issueTime"], "2025-01-01T12:10:00Z")
        self.assertEqual(b["region"], "NEAR COAST OF NORTHERN CHILE")
        self.assertTrue(b["bulletinUrl"].endswith("WEPA40.txt"))
        self.assertTrue(b["capUrl"].endswith("PHEBCAP.xml"))

    def test_definition_text_does_not_cancel(self):
        # "canceled" aparece no texto de definição, mas o alerta NÃO está cancelado.
        [b] = ff.parse_tsunami_atom(self.xml, "PTWC")
        self.assertNotEqual(b["level"], "cancelled")

    def test_classify(self):
        self.assertEqual(ff.classify("Warning", ""), "warning")
        self.assertEqual(ff.classify("Advisory", ""), "advisory")
        self.assertEqual(ff.classify("Watch", ""), "watch")
        self.assertEqual(ff.classify("Information", ""), "info")
        self.assertEqual(ff.classify("Warning", "TSUNAMI WARNING CANCELLATION"), "cancelled")


class FdsnTextTest(unittest.TestCase):
    def test_parse(self):
        text = (
            "#EventID|Time|Latitude|Longitude|Depth/km|Author|Catalog|Contributor|ContributorID|MagType|Magnitude|MagAuthor|EventLocationName|EventType\n"
            "usp2025abcd|2025-01-01T10:00:00.12|-23.5|-46.6|5.0|USP||||mR|2.4|USP|Sao Paulo, Brazil|earthquake\n"
            "usp2025efgh|2025-01-01T11:00:00|-20.0|-44.0|0.0|USP||||mR|2.0|USP|Minas Gerais, Brazil|quarry blast\n"
        )
        events = ff.parse_fdsn_text(text)
        self.assertEqual(len(events), 1)  # explosão de pedreira descartada
        self.assertEqual(events[0]["id"], "usp2025abcd")
        self.assertEqual(events[0]["time"], "2025-01-01T10:00:00.12Z")
        self.assertEqual(events[0]["mag"], 2.4)


if __name__ == "__main__":
    unittest.main()
