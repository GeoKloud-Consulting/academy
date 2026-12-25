
import { SELF } from "cloudflare:test";
import { describe, it, expect } from "vitest";

describe("GeoKloud Opportunities Discovery Worker", () => {
  it("GET /health returns operational status", async () => {
    const response = await SELF.fetch(
      "http://example.com/health"
    );

    expect(response.status).toBe(200);

    const data = await response.json() as {
      service: string;
      status: string;
      version: string;
    };

    expect(data.service).toBe(
      "GeoKloud Opportunities Discovery"
    );
    expect(data.status).toBe("operational");
    expect(data.version).toBe("2.0.0");
  });

  it("unknown routes return 404", async () => {
    const response = await SELF.fetch(
      "http://example.com/unknown"
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: "Not found"
    });
  });

  it("protected routes reject requests without authentication", async () => {
    const response = await SELF.fetch(
      "http://example.com/db-check"
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "Unauthorized"
    });
  });

  it("protected routes reject incorrect tokens", async () => {
    const response = await SELF.fetch(
      "http://example.com/db-check",
      {
        headers: {
          Authorization: "Bearer invalid-token"
        }
      }
    );

    expect(response.status).toBe(401);
  });

  it("discovery run remains disabled", async () => {
    const response = await SELF.fetch(
      "http://example.com/run",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${"test-secret"}`
        }
      }
    );

    expect([401, 503]).toContain(response.status);
  });
});
