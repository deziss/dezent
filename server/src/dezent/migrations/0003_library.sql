CREATE TABLE dezent.library_items (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner          uuid NOT NULL REFERENCES dezent.person (id) ON DELETE CASCADE,
    sha256         text NOT NULL,
    name           text NOT NULL,
    kind           text NOT NULL CHECK (kind IN ('picture', 'video')),
    media_type     text NOT NULL,
    bytes          bigint NOT NULL,
    width          int,
    height         int,
    seconds        double precision,
    added_at       timestamptz NOT NULL DEFAULT now(),
    source         text NOT NULL DEFAULT 'upload',
    source_address text,
    status         text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'reading', 'done', 'failed', 'partly')),
    problem        text,
    progress       int NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    attempts       int NOT NULL DEFAULT 0,
    retry_at       timestamptz NOT NULL DEFAULT now(),
    claimed_at     timestamptz,
    title          text,
    summary        text,
    details        jsonb NOT NULL DEFAULT '{}'::jsonb,
    tags           text[] NOT NULL DEFAULT '{}',
    read_with      jsonb NOT NULL DEFAULT '{}'::jsonb,
    path           text NOT NULL,
    UNIQUE (owner, sha256)
);
CREATE INDEX library_items_queue ON dezent.library_items (status, retry_at, added_at);
CREATE INDEX library_items_owner ON dezent.library_items (owner, added_at DESC);
CREATE INDEX library_items_tags ON dezent.library_items USING gin (tags);

CREATE TABLE dezent.library_pieces (
    item       uuid NOT NULL REFERENCES dezent.library_items (id) ON DELETE CASCADE,
    step       text NOT NULL,
    n          int NOT NULL,
    at_seconds double precision,
    what       text NOT NULL CHECK (what IN ('seen', 'text', 'spoken', 'summary')),
    text       text NOT NULL,
    words      tsvector GENERATED ALWAYS AS (to_tsvector('simple', text)) STORED,
    vector     bytea,
    PRIMARY KEY (item, step, n)
);
CREATE INDEX library_pieces_words ON dezent.library_pieces USING gin (words);
