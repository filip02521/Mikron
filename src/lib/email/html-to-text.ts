/**
 * Tekstowa wersja maila (część text/plain obok HTML). Klienci bez HTML, czytniki ekranu
 * i filtry antyspamowe dostają tę samą treść; bez niej część serwerów obniża ocenę maila.
 *
 * Prosty skaner znaczników pod nasze szablony (tabele, akapity, linki) — przejście po tekście,
 * bez wycinania znaczników wyrażeniami regularnymi (CodeQL: bad-tag-filter / incomplete sanitization).
 * Wejście to zawsze HTML z naszych szablonów, nie treść od użytkownika.
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rarr: "→",
  zwnj: "",
  middot: "·",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === "#" && (entity[1] === "x" || entity[1] === "X")) {
      return String.fromCodePoint(parseInt(entity.slice(2), 16));
    }
    if (entity[0] === "#") {
      const code = parseInt(entity.slice(1), 10);
      // &#847; (combining grapheme joiner) — wypełniacz podglądu, w tekście zbędny.
      return code === 847 ? "" : String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

/** Wartość atrybutu w cudzysłowie: `href="…"`. */
function attribute(tag: string, name: string): string | null {
  const key = `${name}="`;
  const at = tag.toLowerCase().indexOf(key);
  if (at < 0) return null;
  const start = at + key.length;
  const end = tag.indexOf('"', start);
  return end < 0 ? null : tag.slice(start, end);
}

function tagName(tag: string): string {
  const body = tag[0] === "/" ? tag.slice(1) : tag;
  let end = 0;
  while (end < body.length && !" \t\n\r/".includes(body[end]!)) end++;
  return body.slice(0, end).toLowerCase();
}

/** Bloki, po których zamknięciu zaczyna się nowa linia. */
const BLOCK_ENDS = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "table", "li"]);
/** Znaczniki, których treść pomijamy w całości. */
const SKIPPED = new Set(["head", "style", "script"]);

export function htmlToPlainText(html: string): string {
  let out = "";
  let skipped: string | null = null;
  /** >0 wewnątrz ukrytego `<div style="display:none">` (podgląd w skrzynce). */
  let hiddenDivDepth = 0;
  const links: { href: string; start: number }[] = [];
  let i = 0;

  while (i < html.length) {
    if (html[i] !== "<") {
      const next = html.indexOf("<", i);
      const end = next < 0 ? html.length : next;
      if (!skipped && hiddenDivDepth === 0) out += html.slice(i, end);
      i = end;
      continue;
    }

    const close = html.indexOf(">", i);
    if (close < 0) break;
    const tag = html.slice(i + 1, close);
    i = close + 1;
    const isEnd = tag[0] === "/";
    const name = tagName(tag);

    if (skipped) {
      if (isEnd && name === skipped) skipped = null;
      continue;
    }
    if (!isEnd && SKIPPED.has(name)) {
      skipped = name;
      continue;
    }
    if (hiddenDivDepth > 0) {
      if (name === "div") hiddenDivDepth += isEnd ? -1 : 1;
      continue;
    }
    if (name === "div" && !isEnd && tag.replace(/\s+/g, "").toLowerCase().includes("display:none")) {
      hiddenDivDepth = 1;
      continue;
    }

    if (name === "a") {
      if (!isEnd) {
        links.push({ href: attribute(tag, "href") ?? "", start: out.length });
      } else {
        const link = links.pop();
        if (link?.href) {
          const label = out.slice(link.start).trim();
          if (!label) out += link.href;
          else if (decodeEntities(label) !== decodeEntities(link.href)) out += ` (${link.href})`;
        }
      }
      continue;
    }
    if (name === "br") {
      out += "\n";
    } else if (isEnd && BLOCK_ENDS.has(name)) {
      out += "\n";
    } else if (isEnd && name === "td") {
      out += " ";
    }
  }

  return decodeEntities(out)
    .replace(/︎/g, "")
    .split("\n")
    .map((line) => line.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
