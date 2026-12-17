import { beforeEach, describe, expect, it } from "vitest";
import { __testing, JOB_STATE_ATTR } from "../src/content/linkedinJobs";
import { jobIdFromHref } from "../src/content/linkedin/parse";
import type { JobHistory, JobState } from "../src/utils/jobHistory";
import { DEFAULT_SETTINGS } from "../src/utils/settings";

const { planScan, readBadge, clickedJobId, detectAppliedJob, highlightCss } = __testing;

// Inline fixtures modeled on LinkedIn's live job-search markup.

const LI_CLASS = "occludable-update p0 relative scaffold-layout__list-item";

/** A rendered search-result card. `badge` is LinkedIn's footer job state; `extra` goes inside the card. */
function card(id: string, badge?: "Viewed" | "Applied", extra = ""): string {
  const footer = badge
    ? `<ul class="job-card-container__footer-wrapper">
         <li class="job-card-container__footer-item job-card-container__footer-job-state t-bold"> ${badge} </li>
       </ul>`
    : "";
  return `<li class="${LI_CLASS}" data-occludable-job-id="${id}">
    <div class="job-card-container relative job-card-list" data-job-id="${id}">
      <a class="job-card-list__title--link" href="/jobs/view/${id}/?trk=x"><span>Job ${id}</span></a>
      <div class="artdeco-entity-lockup__subtitle"><span>Acme</span></div>
      ${extra}
      ${footer}
    </div>
  </li>`;
}

/** A list item LinkedIn hasn't rendered yet (outside the viewport): only the id. */
const occluded = (id: string) => `<li class="${LI_CLASS}" data-occludable-job-id="${id}"></li>`;

const list = (...items: string[]) => `<div class="scaffold-layout__list"><ul>${items.join("")}</ul></div>`;

/** Search-results detail pane showing job `id`. */
function detailPane(id: string, applied: boolean): string {
  const apply = applied
    ? `<div class="artdeco-inline-feedback artdeco-inline-feedback--success">Applied 3 minutes ago</div>`
    : `<button class="jobs-apply-button">Easy Apply</button>`;
  return `<div class="scaffold-layout__detail jobs-search__job-details">
    <h1 class="t-24"><a href="/jobs/view/${id}/">Job ${id}</a></h1>
    <div class="jobs-s-apply">${apply}</div>
  </div>`;
}

const HIDE_BUTTON = `<button class="applyw-action-button" aria-label="Hide this job"><span>Hide</span></button>`;

const SEARCH = "https://www.linkedin.com/jobs/search/?keywords=engineer";
const searchWith = (currentJobId: string) => `${SEARCH}&currentJobId=${currentJobId}`;
const viewPage = (path: string) => `https://www.linkedin.com/jobs/view/${path}`;

function viewed(at = 1): JobHistory[string] {
  return { state: "viewed", at };
}
function applied(at = 1): JobHistory[string] {
  return { state: "applied", at };
}

function plan(html: string, url: string, history: JobHistory = {}) {
  document.body.innerHTML = html;
  return planScan(document, new URL(url), history);
}

/** Paints keyed by the host's job id, for assertions that don't care about the element itself. */
function paintsById(paints: [Element, JobState | null][]): Record<string, JobState | null> {
  return Object.fromEntries(
    paints.map(([host, state]) => [host.getAttribute("data-occludable-job-id") ?? host.getAttribute("data-job-id"), state])
  );
}

