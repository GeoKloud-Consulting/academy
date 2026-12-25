

import { describe, it, expect } from "vitest";
import { checkRobotsTxt } from "../src/robots";

const targetUrl = new URL("https://example.org/private/page");

function mockFetch(response: Response): typeof fetch {
    return (async () => response) as typeof fetch;
}

describe("Robots.txt compliance", () => {
    it("allows source checking when robots.txt returns 404", async () => {
        const result = await checkRobotsTxt(
            targetUrl,
            mockFetch(new Response(null, { status: 404 }))
        );

        expect(result).toBe(true);
    });

    it("blocks source checking when robots.txt returns 503", async () => {
        const result = await checkRobotsTxt(
            targetUrl,
            mockFetch(new Response(null, { status: 503 }))
        );

        expect(result).toBe(false);
    });

    it("blocks paths explicitly disallowed by robots.txt", async () => {
        const robots = `
User-agent: *
Disallow: /
`;

        const result = await checkRobotsTxt(
            targetUrl,
            mockFetch(new Response(robots, { status: 200 }))
        );

        expect(result).toBe(false);
    });

    it("allows a more specific Allow rule over a broader Disallow rule", async () => {
        const robots = `
User-agent: *
Disallow: /private/
Allow: /private/public/
`;

        const result = await checkRobotsTxt(
            new URL("https://example.org/private/public/page"),
            mockFetch(new Response(robots, { status: 200 }))
        );

        expect(result).toBe(true);
    });

    it("blocks source checking when robots.txt cannot be reached", async () => {
        const failingFetch = (async () => {
            throw new Error("Network unavailable");
        }) as typeof fetch;

        const result = await checkRobotsTxt(targetUrl, failingFetch);

        expect(result).toBe(false);
    });
});
