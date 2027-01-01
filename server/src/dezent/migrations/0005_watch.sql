-- Videos watched in the browser: a recording goes to the library, and may be deleted once it has been read. Its item
-- keeps its row, details and thumbnail; only the file goes, so `path` may be empty.
ALTER TABLE dezent.library_items ALTER COLUMN path DROP NOT NULL;
CREATE INDEX library_items_address ON dezent.library_items (owner, source_address);

CREATE TABLE dezent.watches (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner        uuid NOT NULL REFERENCES dezent.person (id) ON DELETE CASCADE,
    url          text NOT NULL,
    site         text NOT NULL,
    by           text NOT NULL CHECK (by IN ('person', 'agent')),
    most_seconds int NOT NULL,
    keep         boolean NOT NULL,
    status       text NOT NULL CHECK (status IN ('waiting', 'playing', 'saving', 'done', 'failed', 'stopped')),
    problem      text,
    seconds      double precision,
    stopped      text,
    stop_asked   boolean NOT NULL DEFAULT false,
    item         uuid REFERENCES dezent.library_items (id) ON DELETE SET NULL,
    made_at      timestamptz NOT NULL DEFAULT now(),
    ended_at     timestamptz
);
CREATE INDEX watches_queue ON dezent.watches (status, made_at);
CREATE INDEX watches_owner ON dezent.watches (owner, made_at DESC);

CREATE TABLE dezent.watch_sites (
    owner    uuid NOT NULL REFERENCES dezent.person (id) ON DELETE CASCADE,
    site     text NOT NULL,
    agreed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (owner, site)
);
