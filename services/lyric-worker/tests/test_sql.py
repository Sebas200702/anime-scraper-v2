from lyric_worker.sql import SELECT_AUDIO_SQL, build_claim_sql, build_sweep_sql


def test_claim_sql_uses_skip_locked_and_increments_attempts():
    sql = build_claim_sql()
    assert "FOR UPDATE SKIP LOCKED" in sql
    assert "attempts = attempts + 1" in sql
    assert "updated_at = now()" in sql
    assert "status = 'pending'" in sql
    assert "LIMIT 1" in sql
    assert "RETURNING" in sql
    assert "%(max_attempts)s" in sql and "%(retry_delay_s)s" in sql


def test_claim_sql_is_a_single_statement_without_interpolated_values():
    sql = build_claim_sql()
    assert ";" not in sql.rstrip(";")
    assert "music_lyric_cut" in sql


def test_sweep_marks_exhausted_rows_failed():
    sql = build_sweep_sql()
    assert "status = 'failed'" in sql
    assert "attempts >= %(max_attempts)s" in sql
    assert "status = 'pending'" in sql


def test_audio_query_prefers_audio_over_video():
    assert "music_version" in SELECT_AUDIO_SQL
    assert "audio_url" in SELECT_AUDIO_SQL and "video_url" in SELECT_AUDIO_SQL
    assert SELECT_AUDIO_SQL.index("audio_url") < SELECT_AUDIO_SQL.index("video_url")
