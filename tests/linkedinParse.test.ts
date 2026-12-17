import { readFileSync } from "fs";
import path from "path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  blockText,
  collectCards,
  degradedFields,
  detectPage,
  findAppliedJobs,
  findCards,
  isAppliedTrackerPage,
  parseAgo,
  parseCard,
  walkAppliedPages,
  readDetail,
  textLines,
  type JobCard,
} from "../src/content/linkedin/parse";

// Classic layout: inline fixtures modeled on LinkedIn's live markup. New layout: a sanitized capture of the live page.

interface CardOptions {
  title?: string;
  company?: string;
  location?: string;
  footer?: string[];
  insight?: string;
  salary?: string;
  verified?: boolean;
}

function classicCard(id: string, o: CardOptions = {}): string {
  const { title = "Full Stack Developer", company = "Acme", location = "Tel Aviv-Yafo, Tel Aviv District, Israel (Hybrid)" } = o;
  const label = o.verified ? `${title} with verification` : title;
  return `<li class="ember-view occludable-update p0 relative scaffold-layout__list-item" data-occludable-job-id="${id}">
    <div class="job-card-container relative job-card-list" data-job-id="${id}">
      <div class="artdeco-entity-lockup">
        <div class="artdeco-entity-lockup__image"><img alt="${company} logo"></div>
        <div class="artdeco-entity-lockup__content">
          <div class="artdeco-entity-lockup__title">
            <a class="job-card-container__link job-card-list__title--link" href="/jobs/view/${id}/?trk=x" aria-label="${label}">
              <span aria-hidden="true"><strong>${title}</strong></span>
              <span class="visually-hidden">${label}</span>
            </a>
          </div>
          <div class="artdeco-entity-lockup__subtitle"><span class="xYzHashed">${company}</span></div>
          <div class="artdeco-entity-lockup__caption">
            <ul class="job-card-container__metadata-wrapper"><li><span dir="ltr">${location}</span></li></ul>
          </div>
          ${o.salary ? `<div class="artdeco-entity-lockup__metadata"><ul><li><span>${o.salary}</span></li></ul></div>` : ""}
        </div>
      </div>
      ${o.insight ? `<div class="job-card-list__insight"><span>${o.insight}</span></div>` : ""}
      <ul class="job-card-list__footer-wrapper job-card-container__footer-wrapper">
        ${(o.footer ?? []).map((item) => `<li class="job-card-container__footer-item">${item}</li>`).join("")}
      </ul>
      <button aria-label="Dismiss ${title} job"><span>Dismiss</span></button>
    </div>
  </li>`;
}

const occluded = (id: string) => `<li class="occludable-update" data-occludable-job-id="${id}"></li>`;
const list = (...items: string[]) => `<div class="scaffold-layout__list"><ul>${items.join("")}</ul></div>`;

const fixture = (name: string) => readFileSync(path.join(__dirname, "fixtures", "linkedin", name), "utf-8");
const NEW_LAYOUT = fixture("search-results.html");
const CLASSIC_DETAIL = fixture("classic-detail.html");

const url = (path: string) => new URL(`https://www.linkedin.com${path}`);
const SEARCH = url("/jobs/search/?keywords=react");
const SEARCH_RESULTS = url("/jobs/search-results/?keywords=react");

function hostOf(id: string): Element {
  const host = document.querySelector(`[data-occludable-job-id="${id}"]`);
  if (!host) throw new Error(`fixture has no card ${id}`);
  return host;
}

const card = (id: string, o?: CardOptions) => {
  document.body.innerHTML = list(classicCard(id, o));
  return parseCard(hostOf(id), id);
};

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("detectPage", () => {
  it("recognizes the four job page types", () => {
    expect(detectPage(url("/jobs/search/?keywords=x&currentJobId=1"))).toBe("search");
    expect(detectPage(url("/jobs/search"))).toBe("search");
    expect(detectPage(url("/jobs/search-results/?keywords=x"))).toBe("searchResults");
    expect(detectPage(url("/jobs/collections/recommended/?currentJobId=1"))).toBe("collections");
    expect(detectPage(url("/jobs/view/4012345678/"))).toBe("view");
  });

  it("returns null on every other LinkedIn page", () => {
    for (const path of ["/feed/", "/jobs/", "/jobs/tracker/", "/jobs/searchable/", "/jobs/view/", "/in/someone/"]) {
      expect(detectPage(url(path)), path).toBeNull();
    }
  });
});

