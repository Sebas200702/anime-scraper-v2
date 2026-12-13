import unittest

from lyric_worker.transcribe_whispercpp import (
    build_prompt,
    parse_words,
    whisper_language,
)


def seg(text, a, b):
    return {"text": text, "offsets": {"from": a, "to": b}}


class WhisperCppParseTest(unittest.TestCase):
    def test_skips_markers_and_merges_unspaced_latin_pieces(self):
        payload = {"transcription": [
            seg("", 0, 500), seg("[_BEG_]", 0, 0), seg(" Nob", 500, 700),
            seg("ody", 700, 900), seg(" got", 900, 1200), seg(" (music)", 1200, 1300),
        ]}  # fmt: skip
        words = parse_words(payload)
        self.assertEqual([w.text for w in words], ["Nobody", "got"])
        self.assertEqual((words[0].start, words[0].end), (0.5, 0.9))

    def test_cjk_pieces_stay_separate(self):
        payload = {"transcription": [seg("夜", 0, 300), seg("に", 300, 500)]}
        self.assertEqual([w.text for w in parse_words(payload)], ["夜", "に"])

    def test_character_split_across_tokens_is_rejoined(self):
        raw = "夜".encode()  # 3 bytes, split over two tokens like whisper.cpp does
        half = [raw[:1].decode("utf-8", "surrogateescape"),
                raw[1:].decode("utf-8", "surrogateescape")]  # fmt: skip
        payload = {"transcription": [seg(half[0], 100, 200), seg(half[1], 200, 400)]}
        words = parse_words(payload)
        self.assertEqual([(w.text, w.start, w.end) for w in words], [("夜", 0.1, 0.4)])

    def test_language_by_script(self):
        self.assertEqual(whisper_language(["夜に駆ける 沈むように"]), "ja")
        self.assertEqual(whisper_language(["안녕하세요 사랑해요"]), "ko")
        self.assertEqual(whisper_language(["我爱你中国的天空"]), "zh")
        self.assertEqual(whisper_language(["Nobody got you the way I do"]), "en")
        self.assertEqual(whisper_language(["¿Qué más? Canción de él, así"]), "auto")
        self.assertEqual(whisper_language([""]), "auto")

    def test_prompt_seeds_title_and_first_words(self):
        prompt = build_prompt("Nobody", ["one two three", "four"], max_words=3)
        self.assertEqual(prompt, "Nobody. one two three")
        self.assertEqual(build_prompt("", ["a b"]), "a b")


if __name__ == "__main__":
    unittest.main()
