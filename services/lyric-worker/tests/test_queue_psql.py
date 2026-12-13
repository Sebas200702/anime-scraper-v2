import unittest

from lyric_worker.psql_db import _bind
from lyric_worker.sql import FINISH_SQL, build_claim_cut_sql, build_claim_sql


class QueueSqlTest(unittest.TestCase):
    def test_claim_serves_fresh_most_recently_requested_first(self):
        sql = build_claim_sql()
        self.assertIn("ORDER BY (attempts > 0), updated_at DESC", sql)
        self.assertIn("FOR UPDATE SKIP LOCKED", sql)

    def test_claim_cut_targets_one_key_and_allows_redo(self):
        sql = build_claim_cut_sql()
        self.assertIn("cut_key = %(cut_key)s", sql)
        self.assertIn("'aligned'", sql)
        self.assertIn("attempts = attempts + 1", sql)

    def test_psql_binding_quotes_text_and_leaves_numbers_raw(self):
        bound = _bind(FINISH_SQL)
        self.assertIn(":'status'", bound)
        self.assertIn("NULLIF(:'lines','null')::jsonb", bound)
        self.assertIn("NULLIF(:'error','')", bound)
        self.assertIn("confidence = :confidence", bound)
        self.assertNotIn("%(", bound)


if __name__ == "__main__":
    unittest.main()
