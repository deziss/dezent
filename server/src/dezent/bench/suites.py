"""What a suite of tests may hold when it is written in the browser. It is a part of keystone's own format
(`keystone.evals.cases`): what names code, files or people of the project is left out, and so are regular expressions,
since a bad one can hold up the whole server."""

from __future__ import annotations

import json
from datetime import date
from typing import Annotated, Any

from keystone.evals import Suite
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, ValidationError, model_validator

LONGEST = 500_000
"""Characters of one suite."""
MOST_RUNS = 300
"""Runs of one suite against one side: each asks the model at least once."""


class TestsError(Exception):
    """Something about tests that can't be done. `code` is for programs, the words are for people."""

    __test__ = False

    def __init__(self, code: str, reason: str, problems: list[dict[str, str]] | None = None) -> None:
        super().__init__(reason)
        self.code, self.reason, self.problems = code, reason, problems


def _plain(text: str) -> str:
    if "$truth" in text:
        raise ValueError("$truth stands for what code of the project returns, which tests written here don't have")
    return text


Line = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2_000), AfterValidator(_plain)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class Part(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Figure(Part):
    value: float
    within: float | Annotated[str, StringConstraints(pattern=r"^\d{1,3}(\.\d{1,6})?%$")] = 0
    typed: bool = False


class Names(Part):
    items: list[Line] = Field(min_length=1, max_length=200)
    ordered: bool = False


class Way(Part):
    members: list[Name] = Field(default_factory=list, max_length=50)
    tools: list[Name] = Field(default_factory=list, max_length=50)
    never: list[Name] = Field(default_factory=list, max_length=50)
    max_model_calls: int | None = Field(default=None, ge=1)
    max_tool_calls: int | None = Field(default=None, ge=0)
    max_seconds: float | None = Field(default=None, gt=0)


class Expect(Part):
    contains: list[Line | Annotated[list[Line], Field(min_length=1)]] = Field(default_factory=list, max_length=50)
    excludes: list[Line] = Field(default_factory=list, max_length=50)
    figures: list[Figure] = Field(default_factory=list, max_length=50)
    list_: Names | None = Field(default=None, alias="list")
    asks: bool | None = None
    approval: list[Name] | None = Field(default=None, max_length=50)
    flagged: bool | None = None
    path: Way | None = None
    judge: list[Line] = Field(default_factory=list, max_length=20)


class Case(Part):
    id: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,63}$")
    about: str = Field(default="", max_length=1_000)
    ask: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10_000)]] = Field(
        min_length=1, max_length=10)
    expect: Expect
    results: dict[Name, Any] = Field(default_factory=dict)
    today: date | None = None
    critical: bool = False

    @model_validator(mode="after")
    def _checks_something(self) -> Case:
        said = self.expect.model_dump(exclude_defaults=True)
        if not said or said == {"path": {}}:
            raise ValueError("say what to expect: a case that checks nothing always passes")
        return self


class Doc(Part):
    """One suite, as its page writes it."""

    name: Name
    about: str = Field(default="", max_length=2_000)
    agent: Name
    runs: int = Field(default=3, ge=1, le=10)
    pass_rate: float = Field(default=1.0, ge=0, le=1)
    required: bool = False
    cases: list[Case] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def _of_a_size(self) -> Doc:
        ids = [c.id for c in self.cases]
        if twice := sorted({i for i in ids if ids.count(i) > 1}):
            raise ValueError(f"two cases have the same id: {', '.join(twice)}")
        if len(self.cases) * self.runs > MOST_RUNS:
            raise ValueError(f"{len(self.cases)} cases, {self.runs} times each, are more than {MOST_RUNS} runs")
        return self

    def as_json(self) -> dict[str, Any]:
        return self.model_dump(mode="json", by_alias=True, exclude={"cases"}) | {"cases": [
            c.model_dump(mode="json", by_alias=True, exclude_defaults=True) for c in self.cases]}

    def suite(self) -> Suite:
        """The same as keystone runs it."""
        given = self.as_json()
        return Suite.model_validate({k: given[k] for k in ("name", "about", "agent", "runs", "pass_rate", "cases")})


def _place(where: tuple[int | str, ...]) -> str:
    """`cases[2].expect.figures[0].value`, without the names pydantic gives the branches of a union."""
    said = ""
    for part in where:
        if isinstance(part, int):
            said += f"[{part}]"
        elif part.isidentifier() and part not in ("str", "float"):
            said += f".{part}" if said else part
    return said


def read_doc(given: Any) -> Doc:
    """The suite that was sent, or every reason why it can't be taken."""
    if len(json.dumps(given)) > LONGEST:
        raise TestsError("test.invalid", "the suite is too long", [
            {"where": "", "message": f"a suite may have {LONGEST:,} characters"}])
    try:
        doc = Doc.model_validate(cleaned(given))
        doc.suite()
    except ValidationError as exc:
        problems = {_place(e["loc"]): e["msg"].removeprefix("Value error, ") for e in reversed(exc.errors())}
        raise TestsError("test.invalid", f"the suite was not saved: {len(problems)} problem(s)", [
            {"where": where, "message": message} for where, message in reversed(problems.items())]) from exc
    return doc


def cleaned(value: Any) -> Any:
    """Without the character that PostgreSQL can't keep."""
    if isinstance(value, str):
        return value.replace("\0", "")
    if isinstance(value, dict):
        return {cleaned(k): cleaned(v) for k, v in value.items()}
    return [cleaned(v) for v in value] if isinstance(value, list) else value
