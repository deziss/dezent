-- Pictures and videos a person gave in a chat: the files and what was read from them are the library's.
CREATE TABLE dezent.chat_pictures (
    owner    uuid NOT NULL REFERENCES dezent.person (id) ON DELETE CASCADE,
    thread   text NOT NULL,
    item     uuid NOT NULL REFERENCES dezent.library_items (id) ON DELETE CASCADE,
    given_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (owner, thread, item)
);
