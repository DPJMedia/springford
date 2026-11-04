import { ImageResponse } from "next/og";

export const runtime = "nodejs";

/** Raster version of the shared recap template for link-preview crawlers. */
export async function GET(request: Request) {
  const search = new URL(request.url).searchParams;
  const town = (search.get("town")?.trim() || "Local").slice(0, 80);
  const rawDate = search.get("date") || "";
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? new Date(rawDate + "T12:00:00Z")
    : null;
  const validDate = parsedDate && !Number.isNaN(parsedDate.valueOf()) &&
    parsedDate.toISOString().slice(0, 10) === rawDate;
  const month = validDate
    ? parsedDate.toLocaleString("en-US", { month: "short", timeZone: "UTC" }).toUpperCase()
    : "DATE";
  const day = validDate ? rawDate.slice(8, 10) : "—";
  const year = validDate ? rawDate.slice(0, 4) : "";
  const lines: string[] = [];
  for (const word of town.split(/\s+/)) {
    const last = lines.length - 1;
    if (last >= 0 && `${lines[last]} ${word}`.length <= 13) lines[last] += ` ${word}`;
    else lines.push(word);
  }
  const fontSize = Math.min(
    lines.length > 2 ? 75 : 116,
    Math.floor(310 / (lines.length * 1.08)),
    Math.floor(675 / (Math.max(...lines.map((line) => line.length), 1) * 0.64)),
  );
  return new ImageResponse(
    <div style={{ display: "flex", width: "100%", height: "100%", background: "#f6f5f0", color: "#16343e", fontFamily: "sans-serif" }}>
      <div style={{ display: "flex", flexDirection: "column", width: 864, padding: "66px 72px 58px" }}>
        <div style={{ display: "flex", fontSize: 25, fontWeight: 700, letterSpacing: 2, color: "#3c7f95" }}>MEETING RECAP</div>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", flexGrow: 1, fontSize, lineHeight: 1.08, letterSpacing: -3, fontWeight: 700 }}>
          {lines.map((line, index) => <div key={index} style={{ display: "flex" }}>{line}</div>)}
        </div>
        <div style={{ display: "flex", borderTop: "1px solid #bdc5c5", paddingTop: 28, fontFamily: "serif", fontSize: 38, fontWeight: 700 }}>The Press</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", width: 336, padding: "103px 46px 57px", background: "#3c7f95", color: "#e6f0f3" }}>
        <div style={{ display: "flex", fontSize: 32, letterSpacing: 4 }}>{month}</div>
        <div style={{ display: "flex", marginTop: 26, fontSize: 165, fontWeight: 700, letterSpacing: -10, lineHeight: 1.1, color: "#fff" }}>{day}</div>
        <div style={{ display: "flex", marginTop: 31, paddingTop: 30, borderTop: "1px solid #a5c1cb", fontSize: 32, letterSpacing: 2 }}>{year}</div>
        <div style={{ display: "flex", marginTop: "auto", fontSize: 25, letterSpacing: 1 }}>{validDate ? rawDate.slice(5).replace("-", "/") : ""}</div>
      </div>
    </div>,
    { width: 1200, height: 630, headers: { "Cache-Control": "public, max-age=86400, s-maxage=86400" } },
  );
}
