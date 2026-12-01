/**
 * Renderuje podgląd wszystkich maili systemowych do plików HTML.
 *
 *   npm run email:preview                 → tmp/email-previews/
 *   npm run email:preview -- ścieżka/katalog
 *
 * Otwórz index.html w przeglądarce. Linki w mailach prowadzą pod NEXT_PUBLIC_APP_URL
 * (domyślnie adres produkcji, żeby podgląd wyglądał jak prawdziwy mail).
 */
import { mkdirSync, writeFileSync } from "fs";
import { join, resolve } from "path";

process.env.NEXT_PUBLIC_APP_URL ||= "https://ontime.mikran.pl";

async function main() {
  const { buildEmailPreviews } = await import("@/lib/email/email-preview-fixtures");
  const { htmlToPlainText } = await import("@/lib/email/html-to-text");
  const { escapeHtml } = await import("@/lib/security/escape-html");
  const { emailIconFileName, replaceEmailIconCids } = await import("@/lib/email/email-icons");

  const outDir = resolve(process.argv[2] ?? join("tmp", "email-previews"));
  mkdirSync(outDir, { recursive: true });

  // Ikony w mailu to załączniki inline (cid:) — w podglądzie z plików wskazują na /public.
  const iconDir = resolve("public", "email-icons").replace(/\\/g, "/");
  const previews = buildEmailPreviews().map((p) => ({
    ...p,
    html: replaceEmailIconCids(p.html, (icon) => `file:///${iconDir}/${emailIconFileName(icon)}`),
  }));
  for (const p of previews) {
    writeFileSync(join(outDir, `${p.id}.html`), p.html, "utf-8");
    writeFileSync(join(outDir, `${p.id}.txt`), `${p.subject}\n\n${htmlToPlainText(p.html)}\n`, "utf-8");
  }
  writeFileSync(
    join(outDir, "manifest.json"),
    JSON.stringify(
      previews.map(({ id, when, subject }) => ({ id, when, subject, file: `${id}.html` })),
      null,
      2
    ),
    "utf-8"
  );

  const list = previews
    .map(
      (p) =>
        `<li><a href="${p.id}.html">${escapeHtml(p.subject)}</a><br><small>${escapeHtml(p.when)}</small></li>`
    )
    .join("\n");
  writeFileSync(
    join(outDir, "index.html"),
    `<!doctype html><meta charset="utf-8"><title>Maile OnTime - podgląd</title>
<body style="font-family:system-ui;max-width:720px;margin:32px auto;line-height:1.5">
<h1>Maile systemowe OnTime</h1><ol>${list}</ol></body>`,
    "utf-8"
  );

  console.log(`Zapisano ${previews.length} podglądów w ${outDir}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
