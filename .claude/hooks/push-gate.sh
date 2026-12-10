#!/bin/bash
# PreToolUse(Bash): przed `git push` / `gh pr create` wymaga authz-reviewer + checków z /pre-deploy.
# Znaczniki per commit w <git-common-dir>/claude-gate/, więc ponowny push tego samego HEAD nic nie powtarza.
# ponytail: używa cwd sesji; `cd inny-katalog && git push` sprawdzi katalog sesji, nie docelowy.
input=$(cat)
cmd=$(jq -r '.tool_input.command // empty' <<<"$input")
grep -Eq '(^|[;&|[:space:](])(git[[:space:]]+push|gh[[:space:]]+pr[[:space:]]+create)' <<<"$cmd" || exit 0

cwd=$(jq -r '.cwd // empty' <<<"$input")
root=$(git -C "${cwd:-.}" rev-parse --show-toplevel 2>/dev/null) || exit 0
cd "$root" || exit 0
sha=$(git rev-parse HEAD)
gate="$(cd "$(git rev-parse --git-common-dir)" && pwd)/claude-gate"
mkdir -p "$gate"

base=$(git rev-parse -q --verify origin/main >/dev/null && echo origin/main || echo main)
if [ -n "$(git diff --name-only "$base"...HEAD -- src/app/actions src/app/api)" ] && [ ! -f "$gate/$sha.authz" ]; then
  cat >&2 <<EOF
BRAMKA PUSH: zmiany w src/app/actions lub src/app/api bez przeglądu autoryzacji dla $sha.
Uruchom agenta authz-reviewer na: git diff $base...HEAD -- src/app/actions src/app/api
- brak problemów: znacznik zapisze hook authz-verdict.sh z werdyktu recenzenta — po prostu ponów push
  (jeśli znów stoi, powód jest w $gate/$sha.authz-odmowa),
- są problemy: pokaż je użytkownikowi i NIE pushuj.
EOF
  exit 2
fi

if [ ! -f "$gate/$sha.predeploy" ]; then
  log="$gate/$sha.predeploy.log"
  fail=""; where=""; : >"$log"

  # Najpierw serwer domowy (push-gate-remote.sh = /usr/local/bin/ontime-gate tam): commit z git archive
  # + .env i .env.local tego checkoutu (tylko je czyta verify:deploy), tunel do bazy z .env.local.
  # PUSH_GATE_REMOTE: "off" = tylko lokalnie; inna wartość zastępuje polecenie ssh (test hooka).
  if [ "$CLAUDE_CODE_REMOTE" != "true" ] && [ "${PUSH_GATE_REMOTE-}" != "off" ]; then
    add=()
    for f in .env .env.local; do [ -f "$f" ] && add+=("--add-file=$f"); done
    port=$((20000 + RANDOM % 10000)); fwd=()
    dbport=$(node .claude/hooks/db-url.mjs port 2>/dev/null) && [ -n "$dbport" ] && fwd=(-R "127.0.0.1:$port:127.0.0.1:$dbport")
    if [ -n "${PUSH_GATE_REMOTE-}" ]; then
      read -ra remote <<<"$PUSH_GATE_REMOTE"
    else
      remote=(ssh -o BatchMode=yes -o ConnectTimeout=5 -o ServerAliveInterval=15 -o ServerAliveCountMax=4
        -o ExitOnForwardFailure=yes "${fwd[@]}" ontime-gate@domowy)
    fi
    tgz=$(mktemp); trap 'rm -f "$tgz"' EXIT # tarball ma .env.local
    echo "== serwer domowy: $sha" >>"$log"
    git archive --format=tar.gz "${add[@]}" -o "$tgz" HEAD && "${remote[@]}" "$port" <"$tgz" >>"$log" 2>&1
    rc=$?; rm -f "$tgz"
    if [ "$(tail -n 1 "$log")" = "== KONIEC ontime-gate" ] && [ "$rc" -le 1 ]; then
      where="serwer domowy"
      fail=$(sed -n 's/^== PADŁ: \(.*\)$/\\n- \1/p' "$log" | tr -d '\n')
      [ "$rc" -eq 1 ] && [ -z "$fail" ] && fail="\n- (krok padł na serwerze, szczegóły w logu)"
    else
      fellback="serwer domowy nie dokończył (kod $rc)"
      echo "== $fellback — liczę lokalnie" >>"$log"
    fi
  fi

  if [ -z "$where" ]; then
    where="lokalnie"
    steps=("npx tsc --noEmit" "npm run lint" "npm test")
    # verify:deploy sprawdza sekrety z .env/.env.local; w chmurze Claude Code ich nie ma, więc zawsze by padał.
    if [ "$CLAUDE_CODE_REMOTE" = "true" ]; then
      echo "== npm run verify:deploy (pominięty: CLAUDE_CODE_REMOTE)" >>"$log"
    else
      steps+=("npm run verify:deploy")
    fi
    for step in "${steps[@]}"; do
      echo "== $step" >>"$log"
      eval "$step" >>"$log" 2>&1 || fail="$fail\n- $step"
    done
  fi
  if [ -n "$fail" ]; then
    printf "BRAMKA PUSH: /pre-deploy (%s) nie przeszedł dla %s:%b\nLog: %s\nPokaż użytkownikowi błędy (ścieżka:linia) i zapytaj, czy naprawić. NIE pushuj.\n" "$where" "$sha" "$fail" "$log" >&2
    exit 2
  fi
  touch "$gate/$sha.predeploy"
  # Zielono lokalnie po nieudanym serwerze: powiedz to użytkownikowi, żeby zepsuta ścieżka serwera nie była cicha.
  [ -n "${fellback-}" ] && jq -n --arg m "Bramka push: $fellback, kroki policzone lokalnie (zielone). Log: $log" '{systemMessage: $m}'
fi
exit 0