describe("textLines", () => {
  it("returns visible text in order, skipping screen-reader copies and button labels", () => {
    document.body.innerHTML = `<div id="x"><b>One</b> <span class="visually-hidden">One again</span>
      <i>Two</i><button>Dismiss</button><i>Two</i><span>  Three   words </span></div>`;
    expect(textLines(document.getElementById("x")!)).toEqual(["One", "Two", "Three words"]);
  });

  it("keeps the text when the element itself sits inside a button", () => {
    document.body.innerHTML = `<button><div id="x"><span>Inside</span></div></button>`;
    expect(textLines(document.getElementById("x")!)).toEqual(["Inside"]);
  });
});

describe("parseCard: classic layout", () => {
  it("reads title, company, location and workplace", () => {
    expect(card("1")).toMatchObject({
      jobId: "1",
      title: "Full Stack Developer",
      company: "Acme",
      location: "Tel Aviv-Yafo, Tel Aviv District, Israel (Hybrid)",
      workplace: "hybrid",
      promoted: false,
      viewed: false,
      applied: false,
      easyApply: false,
      reposted: false,
      verified: false,
    });
  });

  it("does not repeat the screen-reader title or pick up button labels", () => {
    expect(card("1", { verified: true })?.title).toBe("Full Stack Developer");
  });

  it("reads the footer flags, posted time, insight, salary and verification", () => {
    const parsed = card("1", {
      footer: ["Viewed", "<span>Promoted</span>", "<time datetime='2026-10-01'>1 week ago</time>", "<svg></svg><span>Easy Apply</span>"],
      insight: "Actively reviewing applicants",
      salary: "₪20K/month - ₪25K/month",
      verified: true,
    });
    expect(parsed).toMatchObject({
      viewed: true,
      promoted: true,
      easyApply: true,
      postedText: "1 week ago",
      reposted: false,
      insight: "Actively reviewing applicants",
      salaryText: "₪20K/month - ₪25K/month",
      verified: true,
    });
  });

  it("reads the classic alumni insight", () => {
    expect(card("1", { insight: "1 school alum works here" })?.insight).toBe("1 school alum works here");
  });

  it("detects reposts, whole or split across elements", () => {
    expect(card("1", { footer: ["<time>Reposted 2 days ago</time>"] })).toMatchObject({
      reposted: true,
      postedText: "Reposted 2 days ago",
    });
    expect(card("1", { footer: ["<span>Reposted</span> <time>3 hours ago</time>"] })).toMatchObject({
      reposted: true,
      postedText: "3 hours ago",
    });
  });

  it("reads Applied and the other workplace types", () => {
    expect(card("1", { footer: ["Applied"] })?.applied).toBe(true);
    expect(card("1", { location: "Haifa, Israel (On-site)" })?.workplace).toBe("onsite");
    expect(card("1", { location: "Israel (Remote)" })?.workplace).toBe("remote");
    expect(card("1", { location: "Israel" })?.workplace).toBeUndefined();
  });

  it("does not take a title containing 'Remote' or 'Applied' for a flag", () => {
    expect(card("1", { title: "Remote Applied Scientist" })).toMatchObject({ workplace: "hybrid", applied: false });
  });

  it("returns null for a list item LinkedIn hasn't rendered yet", () => {
    document.body.innerHTML = list(occluded("9"));
    expect(parseCard(hostOf("9"), "9")).toBeNull();
  });

  it("falls back to text order when the class hooks are gone", () => {
    document.body.innerHTML = `<li data-occludable-job-id="5"><div class="_x"><a href="/jobs/view/5/"><span>Web Developer</span></a>
      <div class="_y">Initech</div><div class="_z">Ramat Gan, Israel (Hybrid)</div><span>Easy Apply</span></div></li>`;
    expect(parseCard(hostOf("5"), "5")).toMatchObject({
      title: "Web Developer",
      company: "Initech",
      location: "Ramat Gan, Israel (Hybrid)",
      workplace: "hybrid",
      easyApply: true,
    });
  });
});

