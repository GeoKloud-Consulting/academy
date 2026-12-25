
export interface SafeFetchSource {
    name: string;
    discovery_url: string;
    allowed_domains: string[];
}

export interface SafeFetchResult {
    ok: boolean;
    url: string;
    status: number;
    contentType: string;
    content: string;
    error?: string;
}

const MAX_REDIRECTS = 5;
const MAX_CONTENT_BYTES = 1_000_000;
const REQUEST_TIMEOUT_MS = 15_000;
const USER_AGENT = "GeoKloudOpportunitiesBot/1.0";

function isAllowedHost(
    hostname: string,
    allowedDomains: string[]
): boolean {
    const host = hostname.toLowerCase();

    return allowedDomains.some((domain) => {
        const allowed = domain.toLowerCase().trim();

        return allowed.length > 0 &&
            (host === allowed || host.endsWith(`.${allowed}`));
    });
}

function isPublicHttpUrl(value: string): URL | null {
    try {
        const url = new URL(value);

        if (url.protocol !== "https:" && url.protocol !== "http:") {
            return null;
        }

        if (
            url.username ||
            url.password ||
            url.hostname === "localhost" ||
            url.hostname.endsWith(".localhost") ||
            url.hostname.endsWith(".local")
        ) {
            return null;
        }

        return url;
    } catch {
        return null;
    }
}

async function fetchRobotsTxt(
    origin: string
): Promise<string | null> {
    try {
        const controller = new AbortController();
        const timeout = setTimeout(
            () => controller.abort(),
            REQUEST_TIMEOUT_MS
        );

        try {
            const response = await fetch(
                new URL("/robots.txt", origin),
                {
                    method: "GET",
                    redirect: "error",
                    signal: controller.signal,
                    headers: {
                        "User-Agent": USER_AGENT
                    }
                }
            );

            if (response.status === 404) {
                return "";
            }

            if (!response.ok) {
                return null;
            }

            const text = await response.text();

            if (new TextEncoder().encode(text).length > 100_000) {
                return null;
            }

            return text;
        } finally {
            clearTimeout(timeout);
        }
    } catch {
        return null;
    }
}

function isAllowedByRobots(
    robotsText: string,
    pathname: string
): boolean {
    const lines = robotsText.split(/\r?\n/);

    let applies = false;
    let hasRules = false;
    const rules: Array<{ allow: boolean; path: string }> = [];

    for (const rawLine of lines) {
        const line = rawLine.split("#")[0].trim();

        if (!line) continue;

        const separator = line.indexOf(":");

        if (separator === -1) continue;

        const directive = line.slice(0, separator).trim().toLowerCase();
        const value = line.slice(separator + 1).trim();

        if (directive === "user-agent") {
            if (hasRules) {
                break;
            }

            applies = value === "*" ||
                value.toLowerCase() === "geokloudopportunitiesbot";
        } else if (
            applies &&
            (directive === "allow" || directive === "disallow")
        ) {
            if (value) {
                rules.push({
                    allow: directive === "allow",
                    path: value
                });
                hasRules = true;
            }
        }
    }

    let bestRule: { allow: boolean; path: string } | null = null;

    for (const rule of rules) {
        if (!pathname.startsWith(rule.path)) continue;

        if (
            !bestRule ||
            rule.path.length > bestRule.path.length ||
            (
                rule.path.length === bestRule.path.length &&
                rule.allow
            )
        ) {
            bestRule = rule;
        }
    }

    return !bestRule || bestRule.allow;
}

