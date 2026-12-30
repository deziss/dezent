CREATE TABLE dezent.test_suite (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    agent      text NOT NULL,
    required   boolean NOT NULL,
    doc        jsonb NOT NULL,
    version    int NOT NULL DEFAULT 1,
    changed_at timestamptz NOT NULL DEFAULT now(),
    changed_by uuid REFERENCES dezent.person (id) ON DELETE SET NULL
);
CREATE INDEX test_suite_agent ON dezent.test_suite (agent);

CREATE TABLE dezent.test_run (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    suite_id      uuid NOT NULL REFERENCES dezent.test_suite (id) ON DELETE CASCADE,
    suite_version int NOT NULL,
    agent         text NOT NULL,
    status        text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'stopped', 'failed')),
    error         text,
    started_at    timestamptz NOT NULL DEFAULT now(),
    ended_at      timestamptz,
    started_by    uuid REFERENCES dezent.person (id) ON DELETE SET NULL,
    total         int NOT NULL,
    cases         jsonb NOT NULL,
    sides         jsonb NOT NULL,
    comparison    jsonb
);
CREATE INDEX test_run_suite ON dezent.test_run (suite_id, started_at DESC);
CREATE UNIQUE INDEX test_run_one_at_a_time ON dezent.test_run (suite_id) WHERE status = 'running';

CREATE TABLE dezent.test_result (
    run_id  uuid NOT NULL REFERENCES dezent.test_run (id) ON DELETE CASCADE,
    side    int NOT NULL,
    case_id text NOT NULL,
    number  int NOT NULL,
    outcome text NOT NULL,
    doc     jsonb NOT NULL,
    PRIMARY KEY (run_id, side, case_id, number)
);
