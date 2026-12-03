#!/usr/bin/env bash
# Checks that every default view query parses with the real Tasks query parser.
# Run after a Tasks update, or after changing src/defaults.ts:
#   scripts/check-default-queries.sh [tasks-git-ref]     (default: main)
# Clones Tasks into .tasks-check/ (gitignored) on first run.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
REF="${1:-main}"
DIR="$ROOT/.tasks-check"
if [ ! -d "$DIR/.git" ]; then
  git clone -q https://github.com/obsidian-tasks-group/obsidian-tasks.git "$DIR"
fi
git -C "$DIR" fetch -q origin "$REF" && git -C "$DIR" checkout -q FETCH_HEAD
(cd "$DIR" && npx --yes yarn@1 install --frozen-lockfile --ignore-scripts --ignore-engines --silent >/dev/null)
cat > "$DIR/tests/Query/TtvDefaults.test.ts" <<TS
import moment from 'moment';
window.moment = moment;
import { Query } from 'Query/Query';
import { DEFAULT_VIEWS } from '$ROOT/src/defaults';
describe('Tasks Things View default queries', () => {
    it.each(DEFAULT_VIEWS.map((v) => [v.id, v.query]))('%s parses', (id, src) => {
        expect(\`\${id}: \${new Query(src).error ?? 'OK'}\`).toBe(\`\${id}: OK\`);
    });
});
TS
cd "$DIR" && NO_COLOR=1 npx vitest run tests/Query/TtvDefaults.test.ts