export async function safeFetchSource(
    source: SafeFetchSource
): Promise<SafeFetchResult> {
    const initialUrl = isPublicHttpUrl(source.discovery_url);

    if (!initialUrl) {
        return {
            ok: false,
            url: source.discovery_url,
            status: 0,
            contentType: "",
            content: "",
            error: "Invalid or unsupported source URL."
        };
    }

    if (!isAllowedHost(initialUrl.hostname, source.allowed_domains)) {
        return {
            ok: false,
            url: source.discovery_url,
            status: 0,
            contentType: "",
            content: "",
            error: "Source host is not in its approved domain list."
        };
    }

    let currentUrl = initialUrl;

    for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
        if (!isAllowedHost(currentUrl.hostname, source.allowed_domains)) {
            return {
                ok: false,
                url: currentUrl.toString(),
                status: 0,
                contentType: "",
                content: "",
                error: "Redirect target is outside the approved domains."
            };
        }

        const robotsText = await fetchRobotsTxt(currentUrl.origin);

        if (robotsText === null) {
            return {
                ok: false,
                url: currentUrl.toString(),
                status: 0,
                contentType: "",
                content: "",
                error: "Could not verify robots.txt; fetch stopped."
            };
        }

        if (!isAllowedByRobots(robotsText, currentUrl.pathname)) {
            return {
                ok: false,
                url: currentUrl.toString(),
                status: 0,
                contentType: "",
                content: "",
                error: "Robots.txt disallows this path."
            };
        }

        const controller = new AbortController();
        const timeout = setTimeout(
            () => controller.abort(),
            REQUEST_TIMEOUT_MS
        );

        try {
            const response = await fetch(currentUrl, {
                method: "GET",
                redirect: "manual",
                signal: controller.signal,
                headers: {
                    "User-Agent": USER_AGENT,
                    "Accept": "text/html,application/xhtml+xml"
                }
            });

            if (
                response.status >= 300 &&
                response.status < 400
            ) {
                const location = response.headers.get("location");

                if (!location || redirect === MAX_REDIRECTS) {
                    return {
                        ok: false,
                        url: currentUrl.toString(),
                        status: response.status,
                        contentType: "",
                        content: "",
                        error: "Redirect limit reached or redirect location missing."
                    };
                }

                const nextUrl = isPublicHttpUrl(
                    new URL(location, currentUrl).toString()
                );

                if (!nextUrl) {
                    return {
                        ok: false,
                        url: currentUrl.toString(),
                        status: response.status,
                        contentType: "",
                        content: "",
                        error: "Invalid redirect target."
                    };
                }

                currentUrl = nextUrl;
                continue;
            }

            const contentType =
                response.headers.get("content-type") || "";

            if (!response.ok) {
                return {
                    ok: false,
                    url: currentUrl.toString(),
                    status: response.status,
                    contentType,
                    content: "",
                    error: `Source returned HTTP ${response.status}.`
                };
            }

            if (!contentType.toLowerCase().includes("text/html") &&
                !contentType.toLowerCase().includes("application/xhtml+xml")) {
                return {
                    ok: false,
                    url: currentUrl.toString(),
                    status: response.status,
                    contentType,
                    content: "",
                    error: "Source did not return an HTML page."
                };
            }

            const declaredLength = Number(
                response.headers.get("content-length") || 0
            );

            if (declaredLength > MAX_CONTENT_BYTES) {
                return {
                    ok: false,
                    url: currentUrl.toString(),
                    status: response.status,
                    contentType,
                    content: "",
                    error: "Source page exceeds the content-size limit."
                };
            }

            if (!response.body) {
                return {
                    ok: false,
                    url: currentUrl.toString(),
                    status: response.status,
                    contentType,
                    content: "",
                    error: "Source returned an empty response body."
                };
            }

            const reader = response.body.getReader();
            const chunks: Uint8Array[] = [];
            let totalBytes = 0;

            while (true) {
                const { done, value } = await reader.read();

                if (done) break;

                totalBytes += value.byteLength;

                if (totalBytes > MAX_CONTENT_BYTES) {
                    await reader.cancel();

                    return {
                        ok: false,
                        url: currentUrl.toString(),
                        status: response.status,
                        contentType,
                        content: "",
                        error: "Source page exceeded the content-size limit."
                    };
                }

                chunks.push(value);
            }

            const combined = new Uint8Array(totalBytes);
            let offset = 0;

            for (const chunk of chunks) {
                combined.set(chunk, offset);
                offset += chunk.length;
            }

            return {
                ok: true,
                url: currentUrl.toString(),
                status: response.status,
                contentType,
                content: new TextDecoder().decode(combined)
            };
        } catch (error) {
            return {
                ok: false,
                url: currentUrl.toString(),
                status: 0,
                contentType: "",
                content: "",
                error: error instanceof Error
                    ? error.message
                    : "Source fetch failed."
            };
        } finally {
            clearTimeout(timeout);
        }
    }

    return {
        ok: false,
        url: currentUrl.toString(),
        status: 0,
        contentType: "",
        content: "",
        error: "Unexpected redirect handling failure."
    };
}
