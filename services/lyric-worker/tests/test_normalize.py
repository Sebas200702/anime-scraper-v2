from lyric_worker.normalize import normalize


def test_katakana_folded_to_hiragana():
    assert normalize("カナ") == normalize("かな") == "かな"


def test_fullwidth_and_case_and_punctuation():
    assert normalize("ＡＢＣ！ 「Hello」、World。") == "abchelloworld"


def test_empty_for_symbols_only():
    assert normalize("♪ ～ …") == ""
