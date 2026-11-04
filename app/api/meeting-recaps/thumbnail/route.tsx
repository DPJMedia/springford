const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[character]!,
  );

export async function GET(request: Request) {
  const url = new URL(request.url);
  const town = (url.searchParams.get("town")?.trim() || "Local").slice(0, 60);
  const date = url.searchParams.get("date") || "";
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const monthNumber = validDate ? Number(date.slice(5, 7)) : 0;
  const month =
    [
      "JAN",
      "FEB",
      "MAR",
      "APR",
      "MAY",
      "JUN",
      "JUL",
      "AUG",
      "SEP",
      "OCT",
      "NOV",
      "DEC",
    ][monthNumber - 1] || "DATE";
  const day = validDate ? date.slice(8, 10) : "—";
  const year = validDate ? date.slice(0, 4) : "";
  const dateLabel = validDate ? date.slice(5).replace("-", "/") : "";
  const lines: string[] = [];
  for (const word of town.split(/\s+/)) {
    const last = lines.length - 1;
    if (last >= 0 && `${lines[last]} ${word}`.length <= 13)
      lines[last] += ` ${word}`;
    else lines.push(word);
  }
  const fontSize = Math.min(
    lines.length > 2 ? 104 : 160,
    Math.floor(430 / (lines.length * 1.08)),
    Math.floor(940 / (Math.max(...lines.map((line) => line.length), 1) * 0.64)),
  );
  const lineHeight = fontSize * 1.08;
  const firstBaseline = 460 - ((lines.length - 1) * lineHeight) / 2;
  const title = lines
    .map(
      (line, index) =>
        `<tspan x="96" y="${firstBaseline + index * lineHeight}">${escape(line)}</tspan>`,
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900" role="img" aria-label="${escape(town)} Meeting Recap ${dateLabel}">
  <rect width="1600" height="900" fill="#f6f5f0"/>
  <rect x="1152" width="448" height="900" fill="#3c7f95"/>
  <g font-family="Helvetica,Arial,sans-serif">
    <text x="100" y="144" fill="#3c7f95" font-size="34" font-weight="700" letter-spacing="3">MEETING RECAP</text>
    <text fill="#16343e" font-size="${fontSize}" font-weight="700" letter-spacing="-5">${title}</text>
    <path d="M100 704H1048" stroke="#16343e" stroke-width="2" stroke-opacity=".22"/>
    <text x="100" y="798" fill="#16343e" font-family="Georgia,serif" font-size="52" font-weight="700" letter-spacing="-1">The Press</text>
    <text x="1220" y="191" fill="#e6f0f3" font-size="44" font-weight="500" letter-spacing="5">${month}</text>
    <text x="1204" y="446" fill="#fff" font-size="230" font-weight="700" letter-spacing="-14">${day}</text>
    <path d="M1220 518H1532" stroke="#e6f0f3" stroke-width="2" stroke-opacity=".45"/>
    <text x="1220" y="602" fill="#e6f0f3" font-size="44" font-weight="400" letter-spacing="2">${year}</text>
    <text x="1220" y="798" fill="#e6f0f3" font-size="34" font-weight="500" letter-spacing="1">${dateLabel}</text>
  </g>
</svg>`;
  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml",
      "Cache-Control": "no-cache, must-revalidate",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}
