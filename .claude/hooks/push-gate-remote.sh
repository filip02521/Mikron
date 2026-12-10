#!/bin/bash
# Bramka push OnTime — część liczona na serwerze domowy (zainstalowana tam jako /usr/local/bin/ontime-gate,
# wymuszona komenda klucza w ~ontime-gate/.ssh/authorized_keys). Wołana przez push-gate.sh na Macu.
# Wejście: tar.gz z commitem (git archive) + pliki .env* z checkoutu na stdin; port tunelu SSH do bazy
# na Macu jako $1 albo w SSH_ORIGINAL_COMMAND (puste = bez tunelu).
# Wyjście: log kroków na stdout. 0 = wszystkie kroki zielone, 1 = któryś krok padł (linie "== PADŁ: …"),
# 3 = problem serwera (push-gate.sh liczy wtedy lokalnie). Ostatnia linia udanego runu: "== KONIEC ontime-gate".
set -u
export PATH="/opt/node24/bin:$PATH"
home="${ONTIME_GATE_HOME:-/srv/ontime-gate}"
port="${1:-${SSH_ORIGINAL_COMMAND:-}}"
[[ -z "$port" || "$port" =~ ^[0-9]{1,5}$ ]] || { echo "ontime-gate: zły port '$port'"; exit 3; }

exec 9>"$home/lock"
if command -v flock >/dev/null; then # macOS (test hooka) nie ma flock; serwer ma
  flock -w 300 9 || { echo "ontime-gate: inny run trzyma blokadę ponad 5 min"; exit 3; }
fi
repo="$home/repo"
mkdir -p "$repo" && cd "$repo" || exit 3
# Sekrety z .env* Maca nie zostają na serwerze po runie.
trap 'find "$repo" -maxdepth 1 -name ".env*" ! -name "*.example" -delete' EXIT
find . -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf {} + || exit 3
tar -xzf - || { echo "ontime-gate: nie rozpakowałem kodu"; exit 3; }

lock=$(node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync("package-lock.json")).digest("hex"))') || exit 3
if [ "$(cat node_modules/.ontime-gate-lock 2>/dev/null)" != "$lock" ]; then
  echo "== npm ci (nowy package-lock.json)"
  npm ci --no-audit --no-fund >"$home/npm-ci.log" 2>&1 || { tail -30 "$home/npm-ci.log"; echo "ontime-gate: npm ci padł"; exit 3; }
  echo "$lock" >node_modules/.ontime-gate-lock
fi

url=""
[ -n "$port" ] && url=$(node .claude/hooks/db-url.mjs rewrite "$port" 2>/dev/null)

fail=0
for step in "npx tsc --noEmit" "npm run lint" "npm test" "npm run verify:deploy"; do
  echo "== $step"
  # Tylko verify:deploy dostaje bazę dev Maca przez tunel ssh -R; testy na Macu też nie mają DATABASE_URL w env.
  [ "$step" = "npm run verify:deploy" ] && [ -n "$url" ] && export DATABASE_URL="$url"
  $step 2>&1 || { printf '\n== PADŁ: %s\n' "$step"; fail=1; } # \n: wyjście kroku bywa bez końca linii
done
printf '\n== KONIEC ontime-gate\n'
exit $fail