function li(id: string): Element {
  const element = document.querySelector(`li[data-occludable-job-id="${id}"]`);
  if (!element) throw new Error(`fixture has no list item ${id}`);
  return element;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("jobIdFromHref", () => {
  it("parses numeric job links, with or without query and trailing slash", () => {
    expect(jobIdFromHref("/jobs/view/111/?trk=x")).toBe("111");
    expect(jobIdFromHref("/jobs/view/111")).toBe("111");
    expect(jobIdFromHref("/jobs/view/111#top")).toBe("111");
    expect(jobIdFromHref("https://www.linkedin.com/jobs/view/4012345678/")).toBe("4012345678");
  });

  it("parses slug links by their trailing id", () => {
    expect(jobIdFromHref("/jobs/view/frontend-engineer-at-acme-123456/")).toBe("123456");
    expect(jobIdFromHref("/jobs/view/senior-engineer-l3-at-acme-2024-987654/?trk=x")).toBe("987654");
  });

  it("returns null for anything that isn't a job view link", () => {
    expect(jobIdFromHref(null)).toBeNull();
    expect(jobIdFromHref(undefined)).toBeNull();
    expect(jobIdFromHref("")).toBeNull();
    expect(jobIdFromHref("/jobs/search/?currentJobId=111")).toBeNull();
    expect(jobIdFromHref("/jobs/view/frontend-engineer/")).toBeNull();
    expect(jobIdFromHref("/jobs/view/111abc/")).toBeNull();
  });
});

describe("readBadge", () => {
  it("reads LinkedIn's Viewed / Applied footer state", () => {
    document.body.innerHTML = list(card("1", "Viewed"), card("2", "Applied"), card("3"));
    expect(readBadge(li("1"))).toBe("viewed");
    expect(readBadge(li("2"))).toBe("applied");
    expect(readBadge(li("3"))).toBeNull();
  });

  it("ignores other footer items", () => {
    document.body.innerHTML = list(
      card("1", undefined, `<ul><li class="job-card-container__footer-item">Promoted</li></ul>`)
    );
    expect(readBadge(li("1"))).toBeNull();
  });
});

describe("planScan: search result cards", () => {
  it("paints badged cards on the <li> and records their state", () => {
    const { paints, updates } = plan(list(card("111", "Viewed"), card("112", "Applied"), card("113")), SEARCH);

    expect(paints.map(([host]) => host)).toEqual([li("111"), li("112"), li("113")]);
    expect(paints.map(([, state]) => state)).toEqual(["viewed", "applied", null]);
    expect(updates).toEqual({ 111: "viewed", 112: "applied" });
  });

  it("has one entry per card although both the <li> and its inner card match", () => {
    const { paints } = plan(list(card("111", "Viewed"), card("112")), SEARCH);
    expect(document.querySelectorAll(".job-card-container[data-job-id]")).toHaveLength(2);
    expect(paints).toHaveLength(2);
    expect(paints.every(([host]) => host.tagName === "LI")).toBe(true);
  });

  it("paints an occluded (empty) <li> from history without recording anything", () => {
    const { paints, updates } = plan(list(card("111"), occluded("222"), occluded("333")), SEARCH, {
      222: viewed(),
    });
    expect(paints.find(([host]) => host === li("222"))?.[1]).toBe("viewed");
    expect(paintsById(paints)).toEqual({ 111: null, 222: "viewed", 333: null });
    expect(updates).toEqual({});
  });

  it("paints bare cards that aren't inside a list item", () => {
    const html = `<div class="job-card-container relative" data-job-id="444">
      <ul><li class="job-card-container__footer-job-state">Applied</li></ul>
    </div>`;
    const { paints, updates } = plan(html, SEARCH);
    expect(paints).toEqual([[document.querySelector('[data-job-id="444"]'), "applied"]]);
    expect(updates).toEqual({ 444: "applied" });
  });

  it("keeps applied from history over a Viewed badge", () => {
    const { paints, updates } = plan(list(card("111", "Viewed")), SEARCH, { 111: applied() });
    expect(paintsById(paints)).toEqual({ 111: "applied" });
    expect(updates).toEqual({});
  });

  it("upgrades viewed history when LinkedIn's badge says Applied", () => {
    const { paints, updates } = plan(list(card("111", "Applied")), SEARCH, { 111: viewed() });
    expect(paintsById(paints)).toEqual({ 111: "applied" });
    expect(updates).toEqual({ 111: "applied" });
  });

  it("doesn't rewrite states the history already has", () => {
    const { paints, updates } = plan(list(card("111", "Viewed"), card("112", "Applied")), SEARCH, {
      111: viewed(),
      112: applied(),
    });
    expect(paintsById(paints)).toEqual({ 111: "viewed", 112: "applied" });
    expect(updates).toEqual({});
  });

  it("isn't confused by other extensions' buttons inside the card", () => {
    const { paints, updates } = plan(list(card("111", "Viewed", HIDE_BUTTON)), SEARCH);
    expect(paintsById(paints)).toEqual({ 111: "viewed" });
    expect(updates).toEqual({ 111: "viewed" });
  });
});

describe("planScan: search detail pane", () => {
  it("records the open job as applied when its pane shows the success banner", () => {
    const { paints, updates } = plan(list(card("111", "Viewed"), card("112")) + detailPane("111", true), searchWith("111"));
    expect(updates).toEqual({ 111: "applied" });
    expect(paintsById(paints)).toEqual({ 111: "applied", 112: null });
  });

  it("ignores the banner while the pane still shows a different job", () => {
    // URL already switched to 222; the pane is still rendering job 111.
    const { updates } = plan(list(card("111"), card("222")) + detailPane("111", true), searchWith("222"));
    expect(updates).toEqual({});
  });

  it("ignores a success banner outside the detail pane", () => {
    const html =
      list(card("111")) +
      `<div class="jobs-s-apply"><div class="artdeco-inline-feedback artdeco-inline-feedback--success">Applied 3 minutes ago</div></div>`;
    expect(plan(html, searchWith("111")).updates).toEqual({});
  });

  it("doesn't record the auto-selected job as viewed", () => {
    // LinkedIn opens the first result on its own; only clicks count as views on search pages.
    const { paints, updates } = plan(list(card("111"), card("112")) + detailPane("111", false), searchWith("111"));
    expect(updates).toEqual({});
    expect(paintsById(paints)).toEqual({ 111: null, 112: null });
  });

  it("skips applied detection for jobs already recorded as applied", () => {
    const { updates } = plan(list(card("111")) + detailPane("111", true), searchWith("111"), { 111: applied() });
    expect(updates).toEqual({});
  });
});

describe("planScan: /jobs/view/<id>/ page", () => {
  const viewMain = (body: string) => `<header><nav>Jobs</nav></header><main><h1>Frontend Engineer</h1>${body}</main>`;

  it("records opening the page as a view", () => {
    expect(plan(viewMain("<button>Apply</button>"), viewPage("111/")).updates).toEqual({ 111: "viewed" });
  });

  it("records applied from the application status text", () => {
    const html = viewMain(`<div class="a1b2c3"><p>Applied on company site</p></div>`);
    expect(plan(html, viewPage("111/")).updates).toEqual({ 111: "applied" });
  });

  it.each(["Applied 3 days ago", "Applied an hour ago", "Applied yesterday", "Applied via LinkedIn"])(
    "recognizes status text %j",
    (text) => {
      expect(plan(viewMain(`<span>${text}</span>`), viewPage("111/")).updates).toEqual({ 111: "applied" });
    }
  );

  it.each([
    "<p>Applied <span>3 days ago</span></p>",
    "<p><span>Applied</span> <span>on company site</span></p>",
    "<p>Applied&nbsp;on company site</p>",
  ])("recognizes status text split across elements: %s", (markup) => {
    expect(plan(viewMain(`<div class="x9">${markup}</div>`), viewPage("111/")).updates).toEqual({ 111: "applied" });
  });

  it("doesn't read a long paragraph that starts with Applied as a status", () => {
    const html = viewMain(`<p>Applied <span>to more than five jobs this week? Here are some tips for following up.</span></p>`);
    expect(plan(html, viewPage("111/")).updates).toEqual({ 111: "viewed" });
  });

  it("records applied from the success banner", () => {
    const html = viewMain(
      `<div class="jobs-s-apply"><div class="artdeco-inline-feedback artdeco-inline-feedback--success">Applied 3 minutes ago</div></div>`
    );
    expect(plan(html, viewPage("111/")).updates).toEqual({ 111: "applied" });
  });

  it("parses the job id from slug URLs", () => {
    expect(plan(viewMain(""), viewPage("frontend-engineer-at-acme-123456/")).updates).toEqual({ 123456: "viewed" });
  });

  it("doesn't take a similar job's Applied badge as the open job's status", () => {
    const html = viewMain(`<section><h2>Similar jobs</h2>${list(card("999", "Applied"))}</section>`);
    const { paints, updates } = plan(html, viewPage("111/"));
    expect(updates).toEqual({ 111: "viewed", 999: "applied" });
    expect(paintsById(paints)).toEqual({ 999: "applied" });
  });

  it("ignores status-like text outside <main>", () => {
    const html = `<aside><p>Applied on company site</p></aside><main><h1>Frontend Engineer</h1></main>`;
    expect(plan(html, viewPage("111/")).updates).toEqual({ 111: "viewed" });
  });

  it("records nothing for a job already applied to", () => {
    const html = viewMain(`<p>Applied on company site</p>`);
    expect(plan(html, viewPage("111/"), { 111: applied() }).updates).toEqual({});
  });

  it("upgrades an earlier view to applied", () => {
    const html = viewMain(`<p>Applied on company site</p>`);
    expect(plan(html, viewPage("111/"), { 111: viewed() }).updates).toEqual({ 111: "applied" });
  });
});

describe("detectAppliedJob", () => {
  it("returns null when no job is open", () => {
    document.body.innerHTML = list(card("111", "Applied")) + detailPane("111", true);
    expect(detectAppliedJob(document, new URL(SEARCH))).toBeNull();
  });

  it("returns the pane's job id when it matches currentJobId", () => {
    document.body.innerHTML = detailPane("111", true);
    expect(detectAppliedJob(document, new URL(searchWith("111")))).toBe("111");
  });
});

describe("clickedJobId", () => {
  beforeEach(() => {
    document.body.innerHTML =
      `<header><button id="outside-button">Messaging</button></header>` +
      list(
        card(
          "111",
          "Viewed",
          HIDE_BUTTON +
            `<button aria-label="Dismiss Job 111 job" class="job-card-container__action"><svg></svg></button>` +
            `<div role="button" class="save-toggle">Save</div>`
        ),
        occluded("222")
      ) +
      `<p id="outside">Not a card</p>`;
  });

  const at = (selector: string) => {
    const element = document.querySelector(selector);
    if (!element) throw new Error(`fixture has no ${selector}`);
    return element;
  };

  it("returns the card's job id for clicks on its title link", () => {
    expect(clickedJobId(at('a[href^="/jobs/view/111"]'))).toBe("111");
    expect(clickedJobId(at('a[href^="/jobs/view/111"] span'))).toBe("111");
  });

  it("returns the job id for clicks elsewhere on the card", () => {
    expect(clickedJobId(at(".artdeco-entity-lockup__subtitle span"))).toBe("111");
    expect(clickedJobId(li("111"))).toBe("111");
    expect(clickedJobId(li("222"))).toBe("222");
  });

  it("ignores clicks on controls inside the card", () => {
    expect(clickedJobId(at(".applyw-action-button"))).toBeNull();
    expect(clickedJobId(at(".applyw-action-button span"))).toBeNull();
    expect(clickedJobId(at(".job-card-container__action svg"))).toBeNull();
    expect(clickedJobId(at(".save-toggle"))).toBeNull();
  });

  it("ignores clicks outside job cards", () => {
    expect(clickedJobId(at("#outside"))).toBeNull();
    expect(clickedJobId(at("#outside-button"))).toBeNull();
    expect(clickedJobId(document.body)).toBeNull();
  });

  it("ignores non-element targets", () => {
    expect(clickedJobId(null)).toBeNull();
    expect(clickedJobId(window)).toBeNull();
    expect(clickedJobId(document)).toBeNull();
  });
});

describe("highlightCss", () => {
  const css = (viewed: string, applied: string) =>
    highlightCss({ jobHighlightViewedColor: viewed, jobHighlightAppliedColor: applied });

  it("uses valid hex colors", () => {
    const text = css("#123456", "#ABCDEF");
    expect(text).toContain(`[${JOB_STATE_ATTR}="viewed"] { --snapkey-job-color: #123456; }`);
    expect(text).toContain(`[${JOB_STATE_ATTR}="applied"] { --snapkey-job-color: #ABCDEF; }`);
  });

  it("falls back to the default colors for invalid values", () => {
    const injection = "red;}body{display:none";
    const text = css(injection, "#12345g");
    expect(text).toContain(`--snapkey-job-color: ${DEFAULT_SETTINGS.jobHighlightViewedColor};`);
    expect(text).toContain(`--snapkey-job-color: ${DEFAULT_SETTINGS.jobHighlightAppliedColor};`);
    expect(text).not.toContain(injection);
    expect(text).not.toContain("display:none");
    expect(text).not.toContain("#12345g");
  });

  it.each(["", "f59e0b", "#f59e0b ", "#f59e0b;x", "rgb(0,0,0)", "#f59e0b80"])("rejects %j", (value) => {
    expect(css(value, value)).not.toContain(`--snapkey-job-color: ${value};`);
  });

  it("parses into the expected rules only", () => {
    const style = document.createElement("style");
    style.textContent = css("red;}body{display:none", "#10b981");
    document.head.appendChild(style);
    const selectors = Array.from(style.sheet?.cssRules ?? [], (rule) => (rule as CSSStyleRule).selectorText);
    style.remove();
    expect(selectors).not.toContain("body");
    expect(selectors).toContain(`[${JOB_STATE_ATTR}="viewed"]`);
  });
});

describe("new search layout (componentkey cards)", () => {
  /** Outer and inner elements share the key; footer states are bare lines. Modeled on the live /jobs/search-results/ page. */
  const newCard = (id: string, footer: string[] = [], title = "Frontend Engineer") =>
    `<div role="button" tabindex="0" componentkey="job-card-component-ref-${id}">
      <div componentkey="job-card-component-ref-${id}">
        <p>${title}</p><p>Globex</p><p>Tel Aviv (Hybrid)</p>
        ${footer.map((line) => `<p>${line}</p>`).join("<p>·</p>")}
        <button aria-label="Dismiss">x</button>
      </div>
    </div>`;
  const host = (id: string) => document.querySelector(`[componentkey="job-card-component-ref-${id}"]`)!;

  it("reads Viewed / Applied from the card's text lines, not from titles", () => {
    document.body.innerHTML = newCard("1", ["Viewed", "Easy Apply"]) + newCard("2", ["Applied"]) + newCard("3", [], "Applied Scientist");
    expect(readBadge(host("1"))).toBe("viewed");
    expect(readBadge(host("2"))).toBe("applied");
    expect(readBadge(host("3"))).toBeNull();
  });

  it("paints and records new-layout cards like classic ones", () => {
    const { paints, updates } = plan(newCard("11", ["Viewed"]) + newCard("12"), "https://www.linkedin.com/jobs/search-results/?keywords=x");
    expect(paints.map(([el, state]) => [el.getAttribute("componentkey"), state])).toEqual([
      ["job-card-component-ref-11", "viewed"],
      ["job-card-component-ref-12", null],
    ]);
    expect(updates).toEqual({ 11: "viewed" });
  });

  it("resolves a click on a new-layout card, but not on its controls or the Snapkey badge", () => {
    document.body.innerHTML = newCard("7");
    expect(clickedJobId(host("7").querySelector("p"))).toBe("7");
    expect(clickedJobId(host("7"))).toBe("7");
    expect(clickedJobId(host("7").querySelector("button"))).toBeNull();

    const badge = document.createElement("span");
    badge.setAttribute("data-lf-badge", "");
    host("7").appendChild(badge);
    expect(clickedJobId(badge)).toBeNull();
  });
});
