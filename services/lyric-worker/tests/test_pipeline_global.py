import unittest
from pathlib import Path
from unittest import mock

from lyric_worker import pipeline
from lyric_worker.config import Config
from lyric_worker.models import Job, LyricsRecord, TranscriptWord
from lyric_worker.translate_cut import CachedTranslator, script_lang

LINES = [
    "walking down the empty street tonight",
    "carrying all the memories of home",
    "shine on shine on shine forever bright",
    "burning like a thousand golden suns",
    "morning breaks the silence of the sea",
    "waves are calling out my name again",
]
LRC = "\n".join(f"[00:{i * 5:02d}.00]{t}" for i, t in enumerate(LINES))
ZH = "\n".join(f"[00:{i * 5:02d}.00]中文第{i}行" for i in range(len(LINES)))


class Asr:
    def __init__(self, words):
        self.words, self.closed = words, False

    def transcribe(self, wav, language):
        return self.words

    def close(self):
        self.closed = True


class Mt:
    def __init__(self):
        self.calls, self.closed = [], False

    def translate(self, lines, src, dst):
        self.calls.append((dst, list(lines)))
        return [f"{dst}:{x}" for x in lines]

    def close(self):
        self.closed = True


def sing(order):
    words, now = [], 1.0
    for index in order:
        for text in LINES[index].split():
            words.append(TranscriptWord(f" {text}", now, now + 0.4))
            now += 0.4
        now += 1.2
    return words


def run(asr_words, lyrics, mt):
    with mock.patch.object(pipeline, "fetch_wav", return_value=(Path("x.wav"), 30000)):
        return pipeline.process(
            Job(1, 2, "version:7", 1), Config(database_url="x"),
            type("S", (), {"lyrics": lambda s, m: lyrics,
                           "audio_url": lambda s, v, m: "u"})(),
            Asr(asr_words), lambda: mt,
        )  # fmt: skip


class GlobalPipelineTest(unittest.TestCase):
    def test_reordered_cut_translates_only_cut_lines_by_source_index(self):
        mt = Mt()
        out = run(sing([2, 3, 0, 1, 2, 3]), LyricsRecord(LRC, None, ZH, "Song"), mt)
        self.assertEqual(out.status, "aligned")
        self.assertEqual([x.sourceIndex for x in out.lines], [2, 3, 0, 1, 2, 3])
        self.assertEqual(out.lines[0].translation, "中文第2行")
        self.assertEqual(out.lines[0].translation, out.lines[4].translation)
        self.assertEqual(out.lines[0].es, f"es:{LINES[2]}")
        self.assertEqual(out.lines[0].es, out.lines[4].es)
        self.assertGreater(out.lines[0].endMs, out.lines[0].timeMs)
        self.assertEqual(len(out.lines[0].words), 7)
        (target, sent), = mt.calls
        self.assertEqual((target, sorted(sent)), ("es", sorted(LINES[:4])))
        self.assertTrue(mt.closed)

    def test_garbage_asr_stays_plain_with_all_lines(self):
        junk = [TranscriptWord(f" zq{i}x", i * 0.5, i * 0.5 + 0.4) for i in range(30)]
        out = run(junk, LyricsRecord(LRC, None, None, "Song"), Mt())
        self.assertEqual(out.status, "plain")
        self.assertEqual([x.text for x in out.lines], LINES)
        self.assertEqual({x.timeMs for x in out.lines}, {0})

    def test_to_json_keeps_optional_fields_additive(self):
        out = run(sing([0, 1, 2]), LyricsRecord(LRC, None, None), Mt())
        data = out.lines[0].to_json()
        self.assertTrue({"timeMs", "text", "endMs", "sourceIndex", "words"} <= set(data))
        self.assertNotIn("romaji", data)


class TranslateHelpersTest(unittest.TestCase):
    def test_script_lang(self):
        self.assertEqual(script_lang("没有人 没有人"), "zh")
        self.assertEqual(script_lang("Nobody got you"), "en")
        self.assertIsNone(script_lang("さよなら"))

    def test_cache_translates_each_line_once(self):
        mt = Mt()
        cached = CachedTranslator(mt)
        cached.translate(["a", "b"], "en", "es")
        self.assertEqual(cached.translate(["b", "a", "c"], "en", "es"),
                         ["es:b", "es:a", "es:c"])  # fmt: skip
        self.assertEqual(mt.calls[1], ("es", ["c"]))


if __name__ == "__main__":
    unittest.main()
