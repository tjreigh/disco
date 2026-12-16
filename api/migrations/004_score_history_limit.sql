-- Keep the latest 1,000 submissions per account; aggregate statistics remain
-- intact. The index also makes the ongoing per-account pruning efficient.
CREATE INDEX idx_score_submissions_account ON score_submissions(account_id);

DELETE FROM score_submissions WHERE rowid IN (
  SELECT submission_rowid FROM (
    SELECT rowid AS submission_rowid,
      row_number() OVER (PARTITION BY account_id ORDER BY rowid DESC) AS position
    FROM score_submissions
  ) WHERE position > 1000
);
