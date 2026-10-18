import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __testing,
  clearFilter,
  LF_ATTR,
  LF_BADGE_ATTR,
  renderFilter,
  renderImport,
  type CardExtras,
  type FilterView,
} from "../src/content/linkedin/filterUi";
import { DEFAULT_LF_SETTINGS, type LfSettings, type Reason, type Verdict } from "../src/utils/linkedinFilter";

const PAGE = `<ul class="list">
  <li data-occludable-job-id="1"><div>Job 1</div></li>
  <li data-occludable-job-id="2"><div>Job 2</div></li>
  <li data-occludable-job-id="3"><div>Job 3</div></li>
</ul>`;

const li = (id: string) => document.querySelector(`[data-occludable-job-id="${id}"]`)!;

const dim = (label = "Senior title"): Verdict => ({ action: "dim", reasons: [{ ruleId: "titleExclude", label, severity: "block" }] });
const hide = (label = "Promoted"): Verdict => ({ action: "hide", reasons: [{ ruleId: "hidePromoted", label, severity: "block" }] });
const show: Verdict = { action: "show", reasons: [] };

function view(verdicts: [string, Verdict][], over: Partial<FilterView> = {}, settings: Partial<LfSettings> = {}): FilterView {
  return {
    settings: { ...DEFAULT_LF_SETTINGS, ...settings },
    verdicts: verdicts.map(([id, v]) => [li(id), v]),
    degraded: [],
    onPatch: vi.fn(),
    ...over,
  };
}

const barText = () => __testing.barRoot()?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const badgeText = (id: string) => __testing.badgeRoot(li(id))?.querySelector(".badge")?.textContent ?? "";
const clickBar = (action: string) =>
  __testing.barRoot()!.querySelector<HTMLElement>(`[data-action="${action}"]`)!.click();

beforeEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = PAGE;
});

afterEach(() => {
  __testing.reset();
});

describe("renderImport", () => {
  const text = () => __testing.importRoot()?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const button = () => __testing.importRoot()!.querySelector<HTMLButtonElement>("[data-action='import']")!;

  it("offers the import, reports progress, and goes away with null", () => {
    const onImport = vi.fn();
    renderImport({ running: false, seen: 0, done: false, onImport });
    expect(text()).toContain("Import all applied jobs");
    button().click();
    expect(onImport).toHaveBeenCalledTimes(1);

    renderImport({ running: true, seen: 40, done: false, onImport });
    expect(text()).toContain("Importing… 40 jobs");
    expect(button().disabled).toBe(true);

    renderImport({ running: false, seen: 237, done: true, onImport });
    expect(text()).toContain("Imported 237 applied jobs");

    renderImport(null);
    expect(document.querySelector("[data-lf-import]")).toBeNull();
  });
});

