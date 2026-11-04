import { describe, expect, it } from "vitest";
import { GET } from "../app/api/meeting-recaps/social-image/route";

describe("Meeting Recaps social thumbnails", () => {
  it("renders a shareable 1200 by 630 PNG, including Unicode town names", async () => {
    const response = await GET(new Request("http://localhost:3310/api/meeting-recaps/social-image?town=Caf%C3%A9+%26+Town&date=2026-10-17"));
    expect(response.headers.get("content-type")).toBe("image/png");
    const png = Buffer.from(await response.arrayBuffer());
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
  });
});
