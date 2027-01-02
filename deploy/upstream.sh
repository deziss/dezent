#!/usr/bin/env bash
# Lists what is new in the projects of .github/upstream.txt since the commit that was looked at last. Prints nothing when
# nothing is. It only reads: what is taken, and how, is decided by a person. Needs `gh`, signed in.
set -euo pipefail
list="$(dirname "$0")/../.github/upstream.txt"
while read -r repo seen; do
  [[ -z $repo || $repo == \#* ]] && continue
  new=$(gh api "repos/$repo/compare/$seen...HEAD" --jq '
    # the words are somebody else'"'"'s: they stand in a block of code, where they name and link nobody
    if .ahead_by == 0 then empty else
      "### " + "'"$repo"'" + ": \(.ahead_by) new\n\nNow at `\(.commits[-1].sha)`. Files changed: \(.files | length)\n\n```text\n"
      + ([.commits[-40:][] | .commit.author.date[:10] + " " + .sha[:8] + " " + (.commit.message | split("\n")[0] | gsub("`"; "") | .[:120])] | join("\n"))
      + "\n```\n"
    end')
  if [[ -n $new ]]; then printf '%s\n' "$new"; fi
done < "$list"