describe("renderFilter", () => {
  it("marks blocked cards, badges them and counts them in the bar", () => {
    renderFilter(view([["1", dim()], ["2", show], ["3", dim("Promoted")]]));

    expect(li("1").getAttribute(LF_ATTR)).toBe("dim");
    expect(li("2").hasAttribute(LF_ATTR)).toBe(false);
    expect(li("3").getAttribute(LF_ATTR)).toBe("dim");
    expect(li("1").querySelector(`[${LF_BADGE_ATTR}]`)).not.toBeNull();
    expect(li("2").querySelector(`[${LF_BADGE_ATTR}]`)).toBeNull();
    expect(badgeText("1")).toContain("Senior title");
    expect(barText()).toContain("2 dimmed");
    expect(document.getElementById("lf-style")).not.toBeNull();
  });

  it("uses the hide attribute and counts hidden cards in hide mode", () => {
    renderFilter(view([["1", hide()], ["2", show]], {}, { mode: "hide" }));
    expect(li("1").getAttribute(LF_ATTR)).toBe("hide");
    expect(barText()).toContain("1 hidden");
  });

  it("collapses a card to its title in collapse mode, and the chevron opens and shuts it", () => {
    const reasons: Reason[] = ["Applied", "Senior title", "Promoted"].map((label) => ({ ruleId: "hideApplied", label, severity: "block" }));
    const collapse: Verdict = { action: "collapse", reasons };
    const verdicts: FilterView["verdicts"] = [[li("1"), collapse, { title: "Full Stack Engineer" }], [li("2"), collapse, {}]];
    renderFilter(view([], { verdicts }, { mode: "collapse" }));

    expect(li("1").getAttribute(LF_ATTR)).toBe("collapse");
    expect(badgeText("1")).toContain("Full Stack Engineer");
    // A shut card is one row: fewer reason chips so the title and chevron always fit.
    const badge = () => __testing.badgeRoot(li("1"))!.querySelector(".badge")!;
    expect(badge().classList.contains("row")).toBe(true);
    expect(Array.from(badge().querySelectorAll(".badge > .chip")).map((c) => c.textContent)).toEqual(["Applied", "Senior title", "+1", ""]);
    expect(barText()).toContain("2 collapsed");
    // No parsed title: nothing to collapse to, so it dims.
    expect(li("2").getAttribute(LF_ATTR)).toBe("dim");

    const chevron = () => __testing.badgeRoot(li("1"))!.querySelector<HTMLElement>('[data-action="toggle"]')!;
    const cardClick = vi.fn();
    li("1").addEventListener("click", cardClick);
    chevron().click();
    expect(li("1").getAttribute(LF_ATTR)).toBe("show");
    expect(chevron().getAttribute("aria-expanded")).toBe("true");
    expect(badge().classList.contains("row")).toBe(false);
    expect(badgeText("1")).toContain("Promoted");
    expect(badgeText("1")).not.toContain("Full Stack Engineer");
    chevron().click();
    expect(li("1").getAttribute(LF_ATTR)).toBe("collapse");
    expect(cardClick).not.toHaveBeenCalled();

    // The next render keeps the card's open/shut state.
    chevron().click();
    renderFilter(view([], { verdicts }, { mode: "collapse" }));
    expect(li("1").getAttribute(LF_ATTR)).toBe("show");
  });

  it("badges cards with only warnings without dimming them", () => {
    renderFilter(view([["1", { action: "show", reasons: [{ ruleId: "dedupe", label: "Duplicate", severity: "warn" }] }]]));
    expect(li("1").getAttribute(LF_ATTR)).toBe("show");
    expect(badgeText("1")).toContain("Duplicate");
  });

  it("shows the score and collapses extra reasons", () => {
    const reasons = ["A", "B", "C", "D", "E"].map((label) => ({ ruleId: "titleExclude" as const, label, severity: "block" as const }));
    renderFilter(view([["1", { action: "dim", score: 81.6, reasons }]]));
    const chips = Array.from(__testing.badgeRoot(li("1"))!.querySelectorAll(".badge > .chip")).map((c) => c.textContent);
    expect(chips).toEqual(["82", "A", "B", "C", "+2"]);
    // The why-list still names every reason.
    expect(__testing.badgeRoot(li("1"))!.querySelectorAll(".why li")).toHaveLength(5);
  });

  it("escapes reason labels", () => {
    renderFilter(view([["1", dim('<img src=x onerror="alert(1)">')]]));
    expect(__testing.badgeRoot(li("1"))!.querySelector("img")).toBeNull();
    expect(badgeText("1")).toContain("<img");
  });

  it("updates in place when a verdict changes, and clears cards that are no longer flagged", () => {
    renderFilter(view([["1", dim()]]));
    const badge = li("1").querySelector(`[${LF_BADGE_ATTR}]`);
    renderFilter(view([["1", dim("Lead title")]]));
    expect(li("1").querySelector(`[${LF_BADGE_ATTR}]`)).toBe(badge);
    expect(badgeText("1")).toContain("Lead title");

    renderFilter(view([["1", show]]));
    expect(li("1").hasAttribute(LF_ATTR)).toBe(false);
    expect(li("1").querySelector(`[${LF_BADGE_ATTR}]`)).toBeNull();
  });

  it("unmarks cards missing from the verdict list", () => {
    renderFilter(view([["1", dim()], ["2", dim()]]));
    renderFilter(view([["1", dim()]]));
    expect(li("2").hasAttribute(LF_ATTR)).toBe(false);
    expect(li("2").querySelector(`[${LF_BADGE_ATTR}]`)).toBeNull();
  });

  it("re-attaches a badge LinkedIn dropped", () => {
    renderFilter(view([["1", dim()]]));
    li("1").querySelector(`[${LF_BADGE_ATTR}]`)!.remove();
    renderFilter(view([["1", dim()]]));
    expect(li("1").querySelector(`[${LF_BADGE_ATTR}]`)).not.toBeNull();
    expect(badgeText("1")).toContain("Senior title");
  });

  it("does not touch the DOM when nothing changed, so the page observer settles", () => {
    renderFilter(view([["1", dim()], ["2", hide()]]));
    const observer = new MutationObserver(() => undefined);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
    renderFilter(view([["1", dim()], ["2", hide()]]));
    expect(observer.takeRecords()).toEqual([]);
    observer.disconnect();
  });
});

