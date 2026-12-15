// Numeric values remain exact decimal strings. User text is explicitly marked.
type Cell = string | number | boolean | null | undefined | { text: string };
export const text = (value: string | null | undefined): Cell => ({
  text: value ?? "",
});
export const json = (value: unknown): string => JSON.stringify(value ?? null);
export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Record<string, Cell>[],
) {
  const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
  const content = [headers.concat("Escaped text columns").map(quote).join(",")];
  for (const row of rows) {
    const escaped: string[] = [];
    const cells = headers.map((header) => {
      const cell = row[header];
      let value: string;
      if (typeof cell === "object" && cell !== null) {
        value = cell.text;
        // Include whitespace-prefixed formulas, control prefixes and literal apostrophes.
        if (/^\s*[=+\-@]/u.test(value) || /^[\t\r\n']/u.test(value)) {
          value = "'" + value;
          escaped.push(header);
        }
      } else value = cell == null ? "" : String(cell);
      return quote(value);
    });
    content.push(cells.concat(quote(JSON.stringify(escaped))).join(","));
  }
  const url = URL.createObjectURL(
    new Blob(["\uFEFF", content.join("\r\n") + "\r\n"], {
      type: "text/csv;charset=utf-8",
    }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function CsvHelp() {
  return (
    <p className="panel-note">
      CSV amounts use page precision (money 2 decimals, unit prices/costs 4,
      percentages 3); columns labeled exact and nested JSON retain audit
      precision; blank amounts mean unavailable, never zero. Import CSV into a
      spreadsheet with code, ID and reference columns set to Text to retain
      leading zeros. Formula-like text has one leading apostrophe added;
      “Escaped text columns” lists exactly which cells to remove one apostrophe
      from to recover original text. JSON cells retain nested source details.
      These readable files are not a complete journal backup.
    </p>
  );
}
