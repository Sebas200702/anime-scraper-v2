from pathlib import Path

import pytest

from lyric_worker import pipeline
from lyric_worker.audio import PermanentError
from lyric_worker.config import Config
from lyric_worker.models import Job, LyricsRecord, TranscriptWord

LINES = [
    "さよならだけだった",
    "その一言で全てが分かった",
    "夜に駆ける",
    "沈むように溶けてゆくように",
]
LRC = "\n".join(f"[00:{i * 5:02d}.00]{t}" for i, t in enumerate(LINES))


class Store:
    def __init__(self, lyrics, url="http://x/a.mp3"):
        self._l, self._u = lyrics, url

    def lyrics(self, music_id):
        return self._l

    def audio_url(self, version_id, music_id):
        return self._u


class Asr:
    def __init__(self, words):
        self.words, self.closed = words, False

    def transcribe(self, wav, language):
        return self.words

    def close(self):
        self.closed = True


class Mt:
    def __init__(self):
        self.closed = False

    def translate(self, lines, src, dst):
        return [f"{dst}:{x}" for x in lines]

    def close(self):
        self.closed = True


@pytest.fixture(autouse=True)
def no_audio(monkeypatch):
    monkeypatch.setattr(pipeline, "fetch_wav", lambda *a, **k: (Path("x.wav"), 90000))


CFG = Config(database_url="x")


def words_for(lines):
    return [TranscriptWord(t, 3.0 + i * 4, 6.5 + i * 4) for i, t in enumerate(lines)]


def test_aligned_cut_has_romaji_translations_and_frees_models():
    asr, mt = Asr(words_for(LINES)), Mt()
    out = pipeline.process(
        Job(1, 2, "version:7", 1),
        CFG,
        Store(LyricsRecord(LRC, None, None)),
        asr,
        lambda: mt,
    )
    assert out.status == "aligned" and out.duration_ms == 90000
    assert out.lines[0].timeMs == 3000 and out.lines[0].romaji == "sayonaradakedatta"
    assert (
        out.lines[0].es == "es:さよならだけだった"
        and out.lines[0].en == "en:さよならだけだった"
    )
    assert asr.closed and mt.closed


def test_low_confidence_falls_back_to_plain_whole_lyrics():
    asr = Asr(words_for(["まったく違う歌詞です"]))
    out = pipeline.process(
        Job(1, 2, "version:7", 1),
        CFG,
        Store(LyricsRecord(None, "\n".join(LINES), None)),
        asr,
        Mt,
    )
    assert out.status == "plain"
    assert [x.text for x in out.lines] == LINES and {x.timeMs for x in out.lines} == {0}


def test_english_translation_is_reused():
    tl = "\n".join(f"[00:{i * 5:02d}.00]english {i}" for i in range(len(LINES)))
    out = pipeline.process(
        Job(1, 2, "version:7", 1),
        CFG,
        Store(LyricsRecord(LRC, None, tl)),
        Asr(words_for(LINES)),
        Mt,
    )
    assert out.lines[0].en == "english 0" and out.lines[0].es.startswith("es:")


def test_episode_cut_is_permanent_failure():
    with pytest.raises(PermanentError, match="episode cuts not supported yet"):
        pipeline.process(Job(1, 2, "episode:1:2:3", 1), CFG, Store(None), Asr([]), Mt)


def test_missing_audio_is_permanent():
    with pytest.raises(PermanentError):
        pipeline.process(
            Job(1, 2, "version:7", 1),
            CFG,
            Store(LyricsRecord(LRC, None, None), url=None),
            Asr([]),
            Mt,
        )
