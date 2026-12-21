"""Core unit tests for pure-Python security, scoring, subtitle, and PayU helpers."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.security.hosts import hostname_of, is_host_allowed, safe_next_path
from app.security.session import sign_session, verify_session
from app.services.ai import strip_thinking_tags
from app.services.billing import payu_request_hash, verify_payu_response_hash
from app.services.highlights import _extract_json_array, heuristic_candidates, score_candidate
from app.services.subtitles import generate_ass, hex_to_ass
from app.services.whisper import is_urdu_transcript, parse_groq_verbose_json

SECRET = "super-secret-session-key-12345"


class SessionTests(unittest.TestCase):
    def test_sign_and_verify_roundtrip(self) -> None:
        token = sign_session(SECRET, "userabc123", now_ms=1_700_000_000_000)
        parsed = verify_session(token, SECRET, now_ms=1_700_000_001_000)
        self.assertEqual(parsed, {"userId": "userabc123"})

    def test_rejects_expired_and_tampered(self) -> None:
        token = sign_session(SECRET, "userabc123", now_ms=1_000_000, ttl_seconds=10)
        self.assertIsNone(verify_session(token, SECRET, now_ms=20_000_000))
        self.assertIsNone(verify_session(token[:-1] + ("A" if token[-1] != "A" else "B"), SECRET, now_ms=1_005_000))


class HostTests(unittest.TestCase):
    def test_allowlist_and_next_path(self) -> None:
        self.assertEqual(hostname_of("127.0.0.1:43123"), "127.0.0.1")
        self.assertTrue(is_host_allowed("localhost", []))
        self.assertTrue(is_host_allowed("preview.example.com", ["*.example.com"]))
        self.assertFalse(is_host_allowed("evil.com", ["*.example.com"]))
        self.assertEqual(safe_next_path("//evil.com"), "/")
        self.assertEqual(safe_next_path("/library"), "/library")


class HighlightsAndSubtitlesTests(unittest.TestCase):
    def test_score_and_heuristic(self) -> None:
        segments = [
            {"start": 0.0, "end": 5.0, "text": "Wait why does nobody talk about this?"},
            {"start": 5.0, "end": 18.0, "text": "Here is the exact result and clutch finish!"},
        ]
        scores = score_candidate(0.0, 18.0, segments, 15.0, 45.0, snapped=True, energy_db=-12.0, scene_times=[4.0, 9.0, 14.0])
        self.assertGreater(scores["total"], 50.0)
        picks = heuristic_candidates(segments, 18.0, 3, 10.0, 40.0)
        self.assertGreaterEqual(len(picks), 1)
        self.assertEqual(picks[0]["engine"], "heuristic")

    def test_ass_generation(self) -> None:
        self.assertEqual(hex_to_ass("#FFD400"), "&H0000D4FF")
        ass = generate_ass(
            [{"start": 0.0, "end": 2.0, "text": "hello world", "words": [{"start": 0.0, "end": 1.0, "text": "hello"}, {"start": 1.0, "end": 2.0, "text": "world"}]}],
            0.0,
            2.0,
            hook={"enabled": True, "seconds": 2.0},
            hook_title="Test Hook",
        )
        self.assertIn("Dialogue: 1,", ass)
        self.assertIn("HELLO", ass)


class PayuHashTests(unittest.TestCase):
    def test_request_and_response_hash(self) -> None:
        salt = "test_salt"
        params = {
            "key": "test_key",
            "txnid": "tx1",
            "amount": "1799.00",
            "productinfo": "Pro",
            "firstname": "Creator",
            "email": "c@example.com",
            "udf1": "u1",
            "status": "success",
        }
        req_h = payu_request_hash(params, salt)
        self.assertEqual(len(req_h), 128)
        import hashlib

        resp_h = hashlib.sha512(f"{salt}|success||||||||||u1|c@example.com|Creator|Pro|1799.00|tx1|test_key".encode()).hexdigest()
        self.assertTrue(verify_payu_response_hash(params, salt, resp_h))
        self.assertFalse(verify_payu_response_hash(params, salt, "0" * 128))


class GroqSupportTests(unittest.TestCase):
    def test_strip_thinking_and_extract_json(self) -> None:
        raw = '<think>Analyzing Hindi hook...</think>{"clips": [{"start": 0, "end": 25, "title": "Best Moment"}]}'
        self.assertEqual(strip_thinking_tags(raw), '{"clips": [{"start": 0, "end": 25, "title": "Best Moment"}]}')
        clips = _extract_json_array(raw)
        self.assertEqual(len(clips), 1)
        self.assertEqual(clips[0]["title"], "Best Moment")

    def test_groq_verbose_json_and_urdu_guard(self) -> None:
        sample = {
            "language": "hindi",
            "segments": [{"start": 0.0, "end": 3.0, "text": "Namaste dosto, aaj dekhte hain!"}],
            "words": [
                {"start": 0.0, "end": 0.8, "word": "Namaste"},
                {"start": 0.8, "end": 1.6, "word": "dosto,"},
            ],
        }
        segs = parse_groq_verbose_json(sample)
        self.assertEqual(len(segs), 1)
        self.assertEqual(len(segs[0]["words"]), 2)
        self.assertFalse(is_urdu_transcript(sample, segs))
        self.assertTrue(is_urdu_transcript({"language": "urdu"}, segs))
        self.assertTrue(is_urdu_transcript({"language": "auto"}, [{"text": "یہ اردو ہے"}]))


if __name__ == "__main__":
    unittest.main()

