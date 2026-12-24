#!/usr/bin/env bash
# Set the one git identity every lane commits with, and install the pre-commit guard.
# Run once per clone, before the first commit:   bash tools/git-identity.sh
set -euo pipefail

cd "$(dirname "$0")/.."

NAME="$(python3 -c 'import json; print(json.load(open("ops/owner.json"))["name"])')"
EMAIL="$(python3 -c 'import json; print(json.load(open("ops/owner.json"))["email"])')"

git config user.name "$NAME"
git config user.email "$EMAIL"
git config core.hooksPath .githooks

echo "git identity: $NAME <$EMAIL>"
echo "hooks path:   $(git config core.hooksPath)"
