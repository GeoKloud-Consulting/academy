# GeoKloud Academy Website

Static website built with HTML, CSS and vanilla JavaScript.

## Deploying to GitHub Pages

1. Keep the site files at the root of the `academy` repository.
2. Enable GitHub Pages for the intended branch and root folder.
3. The canonical site base used by this build is `https://geokloud-consulting.github.io/academy/`. If the deployment URL changes, update canonical URLs, Open Graph URLs, JSON-LD and `sitemap.xml`.
4. Submit `https://geokloud-consulting.github.io/academy/sitemap.xml` in Google Search Console after deployment.
5. Verify every important page using Search Console URL Inspection.

## Important: robots.txt on a GitHub Pages project site

A project repository can publish `robots.txt` at `/academy/robots.txt`, but search engines normally request the host-level file at `/robots.txt`. This repository alone cannot publish a host-level robots file for `geokloud-consulting.github.io`. If you control the GitHub Pages user/organization site repository, publish the host-level robots file there and include the academy sitemap URL. Do not disallow `/academy/` if the academy should be indexed.

## Dynamic content

`config.js` contains published Google Sheets CSV endpoints used by dynamic pages. Confirm that each sheet remains published to the web and that the expected headers/columns have not changed. Avoid placing private data in published sheets.

## Pre-release QA checklist

- Test navigation on mobile widths and with keyboard-only input.
- Test all Google Sheets-backed pages with network access disabled and enabled.
- Check external application, social, video and partner links.
- Test the partnership enquiry flow and confirm the intended recipient.
- Run Lighthouse (mobile and desktop) and validate Core Web Vitals after deployment.
- Check sitemap submission, canonical selection and indexing in Google Search Console.
