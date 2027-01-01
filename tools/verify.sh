#!/usr/bin/env bash
# The Setu Forge verification gate. Exit 0 only when everything passes.
# Run from anywhere: it moves to the repository root itself.
set -uo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"
fail=0
step() { printf '\n== %s ==\n' "$1"; }
check() { if [ "$1" -ne 0 ]; then echo "GATE FAILED: $2"; fail=1; else echo "ok: $2"; fi; }

step "node version"
node -e 'const [maj]=process.versions.node.split(".").map(Number); process.exit(maj>=20?0:1)'
check $? "node >= 20 ($(node -v))"

step "registry in sync with the plan docs"
python3 tools/gen_registry.py --check
check $? "agents/registry.json and ops/workpackages.json match docs/setu-plan"

step "plan docs (links, index counts, owners)"
python3 tools/check_docs.py
check $? "docs/setu-plan is internally consistent"

step "docs outside the plan (links, page counts)"
python3 tools/check_docs_extra.py
check $? "docs/guides, docs/diagnostics, docs/backends, docs/benchmark, docs/fleet are consistent (WP-145)"

step "docs site (every link of the generated site resolves)"
node tools/gen-docs-site.mjs --check
check $? "the docs site built from docs/guides, docs/diagnostics, docs/backends, docs/benchmark and docs/fleet has no broken link (WP-106)"

step "public site (docs/*.html: links, head, search index, package versions)"
node tools/check_site.mjs
check $? "the built site in docs/ has no broken internal link and every page carries its title, description and share image"

step "commit identity (the owner's, not a lane's)"
if [ -n "${GITHUB_ACTIONS:-}" ]; then
  echo "skipped in CI (GitHub authors the merge commit)"
else
  python3 - <<'PY'
import json, subprocess, sys
owner = json.load(open("ops/owner.json"))["email"]
out = subprocess.run(["git", "log", "-1", "--format=%ae|%ce"], capture_output=True, text=True).stdout.strip().split("|")
author = out[0] if out else ""
committer = out[1] if len(out) > 1 else ""
ok = author == owner and committer in (owner, "noreply@github.com")
print("owner:", owner, "| HEAD author:", author, "| committer:", committer)
sys.exit(0 if ok else 1)
PY
  check $? "HEAD commit is authored as the owner"
fi

step "ledger valid"
python3 - <<'PY'
import importlib.util, json, sys, pathlib
spec = importlib.util.spec_from_file_location("ledger", "tools/ledger.py")
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
led = json.loads(pathlib.Path("ops/ledger.json").read_text())
idx = json.loads(pathlib.Path("ops/workpackages.json").read_text())
ids = [w["id"] for w in idx["workpackages"]]
missing = [i for i in ids if i not in led["workpackages"]]
bad = [k for k, v in led["workpackages"].items() if v["status"] not in mod.STATUSES]
print(f"ledger: {len(led['workpackages'])} entries, {len(missing)} missing, {len(bad)} invalid status")
sys.exit(1 if (missing or bad) else 0)
PY
check $? "ops/ledger.json covers all 150 work packages"

step "install dependencies (only if missing)"
if [ ! -d node_modules ]; then
  npm install --no-audit --no-fund --loglevel=error
  check $? "npm install"
fi

step "typecheck"
npm run --silent typecheck
check $? "tsc --noEmit"

step "build"
rm -rf dist
npm run --silent build
check $? "tsc build"

step "tests"
if [ -d dist/tests ]; then
  npm run --silent test
  check $? "node --test"
else
  echo "no dist/tests yet"; fail=1
fi

step "fleet owner check (every document has an owner)"
node tools/check-fleet-owners.mjs
check $? "every document under docs/setu-plan has exactly one owner (WP-136)"

step "fleet metrics page in sync with its trace"
node tools/gen-fleet-metrics.mjs --check
check $? "docs/fleet/metrics.md matches the recorded trace (WP-139)"

step "diagnostic docs (style guide + generated catalogue in sync)"
node tools/check-diagnostic-style.mjs
check $? "diagnostic message style (docs/diagnostics/style-guide.md)"
node tools/gen-diagnostic-catalogue.mjs --check
check $? "catalogue E10xx/E20xx in sync with the code"
node tools/gen-diagnostic-catalogue-e3-e4.mjs --check
check $? "catalogue E30xx/E40xx in sync with the code"
node tools/gen-diagnostic-catalogue-new.mjs --check
check $? "catalogue E50xx/E60xx/E89xx/E9xxx/W10xx in sync with the code"

step "real-program token benchmark in sync"
node tools/gen-real-program-benchmark.mjs --check
check $? "docs/benchmark/token-benchmark-real-program.md matches a run (A-10)"

step "matmul scaling page in sync with its results"
node tools/gen-scaling-benchmark.mjs --check
check $? "docs/benchmark/matmul-scaling.md matches its recorded results (WP-5.3.4)"

step "determinism (build twice, compare)"
first=$(cd "$ROOT" && find dist -type f | sort | xargs sha256sum | sha256sum | cut -d' ' -f1)
rm -rf dist && npm run --silent build >/dev/null 2>&1
second=$(cd "$ROOT" && find dist -type f | sort | xargs sha256sum | sha256sum | cut -d' ' -f1)
[ "$first" = "$second" ]
check $? "byte-identical rebuild ($first)"

printf '\n== result ==\n'
if [ "$fail" -eq 0 ]; then echo "VERIFY PASSED"; else echo "VERIFY FAILED"; fi
exit "$fail"
