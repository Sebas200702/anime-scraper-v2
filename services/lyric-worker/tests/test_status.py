from lyric_worker.status import decide_status, next_state_on_error


def test_aligned_when_confident_and_enough_lines():
    assert decide_status(0.8, matched=5, threshold=0.6, min_matched=3) == "aligned"


def test_plain_when_low_confidence():
    assert decide_status(0.4, matched=5, threshold=0.6, min_matched=3) == "plain"


def test_plain_when_too_few_matched_lines():
    assert decide_status(0.95, matched=2, threshold=0.6, min_matched=3) == "plain"


def test_error_retry_until_max_attempts():
    assert next_state_on_error(attempts=1, max_attempts=3) == "pending"
    assert next_state_on_error(attempts=3, max_attempts=3) == "failed"
    assert next_state_on_error(attempts=2, max_attempts=3, permanent=True) == "failed"