describe("clearFilter", () => {
  it("restores the page exactly", () => {
    const before = document.documentElement.outerHTML;
    renderFilter(view([["1", dim()], ["2", hide()], ["3", show]], { degraded: ["company"] }, { mode: "hide" }));
    clickBar("expand");
    clickBar("peek");
    expect(document.documentElement.outerHTML).not.toBe(before);

    clearFilter();
    expect(document.documentElement.outerHTML).toBe(before);
  });
});

describe("badge", () => {
  it("opens its reasons on click without the click reaching the card", () => {
    renderFilter(view([["1", dim()]]));
    const cardClick = vi.fn();
    li("1").addEventListener("click", cardClick);
    const box = __testing.badgeRoot(li("1"))!.querySelector<HTMLElement>(".badge")!;
    box.click();
    expect(box.classList.contains("open")).toBe(true);
    expect(cardClick).not.toHaveBeenCalled();
  });

  it("keeps Enter and Space on the badge from activating the card", () => {
    renderFilter(view([["1", dim()]]));
    const cardKey = vi.fn();
    li("1").addEventListener("keydown", cardKey);
    const box = __testing.badgeRoot(li("1"))!.querySelector<HTMLElement>(".badge")!;
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }));
    expect(box.classList.contains("open")).toBe(true);
    expect(cardKey).not.toHaveBeenCalled();
    // Other keys (Tab) still reach LinkedIn.
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, composed: true }));
    expect(cardKey).toHaveBeenCalledTimes(1);
  });
});

