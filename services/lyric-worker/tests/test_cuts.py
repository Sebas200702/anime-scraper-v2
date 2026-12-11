import pytest

from lyric_worker.cuts import EpisodeCut, VersionCut, parse_cut_key


def test_version_cut():
    assert parse_cut_key("version:123") == VersionCut(version_id=123)


def test_episode_cut():
    assert parse_cut_key("episode:5:3:90000") == EpisodeCut(5, 3, 90000)


@pytest.mark.parametrize("bad", ["", "version:", "version:x", "foo:1", "episode:1:2"])
def test_invalid(bad):
    with pytest.raises(ValueError):
        parse_cut_key(bad)
