
from pathlib import Path
from urllib.parse import urlparse, unquote
from html.parser import HTMLParser
import csv

ROOT = Path(__file__).resolve().parent
SKIP_FILES = {"index.backup.html"}
LOCAL_HOSTS = {
    "geokloudconsulting.com",
    "www.geokloudconsulting.com",
    "academy.geokloudconsulting.com",
}

class PageParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.links = []
        self.images = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)

        if attrs.get("id"):
            self.ids.add(attrs["id"])

        if tag == "a" and attrs.get("href") is not None:
            self.links.append(attrs["href"].strip())

        if tag in ("img", "source"):
            src = attrs.get("src", "").strip()
            if src:
                self.images.append(src)

            srcset = attrs.get("srcset", "").strip()
            if srcset:
                for item in srcset.split(","):
                    url = item.strip().split()[0]
                    if url:
                        self.images.append(url)


def parse_page(path):
    parser = PageParser()
    try:
        parser.feed(path.read_text(encoding="utf-8", errors="replace"))
    except Exception as error:
        print(f"Could not parse {path}: {error}")
    return parser


def is_external_or_special(url):
    parsed = urlparse(url)

    if parsed.scheme in ("mailto", "tel", "javascript", "data", "blob"):
        return True

    if parsed.netloc and parsed.hostname not in LOCAL_HOSTS:
        return True

    return False


def resolve_local_path(url, source_page):
    parsed = urlparse(url)
    path_text = unquote(parsed.path)

    if not path_text:
        return source_page

    if path_text.startswith("/"):
        target = ROOT / path_text.lstrip("/")
    else:
        target = source_page.parent / path_text

    target = target.resolve()

    try:
        target.relative_to(ROOT)
    except ValueError:
        return None

    return target


def find_existing_target(target):
    if target is None:
        return None

    candidates = [target]

    if target.suffix == "":
        candidates.extend([
            target / "index.html",
            target.with_suffix(".html"),
        ])

    for candidate in candidates:
        if candidate.is_file():
            return candidate

    return None


def load_page_ids(path, cache):
    if path not in cache:
        cache[path] = parse_page(path).ids
    return cache[path]


def main():
    html_files = [
        path for path in ROOT.rglob("*.html")
        if path.name.lower() not in SKIP_FILES
        and "node_modules" not in path.parts
    ]

    page_cache = {}
    broken_links = []
    broken_images = []

    for page in html_files:
        parser = parse_page(page)
        page_cache[page.resolve()] = parser.ids

    for page in html_files:
        page = page.resolve()
        parser = parse_page(page)
        relative_page = page.relative_to(ROOT)

        for url in parser.links:
            if not url or is_external_or_special(url):
                continue

            # Ignore intentional JavaScript placeholders.
            if url == "#":
                continue

            parsed = urlparse(url)
            target = resolve_local_path(url, page)

            if target is None:
                broken_links.append({
                    "Page": str(relative_page),
                    "Broken Link": url,
                    "Reason": "Path points outside website root",
                })
                continue

            existing = find_existing_target(target)

            if existing is None:
                broken_links.append({
                    "Page": str(relative_page),
                    "Broken Link": url,
                    "Reason": "Target file or page does not exist",
                })
                continue

            # Validate fragments on HTML pages.
            if parsed.fragment and existing.suffix.lower() == ".html":
                fragment = unquote(parsed.fragment)
                ids = load_page_ids(existing.resolve(), page_cache)

                if fragment not in ids:
                    broken_links.append({
                        "Page": str(relative_page),
                        "Broken Link": url,
                        "Reason": f"Fragment #{fragment} not found",
                    })

        for url in parser.images:
            if not url or is_external_or_special(url):
                continue

            target = resolve_local_path(url, page)
            if target is None or not target.is_file():
                broken_images.append({
                    "Page": str(relative_page),
                    "Missing Image": url,
                })

    with open(ROOT / "broken-links.csv", "w", newline="", encoding="utf-8-sig") as file:
        writer = csv.DictWriter(
            file,
            fieldnames=["Page", "Broken Link", "Reason"]
        )
        writer.writeheader()
        writer.writerows(broken_links)

    with open(ROOT / "broken-images.csv", "w", newline="", encoding="utf-8-sig") as file:
        writer = csv.DictWriter(
            file,
            fieldnames=["Page", "Missing Image"]
        )
        writer.writeheader()
        writer.writerows(broken_images)

    print("\n========== AUDIT RESULTS ==========")
    print(f"HTML pages scanned: {len(html_files)}")
    print(f"Potential broken internal links: {len(broken_links)}")
    print(f"Potential missing local images: {len(broken_images)}")
    print("\nReports saved:")
    print("  broken-links.csv")
    print("  broken-images.csv")


if __name__ == "__main__":
    main()
