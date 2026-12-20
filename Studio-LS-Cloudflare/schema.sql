CREATE TABLE IF NOT EXISTS studio_store (
  namespace TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  version TEXT NOT NULL,
  PRIMARY KEY (namespace, key)
);
