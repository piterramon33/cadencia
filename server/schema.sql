CREATE TABLE workspaces (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Argentina/Buenos_Aires',
  brief TEXT NOT NULL DEFAULT '',
  demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
) STRICT;

CREATE TABLE oauth_states (
  state_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  network TEXT NOT NULL,
  verifier TEXT NOT NULL,
  expires_at TEXT NOT NULL
) STRICT;

CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  network TEXT NOT NULL CHECK (network IN ('instagram', 'facebook', 'x')),
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,
  handle TEXT NOT NULL DEFAULT '',
  token_enc TEXT NOT NULL DEFAULT '',
  refresh_enc TEXT NOT NULL DEFAULT '',
  token_expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'reconnect', 'disconnected')),
  -- Una cuenta se usa de a un envío por vez: el token de X cambia en cada renovación.
  lock_id TEXT,
  lock_until TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (workspace_id, network, external_id)
) STRICT;

CREATE TABLE pillars (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE slots (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6), -- 0 = lunes
  time TEXT NOT NULL,
  pillar_id INTEGER REFERENCES pillars(id) ON DELETE SET NULL,
  UNIQUE (workspace_id, weekday, time)
) STRICT;

CREATE TABLE media (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE posts (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  pillar_id INTEGER REFERENCES pillars(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('idea', 'draft', 'scheduled')),
  scheduled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (status <> 'scheduled' OR scheduled_at IS NOT NULL)
) STRICT;
CREATE INDEX posts_due ON posts (status, scheduled_at);
CREATE INDEX posts_workspace ON posts (workspace_id);

CREATE TABLE post_media (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  media_id INTEGER NOT NULL REFERENCES media(id),
  position INTEGER NOT NULL,
  PRIMARY KEY (post_id, media_id)
) STRICT;

-- Un envío: un posteo en una cuenta.
CREATE TABLE targets (
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  format TEXT NOT NULL DEFAULT 'feed' CHECK (format IN ('feed', 'reel', 'story')),
  body TEXT, -- NULL usa el texto del posteo
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'publishing', 'published', 'failed', 'review')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_try_at TEXT,
  lease_id TEXT,
  lease_until TEXT,
  step TEXT NOT NULL DEFAULT '{}', -- avance guardado: contenedores, ids subidos
  external_id TEXT,
  permalink TEXT,
  error TEXT,
  published_at TEXT,
  UNIQUE (post_id, account_id, format)
) STRICT;
CREATE INDEX targets_status ON targets (status);