describe("tracker status on the badge", () => {
  const badge = () => __testing.badgeRoot(li("1"))!;
  const render = (extras: CardExtras, verdict: Verdict = show, onStatus = vi.fn()) => {
    renderFilter({ ...view([]), verdicts: [[li("1"), verdict, extras]], onStatus });
    return onStatus;
  };

  it("gives a clean card a quiet badge that offers tracking", () => {
    render({});
    const el = li("1").querySelector(`[${LF_BADGE_ATTR}]`)!;
    expect(el.getAttribute(LF_BADGE_ATTR)).toBe("quiet");
    expect(li("1").getAttribute(LF_ATTR)).toBe("show");
    expect(badgeText("1")).toContain("Track");
  });

  it("calls back with the status clicked, or null to untrack, without opening the job", () => {
    const cardClick = vi.fn();
    li("1").addEventListener("click", cardClick);
    const onStatus = render({});
    badge().querySelector<HTMLElement>('[data-action="status:applied"]')!.click();
    expect(onStatus).toHaveBeenLastCalledWith(li("1"), "applied");
    expect(cardClick).not.toHaveBeenCalled();
    expect(badge().querySelector('[data-action="status:none"]')).toBeNull();

    render({ status: "applied" }, show, onStatus);
    badge().querySelector<HTMLElement>('[data-action="status:none"]')!.click();
    expect(onStatus).toHaveBeenLastCalledWith(li("1"), null);
  });

  it("shows the tracked status as a chip and marks it pressed", () => {
    render({ status: "interviewing" }, dim());
    expect(li("1").querySelector(`[${LF_BADGE_ATTR}]`)!.getAttribute(LF_BADGE_ATTR)).toBe("");
    expect(Array.from(badge().querySelectorAll(".badge > .chip")).map((c) => c.textContent)).toEqual(["Interviewing", "Senior title"]);
    expect(badge().querySelector('[data-action="status:interviewing"]')!.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("LLM on the badge", () => {
  const withExtras = (extras: CardExtras, verdict: Verdict = show, over: Partial<FilterView> = {}): FilterView => ({
    ...view([]),
    verdicts: [[li("1"), verdict, extras]],
    ...over,
  });
  const badge = () => __testing.badgeRoot(li("1"))!;

  it("offers a Score control on a job with no flags, and calls back without opening the job or the reasons", () => {
    const onScore = vi.fn();
    const cardClick = vi.fn();
    li("1").addEventListener("click", cardClick);
    renderFilter(withExtras({ llm: "ready" }, show, { onScore }));

    const button = badge().querySelector<HTMLElement>('[data-action="score"]')!;
    expect(button.textContent).toBe("Score");
    button.click();
    expect(onScore).toHaveBeenCalledWith(li("1"));
    expect(cardClick).not.toHaveBeenCalled();
    expect(badge().querySelector(".badge")!.classList.contains("open")).toBe(false);
  });

  it("lets Enter on the Score control reach the button and not the card", () => {
    const cardKey = vi.fn();
    li("1").addEventListener("keydown", cardKey);
    renderFilter(withExtras({ llm: "ready" }));
    const button = badge().querySelector<HTMLElement>('[data-action="score"]')!;
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true, cancelable: true });
    button.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(cardKey).not.toHaveBeenCalled();
  });

  it("shows a pending score, then the error with a retry", () => {
    renderFilter(withExtras({ llm: "pending" }));
    expect(badgeText("1")).toContain("Scoring…");
    expect(badge().querySelector('[data-action="score"]')).toBeNull();

    renderFilter(withExtras({ llm: { error: "Add your Anthropic API key in Snapkey settings to score jobs." } }));
    expect(badge().querySelector('[data-action="score"]')!.textContent).toBe("Retry score");
    expect(badge().querySelector(".why .err")!.textContent).toContain("Add your Anthropic API key");
  });

  it("shows the LLM's verdict line with the reasons, escaped", () => {
    renderFilter(withExtras({ note: "Good fit <b>but</b> backend-heavy." }, { action: "show", score: 72, reasons: [] }));
    expect(badge().querySelector(".why p")!.textContent).toBe("Good fit <b>but</b> backend-heavy.");
    expect(badge().querySelector(".why b")).toBeNull();
  });

  it("shows a notice in the bar", () => {
    renderFilter(withExtras({}, dim(), { notice: "Daily LLM budget of 150 calls is used up." }));
    expect(__testing.barRoot()!.querySelector(".warn-dot")).not.toBeNull();
    clickBar("expand");
    expect(barText()).toContain("Daily LLM budget of 150 calls is used up.");
  });
});

describe("filter bar", () => {
  it("starts collapsed and expands on click", () => {
    renderFilter(view([["1", dim()]]));
    expect(__testing.barRoot()!.querySelector("[data-action='rule:titleExclude']")).toBeNull();
    clickBar("expand");
    expect(__testing.barRoot()!.querySelector("[data-action='rule:titleExclude']")?.getAttribute("aria-pressed")).toBe("true");
    clickBar("collapse");
    expect(__testing.barRoot()!.querySelector("[data-action='expand']")).not.toBeNull();
  });

  it("patches settings from its toggles", () => {
    const v = view([["1", dim()]]);
    renderFilter(v);
    clickBar("expand");
    clickBar("rule:hidePromoted");
    expect(v.onPatch).toHaveBeenLastCalledWith({ rules: { ...DEFAULT_LF_SETTINGS.rules, hidePromoted: true } });
    clickBar("mode:hide");
    expect(v.onPatch).toHaveBeenLastCalledWith({ mode: "hide" });
    clickBar("off");
    expect(v.onPatch).toHaveBeenLastCalledWith({ enabled: false });
  });

  it("peeks at hidden cards in hide mode only", () => {
    renderFilter(view([["1", hide()]], {}, { mode: "dim" }));
    clickBar("expand");
    expect(__testing.barRoot()!.querySelector("[data-action='peek']")).toBeNull();

    renderFilter(view([["1", hide()]], {}, { mode: "hide" }));
    clickBar("peek");
    expect(document.documentElement.hasAttribute("data-lf-peek")).toBe(true);
    expect(barText()).toContain("Show hidden (1)");
    clickBar("peek");
    expect(document.documentElement.hasAttribute("data-lf-peek")).toBe(false);
  });

  it("warns when LinkedIn's layout changed", () => {
    renderFilter(view([["1", dim()]], { degraded: ["company", "location"] }));
    expect(__testing.barRoot()!.querySelector(".warn-dot")).not.toBeNull();
    clickBar("expand");
    expect(barText()).toContain("LinkedIn layout changed, the filter may be degraded (company, location not found)");
  });

  it("keeps focus on the pressed toggle after re-rendering", () => {
    const v = view([["1", dim()]]);
    renderFilter(v);
    clickBar("expand");
    __testing.barRoot()!.querySelector<HTMLElement>("[data-action='mode:hide']")!.focus();
    renderFilter({ ...v, settings: { ...v.settings, mode: "hide" } });
    expect((__testing.barRoot()!.activeElement as HTMLElement | null)?.dataset.action).toBe("mode:hide");
  });
});
