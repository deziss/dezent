CREATE TABLE dezent.person (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email        text NOT NULL CHECK (email = lower(email)),
    name         text,
    role         text NOT NULL CHECK (role IN ('admin', 'builder', 'user')),
    active       boolean NOT NULL DEFAULT true,
    issuer       text,
    subject      text,
    added_by     uuid REFERENCES dezent.person (id) ON DELETE SET NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    signed_in_at timestamptz,
    CHECK ((issuer IS NULL) = (subject IS NULL))
);
CREATE UNIQUE INDEX person_email ON dezent.person (email);
CREATE UNIQUE INDEX person_identity ON dezent.person (issuer, subject);

CREATE TABLE dezent.session (
    token_hash bytea PRIMARY KEY,
    person_id  uuid NOT NULL REFERENCES dezent.person (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);
CREATE INDEX session_person ON dezent.session (person_id);
CREATE INDEX session_expires ON dezent.session (expires_at);
