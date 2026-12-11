from lyric_worker.lrc import LrcLine
from lyric_worker.romaji import to_romaji
from lyric_worker.translate import (
    build_nllb_source,
    pair_translation_lines,
    pick_reusable_translation,
)


def test_romaji_kana_and_kanji():
    assert to_romaji("さよなら") == "sayonara"
    assert to_romaji("夜に駆ける") == "yoru ni kakeru"


def test_romaji_keeps_latin_and_empty():
    assert to_romaji("Hello") == "Hello"
    assert to_romaji("") == ""


def test_nllb_source_tokens_wrap_language_and_eos():
    assert build_nllb_source(["▁a", "▁b"], "jpn_Jpan") == [
        "jpn_Jpan",
        "▁a",
        "▁b",
        "</s>",
    ]


def test_translation_lines_matched_by_nearest_time():
    tl = [LrcLine(1000, "一"), LrcLine(5000, "二")]
    paired = pair_translation_lines([900, 5200, 20000], tl, tolerance_ms=1500)
    assert paired == ["一", "二", None]


def test_reusable_translation_only_for_matching_language():
    assert pick_reusable_translation("english text here", "en") == "english text here"
    assert pick_reusable_translation("这是中文", "en") is None
    assert (
        pick_reusable_translation("hola mundo", "es") is None
    )  # ambiguous: re-translate
