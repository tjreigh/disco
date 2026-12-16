CREATE TABLE classic_recordings (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  recording_id TEXT NOT NULL,
  header_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('in-progress', 'completed', 'abandoned')),
  turn_count INTEGER NOT NULL DEFAULT 0 CHECK (turn_count >= 0 AND turn_count <= 100000),
  PRIMARY KEY (account_id, recording_id)
);
CREATE TABLE classic_recording_turns (
  account_id TEXT NOT NULL,
  recording_id TEXT NOT NULL,
  sequence INTEGER NOT NULL CHECK (sequence > 0 AND sequence <= 100000),
  turn_json TEXT NOT NULL,
  PRIMARY KEY (account_id, recording_id, sequence),
  FOREIGN KEY (account_id, recording_id) REFERENCES classic_recordings(account_id, recording_id) ON DELETE CASCADE
);