describe("findCards", () => {
  it("finds one host per classic card, preferring the <li>, including occluded ones", () => {
    document.body.innerHTML = list(classicCard("1"), classicCard("2"), occluded("3"));
    const cards = findCards(document);
    expect([...cards.values()]).toEqual(["1", "2", "3"]);
    expect([...cards.keys()].every((host) => host.tagName === "LI")).toBe(true);
  });

  it("finds bare cards outside a list (similar jobs on a job page)", () => {
    document.body.innerHTML = `<section><div class="job-card-container" data-job-id="7">x</div></section>`;
    expect([...findCards(document).values()]).toEqual(["7"]);
  });

  it("finds new-layout cards by componentkey, one per job, on the outer element", () => {
    document.body.innerHTML = NEW_LAYOUT;
    const cards = findCards(document);
    expect([...cards.values()]).toEqual(["4473487960", "4436033772", "4471111111", "4472222222", "4473333333", "4474444444"]);
    expect([...cards.keys()].every((host) => host.getAttribute("role") === "button")).toBe(true);
  });

  it("does not take the new layout's detail pane for a card", () => {
    document.body.innerHTML = NEW_LAYOUT;
    const hosts = [...findCards(document).keys()];
    expect(hosts.some((host) => host.querySelector('[componentkey^="JobDetails_"]'))).toBe(false);
  });

  it("parses new-layout cards from text order, with footer flags", () => {
    document.body.innerHTML = NEW_LAYOUT;
    const parsed = collectCards(findCards(document), new Map()).cards;
    expect(parsed.map(({ jobId, title, company, location, workplace }) => ({ jobId, title, company, location, workplace }))).toEqual([
      { jobId: "4473487960", title: "Senior Full Stack Engineer", company: "GreenVibe Technologies LTD", location: "Ramat Gan (On-site)", workplace: "onsite" },
      { jobId: "4436033772", title: "Full Stack Engineer", company: "Astelia", location: "Tel Aviv-Yafo (On-site)", workplace: "onsite" },
      { jobId: "4471111111", title: "Full Stack Engineer", company: "Linx Security", location: "Tel Aviv-Yafo (Hybrid)", workplace: "hybrid" },
      { jobId: "4472222222", title: "Full Stack Engineer", company: "Gotfriends", location: "Tel Aviv District, Israel (Hybrid)", workplace: "hybrid" },
      { jobId: "4473333333", title: "Full Stack Developer", company: "SOURCIX", location: "Tel Aviv-Yafo", workplace: undefined },
      { jobId: "4474444444", title: "AI Fullstack Developer", company: "Travel Booster by Galor", location: "Tel Aviv-Yafo (On-site)", workplace: "onsite" },
    ]);
    expect(parsed[0]).toMatchObject({ viewed: true, applied: false, easyApply: true, insight: "Actively reviewing applicants" });
    expect(parsed[1]).toMatchObject({ viewed: false, applied: true, easyApply: true });
    expect(parsed[2]).toMatchObject({ viewed: false, applied: false, insight: "2 connections work here" });
    expect(parsed[3]).toMatchObject({ postedText: "2 days ago", reposted: false });
    expect(parsed[4]).toMatchObject({ viewed: true, easyApply: false });
    expect(parsed[5]).toMatchObject({ postedText: "5 months ago", insight: "2 school alumni work here" });
    expect(degradedFields(parsed)).toEqual([]);
  });
});

describe("collectCards", () => {
  it("parses each job once and skips unrendered cards", () => {
    document.body.innerHTML = list(classicCard("1"), classicCard("2"), occluded("3"));
    const cache = new Map<string, JobCard>();

    const first = collectCards(findCards(document), cache);
    expect(first.fresh.map((c) => c.jobId)).toEqual(["1", "2"]);
    expect(first.cards).toHaveLength(2);

    const second = collectCards(findCards(document), cache);
    expect(second.fresh).toEqual([]);
    expect(second.cards.map((c) => c.jobId)).toEqual(["1", "2"]);
  });

  it("re-reads a recycled node by its job id from the cache", () => {
    const cache = new Map<string, JobCard>();
    document.body.innerHTML = list(classicCard("1", { title: "Frontend Developer" }));
    collectCards(findCards(document), cache);
    document.body.innerHTML = list(classicCard("1", { title: "Changed" }));
    expect(collectCards(findCards(document), cache).cards[0].title).toBe("Frontend Developer");
  });

  it("does not cache a card that is missing its title or company, so it is read again", () => {
    const cache = new Map<string, JobCard>();
    document.body.innerHTML = list(classicCard("1", { company: "" }));
    expect(collectCards(findCards(document), cache).fresh).toEqual([]);
    expect(cache.size).toBe(0);
  });
});

