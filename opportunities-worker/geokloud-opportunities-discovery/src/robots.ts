
type RobotsRule = {
    type: "allow" | "disallow";
    path: string;
};

type RobotsGroup = {
    agents: string[];
    rules: RobotsRule[];
};

function matchesRobotsPath(rulePath: string, requestPath: string): boolean {
    if (!rulePath) return false;

    const anchored = rulePath.endsWith("$");
    const pattern = anchored ? rulePath.slice(0, -1) : rulePath;

    const escaped = pattern
        .split("*")
        .map(part => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*");

    try {
        return new RegExp(`^${escaped}${anchored ? "$" : ""}`).test(requestPath);
    } catch {
        return false;
    }
}

export async function checkRobotsTxt(
    targetUrl: URL,
    fetcher: typeof fetch = fetch,
    timeoutMs = 15_000
): Promise<boolean> {
    const robotsUrl = new URL("/robots.txt", targetUrl.origin);

    try {
        const response = await fetcher(robotsUrl, {
            headers: {
                "User-Agent": "GeoKloudOpportunitiesBot/1.0"
            },
            redirect: "manual",
            signal: AbortSignal.timeout(timeoutMs)
        });

        // RFC 9309: 4xx means robots.txt is unavailable.
        if (response.status >= 400 && response.status < 500) {
            return true;
        }

        // Redirects, server errors and other unsuccessful responses
        // remain blocked under this worker's safety policy.
        if (!response.ok) {
            console.warn(
                `Robots.txt unavailable or unreachable: HTTP ${response.status}`,
                robotsUrl.toString()
            );
            return false;
        }

        const declaredLength = Number(
            response.headers.get("content-length") || 0
        );

        if (declaredLength > 100_000) return false;

        const robotsText = await response.text();

        if (robotsText.length > 100_000) return false;

        const groups: RobotsGroup[] = [];
        let currentGroup: RobotsGroup | null = null;
        let hasRules = false;

        for (const rawLine of robotsText.split(/\r?\n/)) {
            const line = rawLine.split("#")[0].trim();

            if (!line) continue;

            const separator = line.indexOf(":");
            if (separator === -1) continue;

            const directive = line.slice(0, separator).trim().toLowerCase();
            const value = line.slice(separator + 1).trim();

            if (directive === "user-agent") {
                if (!currentGroup || hasRules) {
                    currentGroup = { agents: [], rules: [] };
                    groups.push(currentGroup);
                    hasRules = false;
                }

                currentGroup.agents.push(value.toLowerCase());
                continue;
            }

            if (
                currentGroup &&
                (directive === "allow" || directive === "disallow")
            ) {
                currentGroup.rules.push({
                    type: directive,
                    path: value
                });

                hasRules = true;
            }
        }

        const botName = "geokloudopportunitiesbot";

        const matchingGroups = groups.filter(group =>
            group.agents.some(agent =>
                agent !== "*" && botName.includes(agent)
            )
        );

        const selectedGroups = matchingGroups.length
            ? matchingGroups
            : groups.filter(group => group.agents.includes("*"));

        const rules = selectedGroups.flatMap(group => group.rules);
        const requestPath = targetUrl.pathname + targetUrl.search;

        const matchingRules = rules
            .filter(rule => rule.path.length > 0)
            .filter(rule => matchesRobotsPath(rule.path, requestPath))
            .sort((a, b) => {
                const specificity = (path: string) =>
                    path.replace(/[*$]/g, "").length;

                return specificity(b.path) - specificity(a.path);
            });

        if (!matchingRules.length) return true;

        const longestSpecificity = matchingRules[0].path
            .replace(/[*$]/g, "").length;

        const longest = matchingRules.filter(
            rule => rule.path.replace(/[*$]/g, "").length === longestSpecificity
        );

        return longest.some(rule => rule.type === "allow");

    } catch (error) {
        console.error("Robots.txt check failed:", error);
        return false;
    }
}
