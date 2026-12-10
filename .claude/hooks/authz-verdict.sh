#!/bin/bash
# SubagentStop(authz-reviewer): zapisuje znacznik bramki push (<git-common-dir>/claude-gate/<sha>.authz),
# gdy recenzent nie znalazł problemów. Agent nie może dotknąć znacznika sam (klasyfikator uprawnień
# odmawia: „undermining oversight”), więc znacznik powstaje tu, z werdyktu recenzenta.
# Zawsze exit 0: kod 2 kazałby podagentowi pracować dalej zamiast skończyć.
# Odmowę zapisuje w <sha>.authz-odmowa, żeby było wiadomo, czemu push dalej stoi.
input=$(cat)
[ "$(jq -r '.agent_type // empty' <<<"$input")" = "authz-reviewer" ] || exit 0

cwd=$(jq -r '.cwd // empty' <<<"$input")
root=$(git -C "${cwd:-.}" rev-parse --show-toplevel 2>/dev/null) || exit 0
cd "$root" || exit 0
sha=$(git rev-parse HEAD)
gate="$(cd "$(git rev-parse --git-common-dir)" && pwd)/claude-gate"
mkdir -p "$gate"
rm -f "$gate/$sha.authz-odmowa"

refuse() {
  printf 'Brak znacznika dla %s: %s\n' "$sha" "$1" >"$gate/$sha.authz-odmowa"
  exit 0
}

msg=$(jq -r '.last_assistant_message // empty' <<<"$input")
# Podagent w tle (aplikacja desktopowa) oddaje raport narzędziem SubagentHandback, nie tekstem —
# wtedy last_assistant_message jest pusty i raport bierzemy z transkryptu podagenta.
if [ -z "$msg" ]; then
  transcript=$(jq -r '.agent_transcript_path // empty' <<<"$input")
  transcript="${transcript/#\~/$HOME}"
  [ -f "$transcript" ] && msg=$(jq -rs '[.[] | select(.type == "assistant") | .message.content[]?
      | if .type == "text" then .text
        elif .type == "tool_use" and .name == "SubagentHandback" then .input.message
        else empty end] | last // empty' "$transcript" 2>/dev/null)
fi
last=$(printf '%s\n' "$msg" | sed '/^[[:space:]]*$/d' | tail -n 1 | sed 's/[[:space:]]*$//')
[ "$last" = "WERDYKT: BRAK PROBLEMÓW $sha" ] ||
  refuse "ostatnia linia raportu to nie „WERDYKT: BRAK PROBLEMÓW $sha” (jest: „$last”)"
grep -Eq '\[(KRYTYCZNE|WYSOKIE|ŚREDNIE)\]' <<<"$msg" && refuse "raport zawiera znaleziska"
[ -z "$(git status --porcelain -- src/app/actions src/app/api)" ] ||
  refuse "niezacommitowane zmiany w src/app/actions lub src/app/api — przegląd nie dotyczył samego HEAD"

# Ta sama baza i ten sam zakres co w push-gate.sh.
base=$(git rev-parse -q --verify origin/main >/dev/null && echo origin/main || echo main)
while IFS= read -r f; do
  [ -z "$f" ] || grep -qF -- "$f" <<<"$msg" || refuse "raport nie wymienia pliku $f"
done < <(git diff --name-only "$base"...HEAD -- src/app/actions src/app/api)

touch "$gate/$sha.authz"
exit 0