describe("blockText", () => {
  it("puts each paragraph, list item and line break on its own line, and skips buttons", () => {
    document.body.innerHTML = `<div id="x"><h2>About</h2><div><p>One  <b>bold</b></p><p><br></p><ul><li>• Two</li><li>Three</li></ul>
      <p>Four<br>Five</p>Six<button>See more</button></div></div>`;
    expect(blockText(document.getElementById("x")!).split("\n")).toEqual(["About", "One bold", "• Two", "Three", "Four", "Five", "Six"]);
  });
});

describe("readDetail", () => {
  it("reads the new layout's description with the job id from its componentkey", () => {
    document.body.innerHTML = NEW_LAYOUT;
    const detail = readDetail(document, url("/jobs/search-results/?currentJobId=999&keywords=x"));
    expect(detail?.jobId).toBe("4473487960");
    expect(detail?.applicantsText).toBe("28 applicants");
    expect(detail?.descriptionText.split("\n")).toEqual([
      "About the job",
      "Synthetic fixture text: we build sensing products for the construction industry.",
      "We are looking for an independent Full-Stack Developer to own our web application end to end.",
      "Requirements:",
      "4+ years of experience in full stack development",
      "Experience with React and Node.js",
      "AWS experience – an advantage",
      "Requirements added by the job poster",
      "• 4+ years of work experience with Amazon Web Services (AWS)",
    ]);
  });

  it("waits while the new layout's description is still loading", () => {
    document.body.innerHTML = `<div componentkey="JobDetails_AboutTheJob_123"><div><div></div></div></div>`;
    expect(readDetail(document, url("/jobs/search-results/"))).toBeNull();
  });

  it("reads the classic pane when its title links to the job in the URL", () => {
    document.body.innerHTML = CLASSIC_DETAIL;
    const detail = readDetail(document, url("/jobs/search/?currentJobId=4477122203&keywords=x"));
    expect(detail).toMatchObject({ jobId: "4477122203", applicantsText: "Over 100 applicants" });
    expect(detail?.descriptionText.split("\n")).toEqual([
      "About the job",
      "We build trading infrastructure.",
      "Requirements:",
      "3+ years of experience with Java",
      "Experience with Docker",
      "Python – an advantage",
      "Kubernetes - a plus",
    ]);
  });

  it("ignores a classic pane that still shows the previous job", () => {
    document.body.innerHTML = CLASSIC_DETAIL;
    expect(readDetail(document, url("/jobs/search/?currentJobId=4477122204"))).toBeNull();
    expect(readDetail(document, url("/jobs/search/"))).toBeNull();
  });

  it("trusts the job id of a /jobs/view/ page", () => {
    document.body.innerHTML = `<main><div id="job-details"><p>Build things.</p></div></main>`;
    expect(readDetail(document, url("/jobs/view/555/"))).toMatchObject({ jobId: "555", descriptionText: "Build things." });
  });

  it("skips a job already read", () => {
    document.body.innerHTML = NEW_LAYOUT;
    expect(readDetail(document, url("/jobs/search-results/"), (id) => id === "4473487960")).toBeNull();
  });
});

describe("degradedFields", () => {
  const make = (n: number, missing: Partial<JobCard>, broken: number): JobCard[] =>
    Array.from({ length: n }, (_, i) => ({
      jobId: String(i),
      title: "T",
      company: "C",
      location: "L",
      promoted: false,
      viewed: false,
      applied: false,
      easyApply: false,
      reposted: false,
      verified: false,
      ...(i < broken ? missing : {}),
    }));

  it("flags a field missing on more than half the cards", () => {
    expect(degradedFields(make(10, { company: "" }, 6))).toEqual(["company"]);
    expect(degradedFields(make(10, { company: "" }, 5))).toEqual([]);
  });

  it("needs a few cards before judging", () => {
    expect(degradedFields(make(4, { title: "", location: "" }, 4))).toEqual([]);
    expect(degradedFields(make(5, { title: "", location: "" }, 5))).toEqual(["title", "location"]);
  });
});

