import unittest

from lyric_worker.align_global import align_global
from lyric_worker.models import TranscriptWord

LYRICS = [
    "walking down the empty street tonight",
    "carrying all the memories of home",
    "shine on shine on shine forever bright",
    "burning like a thousand golden suns",
    "morning breaks the silence of the sea",
    "waves are calling out my name again",
]
LRC_MS = [1000 + 5000 * i for i in range(len(LYRICS))]


def sing(order, lines=LYRICS, start=0.5, word_s=0.4, gap_s=1.2):
    """ASR words for the `order` of lyric lines; returns (words, line starts)."""
    words, starts, now = [], [], start
    for index in order:
        starts.append(now)
        for text in lines[index].split():
            words.append(TranscriptWord(f" {text}", now, now + word_s))
            now += word_s
        now += gap_s
    return words, starts, now


class AlignGlobalTest(unittest.TestCase):
    def test_reordered_repeated_cut(self):
        order = [2, 3, 0, 1, 2, 3]  # chorus first, then verse, chorus again
        words, starts, end = sing(order)
        result = align_global(LYRICS, LRC_MS, words, round(end * 1000))
        self.assertEqual([x["sourceIndex"] for x in result.lines], order)
        self.assertEqual(result.cut_window, [0, 1, 2, 3])
        times = [x["timeMs"] for x in result.lines]
        self.assertEqual(times, sorted(times))
        for line, start in zip(result.lines, starts):
            self.assertAlmostEqual(line["timeMs"] / 1000, start, delta=0.5)
            self.assertGreater(line["endMs"], line["timeMs"])
        self.assertGreaterEqual(result.confidence, 0.9)
        self.assertEqual(len(result.lines[0]["words"]), 7)

    def test_monotonic_full_length_is_plain_alignment(self):
        order = list(range(len(LYRICS)))
        words, starts, end = sing(order, gap_s=2.0)
        lrc = [round(s * 1000) for s in starts]
        result = align_global(LYRICS, lrc, words, round(end * 1000))
        self.assertEqual([x["sourceIndex"] for x in result.lines], order)
        self.assertEqual(result.cut_window, order)
        for line, start in zip(result.lines, starts):
            self.assertAlmostEqual(line["timeMs"] / 1000, start, delta=0.5)

    def test_misheard_words_still_match(self):
        words, _, end = sing([0, 1])
        words[1] = TranscriptWord(" downn", words[1].start, words[1].end)
        words[3] = TranscriptWord(" emptee", words[3].start, words[3].end)
        result = align_global(LYRICS, LRC_MS, words, round(end * 1000))
        self.assertEqual([x["sourceIndex"] for x in result.lines], [0, 1])

    def test_garbage_asr_is_low_confidence(self):
        junk = "zxq plorf vint mubble krax jolt wibble snerf quo blat".split()
        words = [TranscriptWord(f" {w}", i * 0.5, i * 0.5 + 0.4)
                 for i, w in enumerate(junk * 3)]  # fmt: skip
        result = align_global(LYRICS, LRC_MS, words, 20_000)
        self.assertLess(result.confidence, 0.55)
        self.assertLess(result.matched, 3)

    def test_empty_inputs(self):
        self.assertEqual(align_global(LYRICS, [], [], 1000).lines, [])
        self.assertEqual(align_global([], [], [TranscriptWord("a", 0, 1)], 1000).lines, [])

    def test_uncertain_line_between_neighbours(self):
        words, starts, _ = sing([0, 2])  # line 1 sung? no: silent gap instead
        shifted = [
            TranscriptWord(w.text, w.start + (4.0 if i >= 6 else 0), w.end + (4.0 if i >= 6 else 0))
            for i, w in enumerate(words)
        ]  # fmt: skip
        strict = align_global(LYRICS, LRC_MS, shifted, 30_000)
        loose = align_global(LYRICS, LRC_MS, shifted, 30_000, include_uncertain=True)
        self.assertEqual([x["sourceIndex"] for x in strict.lines], [0, 2])
        got = [x["sourceIndex"] for x in loose.lines]
        self.assertEqual(got, [0, 1, 2])
        self.assertTrue(loose.lines[1]["uncertain"])


if __name__ == "__main__":
    unittest.main()
