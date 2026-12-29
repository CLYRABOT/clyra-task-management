import { describe, expect, it } from "vitest";
import { parseUserAgent } from "../../index.ts";

const chromeOnMac =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const edgeOnWindows =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const safariOnIphone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const firefoxOnLinux = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";

describe("Device labels in the sessions list", () => {
  it("names Chrome on a Mac", () => {
    expect(parseUserAgent(chromeOnMac).label).toBe("Chrome on macOS");
  });

  it("names Edge, not Chrome, on Windows", () => {
    expect(parseUserAgent(edgeOnWindows).label).toBe("Edge on Windows");
  });

  it("names Safari on an iPhone as iOS, not macOS", () => {
    expect(parseUserAgent(safariOnIphone).label).toBe("Safari on iOS");
  });

  it("names Firefox on Linux", () => {
    expect(parseUserAgent(firefoxOnLinux).label).toBe("Firefox on Linux");
  });

  it("shows 'Unknown device' when the session recorded no agent", () => {
    expect(parseUserAgent(null).label).toBe("Unknown device");
  });

  it("shows 'Unknown device' for a client that isn't a browser", () => {
    expect(parseUserAgent("curl/8.4.0").label).toBe("Unknown device");
  });
});
