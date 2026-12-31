/* Alumni Wall directory data.
   Add profiles only after the alumni member has approved the information shown publicly.
   Fields: name, cohort, role, location, skills[], linkedin, website.
*/
window.GK_ALUMNI = [];

(function () {
  const people = Array.isArray(window.GK_ALUMNI) ? window.GK_ALUMNI : [];
  const grid = document.getElementById("alumni-grid");
  const empty = document.getElementById("alumni-empty");
  const search = document.getElementById("alumni-search");
  const cohort = document.getElementById("cohort-filter");
  const count = document.getElementById("alumni-count");
  if (!grid || !empty || !search || !cohort || !count) return;

  [...new Set(people.map(person => person.cohort).filter(Boolean))]
    .sort()
    .forEach(value => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      cohort.appendChild(option);
    });

  function safeUrl(value) {
    try {
      const url = new URL(value);
      return ["https:", "http:"].includes(url.protocol) ? url.href : "";
    } catch (_) { return ""; }
  }

  function render() {
    const term = search.value.trim().toLowerCase();
    const selectedCohort = cohort.value;
    const filtered = people.filter(person => {
      const haystack = [person.name, person.cohort, person.role, person.location, ...(person.skills || [])]
        .filter(Boolean).join(" ").toLowerCase();
      return (!term || haystack.includes(term)) && (!selectedCohort || person.cohort === selectedCohort);
    });

    grid.replaceChildren();
    count.textContent = people.length
      ? `Showing ${filtered.length} of ${people.length} alumni`
      : "Alumni profiles will appear here as they are approved.";

    empty.hidden = people.length > 0;
    grid.hidden = people.length === 0;
    if (people.length && !filtered.length) {
      empty.hidden = false;
      empty.querySelector("h2").textContent = "No matching alumni found.";
      empty.querySelector("p").textContent = "Try another name, skill, role or cohort filter.";
      return;
    }
    if (people.length) {
      empty.querySelector("h2").textContent = "Our alumni directory is taking shape.";
      empty.querySelector("p").textContent = "We are preparing profiles with alumni who have chosen to be featured. Check back as the wall grows.";
    }

    filtered.forEach(person => {
      const card = document.createElement("article");
      card.className = "alumni-card";
      const initials = (person.name || "GK").split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
      const avatar = document.createElement("div");
      avatar.className = "alumni-avatar";
      avatar.setAttribute("aria-hidden", "true");
      avatar.textContent = initials;
      const body = document.createElement("div");
      body.style.minWidth = "0";
      const heading = document.createElement("h2");
      heading.textContent = person.name || "GeoKloud Alumni";
      body.appendChild(heading);
      if (person.cohort) {
        const meta = document.createElement("div");
        meta.className = "alumni-meta";
        meta.textContent = person.cohort;
        body.appendChild(meta);
      }
      [person.role, person.location].filter(Boolean).forEach(value => {
        const line = document.createElement("p");
        line.textContent = value;
        body.appendChild(line);
      });
      if (Array.isArray(person.skills) && person.skills.length) {
        const tags = document.createElement("div");
        tags.className = "alumni-tags";
        person.skills.forEach(skill => {
          const tag = document.createElement("span");
          tag.textContent = skill;
          tags.appendChild(tag);
        });
        body.appendChild(tags);
      }
      const links = document.createElement("div");
      links.className = "alumni-links";
      [["LinkedIn", person.linkedin], ["Website", person.website]].forEach(([label, value]) => {
        const href = safeUrl(value);
        if (!href) return;
        const link = document.createElement("a");
        link.href = href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = label;
        links.appendChild(link);
      });
      if (links.childElementCount) body.appendChild(links);
      card.append(avatar, body);
      grid.appendChild(card);
    });
  }
  search.addEventListener("input", render);
  cohort.addEventListener("change", render);
  render();
})();