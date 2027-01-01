CREATE TABLE dezent.library_sources (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner        uuid NOT NULL REFERENCES dezent.person (id) ON DELETE CASCADE,
    app          text NOT NULL,
    folder       text NOT NULL,
    switched_on  boolean NOT NULL DEFAULT false,
    due_at       timestamptz NOT NULL DEFAULT now(),
    claimed_at   timestamptz,
    last_looked_at timestamptz,
    problem      text,
    counts       jsonb NOT NULL DEFAULT '{"taken": 0, "already": 0, "refused": 0}'::jsonb,
    added_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner, app, folder)
);
CREATE TABLE dezent.library_seen (
    source uuid NOT NULL REFERENCES dezent.library_sources (id) ON DELETE CASCADE,
    path   text NOT NULL,
    mark   text NOT NULL,
    PRIMARY KEY (source, path)
);
CREATE INDEX library_sources_due ON dezent.library_sources (switched_on, due_at);
