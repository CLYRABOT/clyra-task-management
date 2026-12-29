import { describe, expect, it } from "vitest";
import { parseUserAgent } from "../../user-agent.ts";

describe("parseUserAgent", () => {
  it("labels common browsers and systems", () => {
    expect(
      parseUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      ).label,
    ).toBe("Chrome on macOS");
    expect(
      parseUserAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      ).label,
    ).toBe("Edge on Windows");
    expect(
      parseUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
      ).label,
    ).toBe("Safari on iOS");
    expect(
      parseUserAgent("Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0")
        .label,
    ).toBe("Firefox on Linux");
  });

  it("copes with missing or odd agents", () => {
    expect(parseUserAgent(null).label).toBe("Unknown device");
    expect(parseUserAgent("curl/8.4.0").label).toBe("Unknown device");
  });
});
