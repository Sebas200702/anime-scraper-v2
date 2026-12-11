from lyric_worker.align import align_lines, build_stream, confidence_of
from lyric_worker.models import TranscriptWord


def words(spec):
    """spec: list of (text, start_s, end_s)."""
    return [TranscriptWord(t, s, e) for t, s, e in spec]


LYRICS = [
    "夜に駆ける",
    "沈むように溶けてゆくように",
    "二人だけの空が広がる夜に",
    "さよならだけだった",
    "その一言で全てが分かった",
    "日が沈み出した空と君の姿",
]


def transcript_for(lines, t0=2.0, step=4.0):
    return words(
        [(line, t0 + i * step, t0 + i * step + 3.5) for i, line in enumerate(lines)]
    )


def test_build_stream_times_are_interpolated_per_char():
    stream = build_stream(words([("あいうえ", 1.0, 2.0)]))
    assert stream.text == "あいうえ"
    assert stream.times_ms[0] == 1000
    assert stream.times_ms[2] == 1500
    assert len(stream.times_ms) == 4


def test_cut_starting_mid_song_is_placed_in_the_best_window():
    # The cut contains lyric lines 2..5 only (not the song start).
    stream = build_stream(transcript_for(LYRICS[2:6]))
    result = align_lines(LYRICS, stream)
    assert [x.text for x in result.lines] == LYRICS[2:6]
    assert result.lines[0].time_ms == 2000
    assert result.lines[1].time_ms == 6000
    assert result.matched == 4
    assert result.confidence > 0.9


def test_fuzzy_match_tolerates_asr_noise():
    noisy = [LYRICS[0], "沈むように溶けて行くように", LYRICS[2]]
    stream = build_stream(transcript_for(noisy))
    result = align_lines(LYRICS, stream)
    assert result.matched == 3
    assert [x.time_ms for x in result.lines[:3]] == [2000, 6000, 10000]


def test_unmatched_middle_line_is_interpolated_between_neighbours():
    kept = [LYRICS[0], LYRICS[2]]
    stream = build_stream(transcript_for(kept))
    result = align_lines(LYRICS, stream)
    assert [x.text for x in result.lines] == LYRICS[0:3]
    assert result.matched == 2
    assert result.lines[0].time_ms < result.lines[1].time_ms < result.lines[2].time_ms
    assert result.confidence < 1.0


def test_unrelated_transcript_gives_zero_confidence():
    stream = build_stream(words([("まったく違う歌詞がここにあります", 0.0, 5.0)]))
    result = align_lines(LYRICS, stream)
    assert result.matched == 0
    assert result.lines == []
    assert result.confidence == 0.0


def test_empty_inputs():
    assert align_lines([], build_stream([])).confidence == 0.0
    assert align_lines(LYRICS, build_stream([])).lines == []


def test_times_are_monotonic():
    stream = build_stream(transcript_for(LYRICS))
    result = align_lines(LYRICS, stream)
    times = [x.time_ms for x in result.lines]
    assert times == sorted(times)


def test_confidence_is_ratio_times_mean_score():
    assert confidence_of(matched=3, window=4, mean_score=0.8) == 0.6
    assert confidence_of(matched=0, window=4, mean_score=0.0) == 0.0
    assert confidence_of(matched=1, window=0, mean_score=1.0) == 0.0
