
from pathlib import Path
from urllib.parse import urlparse, urldefrag
from html.parser import HTMLParser
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
from concurrent.futures import ThreadPoolExecutor, as_completed
import csv
import ssl

ROOT = Path(__file__).resolve().parent

SKIP_FILES = {"index.backup.html"}

LOCAL_HOSTS = {
    "geokloudconsulting.com",
    "www.geokloudconsulting.com",
    "academy.geokloudconsulting.com",
}

TIMEOUT = 15
MAX_WORKERS = 8

class LinkParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            attrs = dict(attrs)
            href = attrs.get("href", "").strip()
            if href:
                self.links.append(href)


def get_external_links():
    links = {}

    for page in ROOT.rglob("*.html"):
        if page.name.lower() in SKIP_FILES:
            continue

        try:
            parser = LinkParser()
            parser.feed(
                page.read_text(encoding="utf-8", errors="replace")
            )

            for link in parser.links:
                if link.startswith("//"):
                    link = "https:" + link

                parsed = urlparse(link)

                if parsed.scheme not in ("http", "https"):
                    continue

                if not parsed.netloc:
                    continue

                if parsed.hostname and parsed.hostname.lower() in LOCAL_HOSTS:
                    continue

                clean_url = urldefrag(link)[0]

                if clean_url:
                    links.setdefault(clean_url, set()).add(
                        str(page.relative_to(ROOT))
                    )

        except Exception as error:
            print(f"Could not read {page}: {error}")

    return links


def check_url(url):
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (compatible; GeoKloudLinkAudit/1.0)"
        )
    }

    context = ssl.create_default_context()

    # Try HEAD first to avoid downloading entire pages.
    for method in ("HEAD", "GET"):
        request = Request(
            url,
            headers=headers,
            method=method
        )

        if method == "GET":
            request.add_header("Range", "bytes=0-1023")

        try:
            with urlopen(
                request,
                timeout=TIMEOUT,
                context=context
            ) as response:

                status = response.status
                final_url = response.geturl()

                return {
                    "Status": status,
                    "Final URL": final_url,
                    "Result": (
                        "OK" if status < 400
                        else "HTTP error"
                    )
                }

        except HTTPError as error:
            status = error.code
            final_url = error.geturl()

            # Some websites reject HEAD requests.
            if method == "HEAD" and status in (403, 405, 501):
                continue

            return {
                "Status": status,
                "Final URL": final_url,
                "Result": (
                    "Blocked or rate-limited"
                    if status in (403, 429)
                    else "HTTP error"
                )
            }

        except URLError as error:
            return {
                "Status": "",
                "Final URL": "",
                "Result": f"Connection error: {error.reason}"
            }

        except Exception as error:
            return {
                "Status": "",
                "Final URL": "",
                "Result": f"Error: {error}"
            }

    return {
        "Status": "",
        "Final URL": "",
        "Result": "Could not verify"
    }


def main():
    print("Collecting external links...")

    links = get_external_links()

    print(f"Unique external URLs found: {len(links)}")
    print("Checking URLs. Please wait...\n")

    results = []

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        futures = {
            executor.submit(check_url, url): url
            for url in links
        }

        for future in as_completed(futures):
            url = futures[future]

            try:
                result = future.result()
            except Exception as error:
                result = {
                    "Status": "",
                    "Final URL": "",
                    "Result": f"Audit error: {error}"
                }

            results.append({
                "Page": "; ".join(sorted(links[url])),
                "External URL": url,
                "Status": result["Status"],
                "Final URL": result["Final URL"],
                "Result": result["Result"]
            })

            print(
                f"[{result['Result']}] "
                f"{url}"
            )

    results.sort(key=lambda item: item["External URL"])

    report = ROOT / "external-links-report.csv"

    with open(report, "w", newline="", encoding="utf-8-sig") as file:
        writer = csv.DictWriter(
            file,
            fieldnames=[
                "Page",
                "External URL",
                "Status",
                "Final URL",
                "Result"
            ]
        )
        writer.writeheader()
        writer.writerows(results)

    successful = sum(
        1 for item in results
        if item["Result"] == "OK"
    )

    failed = sum(
        1 for item in results
        if item["Result"] == "HTTP error"
    )

    uncertain = len(results) - successful - failed

    print("\n========== EXTERNAL LINK AUDIT ==========")
    print(f"Unique external links: {len(results)}")
    print(f"Accessible links: {successful}")
    print(f"HTTP errors: {failed}")
    print(f"Unverified / blocked / connection errors: {uncertain}")
    print(f"\nReport saved: {report.name}")


if __name__ == "__main__":
    main()
