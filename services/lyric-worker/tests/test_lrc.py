from lyric_worker.lrc import parse_lrc, parse_plain


def test_parse_lrc_basic_and_sorted():
    text = "[ar:Artist]\n[00:12.50]second\n[00:01.00]first\n[01:02.345]third"
    lines = parse_lrc(text)
    assert [(x.time_ms, x.text) for x in lines] == [
        (1000, "first"),
        (12500, "second"),
        (62345, "third"),
    ]


def test_parse_lrc_multiple_stamps_and_blank_text_dropped():
    lines = parse_lrc("[00:05.00][00:30.00]chorus\n[00:10.00]\n[00:11.00]   ")
    assert [(x.time_ms, x.text) for x in lines] == [(5000, "chorus"), (30000, "chorus")]


def test_parse_lrc_ignores_metadata_and_garbage():
    assert parse_lrc("[ti:Title]\nnot a lyric line\n") == []


def test_parse_plain_strips_and_drops_blank():
    assert parse_plain("a\r\n\n  b  \n\nc") == ["a", "b", "c"]
