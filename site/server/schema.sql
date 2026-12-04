CREATE SCHEMA IF NOT EXISTS bcards;

CREATE TABLE IF NOT EXISTS bcards.users (
  id uuid PRIMARY KEY,
  username text NOT NULL,
  username_lc text NOT NULL UNIQUE,
  pass_hash text NOT NULL,
  created_at timestamptz NOT NULL,
  on_board boolean NOT NULL DEFAULT true,
  display_name text
);

CREATE TABLE IF NOT EXISTS bcards.sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES bcards.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  last_seen timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS bcards.saves (
  user_id uuid PRIMARY KEY REFERENCES bcards.users(id) ON DELETE CASCADE,
  rev integer NOT NULL,
  data text NOT NULL,
  bytes integer NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS bcards.board (
  user_id uuid PRIMARY KEY REFERENCES bcards.users(id) ON DELETE CASCADE,
  cards integer NOT NULL,
  score integer NOT NULL,
  level bigint NOT NULL,
  meme integer NOT NULL,
  acg integer NOT NULL DEFAULT 0,
  ur integer NOT NULL,
  ssr integer NOT NULL,
  updated_at timestamptz NOT NULL
);

ALTER TABLE bcards.board ADD COLUMN IF NOT EXISTS acg integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS bcards.rate (
  bucket text PRIMARY KEY,
  count integer NOT NULL,
  reset_at timestamptz NOT NULL,
  user_id uuid REFERENCES bcards.users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS bcards_sessions_user_id ON bcards.sessions(user_id);
CREATE INDEX IF NOT EXISTS bcards_rate_user_id ON bcards.rate(user_id);
CREATE INDEX IF NOT EXISTS bcards_rate_reset_at ON bcards.rate(reset_at);
