import { describe, expect, it } from "vitest";
import { TmsClient } from "../src/tms/tms-client.js";

describe("TMS pagination", () => {
  it("reads pages until next_page is null", async () => {
    const urls: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("page=1")) {
        return new Response(JSON.stringify({ data: [{ awb: "A" }], next_page: 2 }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: [{ awb: "B" }], next_page: null }), { status: 200 });
    };
    const client = new TmsClient({ baseUrl: "https://sandbox.example.test", apiKey: "key", fetchFn });

    const events = await client.listOpenNdrs();

    expect(events.map((event) => event.awb)).toEqual(["A", "B"]);
    expect(urls).toHaveLength(2);
  });
});