describe("LinkedIn's applied-jobs tracker page", () => {
  const NOW = 1_000_000_000_000;
  const HOUR = 3600e3;
  const DAY = 24 * HOUR;

  it("detects only the applied stage of /jobs-tracker/", () => {
    expect(isAppliedTrackerPage(new URL("https://www.linkedin.com/jobs-tracker/?stage=applied"))).toBe(true);
    expect(isAppliedTrackerPage(new URL("https://www.linkedin.com/jobs-tracker/?stage=saved"))).toBe(false);
    expect(isAppliedTrackerPage(new URL("https://www.linkedin.com/jobs-tracker/"))).toBe(false);
    expect(isAppliedTrackerPage(new URL("https://www.linkedin.com/jobs/search/?stage=applied"))).toBe(false);
  });

  it.each([
    ["Applied 6h ago", NOW - 6 * HOUR],
    ["Applied 1d ago", NOW - DAY],
    ["Applied 2w ago", NOW - 14 * DAY],
    ["Applied 3mo ago", NOW - 90 * DAY],
    ["Applied 1yr ago", NOW - 365 * DAY],
    ["Applied 5m ago", NOW - 5 * 60e3],
    ["Applied 2 weeks ago", NOW - 14 * DAY],
    ["(Posted 2d ago)", NOW - 2 * DAY],
    ["Applied on company site", null],
  ])("parseAgo(%j)", (text, expected) => {
    expect(parseAgo(text, NOW)).toBe(expected);
  });

  it("pages through the list with Next, and stops when a page doesn't change", async () => {
    const page = (ids: string[], last: boolean) =>
      `<main id="workspace">${ids
        .map((id) => `<div><a href="https://www.linkedin.com/jobs/view/${id}/"><p>Job ${id}</p><p>Acme · Tel Aviv</p><p>Applied 1d ago</p></a></div>`)
        .join("")}<button data-testid="pagination-controls-next-button-${last ? "hidden" : "visible"}">Next</button></main>`;
    document.body.innerHTML = page(["1", "2"], false);
    const pages = [["3", "4"], ["5"]];
    document.body.addEventListener("click", (event) => {
      if (!(event.target as Element).matches('[data-testid="pagination-controls-next-button-visible"]')) return;
      const ids = pages.shift();
      if (ids) document.body.innerHTML = page(ids, pages.length === 0);
    });
    const seen: string[][] = [];
    expect(await walkAppliedPages(document, (jobs) => seen.push(jobs.map((j) => j.jobId)))).toBe(5);
    expect(seen).toEqual([["1", "2"], ["3", "4"], ["5"]]);

    // A Next that leads nowhere ends the walk instead of hanging.
    document.body.innerHTML = page(["9"], false);
    expect(await walkAppliedPages(document, () => undefined, 200)).toBe(1);
  });

  it("reads job id, title, company and applied time from each card link", () => {
    const card = (id: string, title: string, companyLine: string, applied?: string) =>
      `<div><div><button aria-label="Overflow menu"></button></div><div>
        <a href="https://www.linkedin.com/jobs/view/${id}/" target="_blank" componentkey="x"><div><figure></figure><div>
          <p>${title}</p><p>${companyLine}</p><div>${applied ? `<p>${applied}</p>` : ""}<p>(Posted 2d ago)</p></div>
        </div></div></a></div><div><p>Notes</p><a href="https://www.linkedin.com/jobs-tracker/?stage=applied">Add note</a></div></div>`;
    document.body.innerHTML = `<main id="workspace">${card("4477054839", "Full Stack Engineer", "afik smart transportation · Rosh HaAyin (On-site)", "Applied 6h ago")}${card(
      "4475396454",
      "Backend Engineer",
      "מרטנס | Mertens – מקבוצת מלם תים · Center District, Israel (On-site)"
    )}</main>`;
    expect(findAppliedJobs(document, NOW)).toEqual([
      { jobId: "4477054839", title: "Full Stack Engineer", company: "afik smart transportation", appliedAt: NOW - 6 * HOUR },
      { jobId: "4475396454", title: "Backend Engineer", company: "מרטנס | Mertens – מקבוצת מלם תים", appliedAt: NOW },
    ]);
  });
});
