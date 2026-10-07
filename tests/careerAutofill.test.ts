import { readFileSync } from "fs";
import path from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { __testing, undoLastCareerFill } from "../src/content/careerAutofill";
import type { CareerProfile } from "../src/utils/careerProfile";
import type { StoredDocument } from "../src/utils/resumeStore";
import { DEFAULT_SETTINGS, type ExtensionSettings } from "../src/utils/settings";

const { matchFieldKey, acceptsDocument, scanForms, applyFills, trackUserEdits, markUserEdited, setState } = __testing;

const PROFILE: CareerProfile = {
  firstName: "Test",
  lastName: "Person",
  email: "test.person@example.com",
  phone: "+15550100",
  linkedin: "https://www.linkedin.com/in/test-person",
  website: "https://example.com",
  resumeFileName: "Test_Person_Resume.pdf",
};

function doc(name: string, type: string): StoredDocument {
  return { name, type, size: 3, dataUrl: `data:${type};base64,YWJj`, updatedAt: 1 };
}

const RESUME_PDF = doc("Test_Person_Resume.pdf", "application/pdf");

function loadFixture(name: string): void {
  document.body.innerHTML = readFileSync(path.join(__dirname, "fixtures", name), "utf-8");
}

function byId<T extends HTMLElement = HTMLInputElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`fixture has no #${id}`);
  return element as T;
}

function configure(
  overrides: Partial<ExtensionSettings> = {},
  documents: Partial<Record<"resume" | "coverLetter", StoredDocument>> | null = {}
): void {
  setState({ settings: { ...DEFAULT_SETTINGS, ...overrides }, profile: PROFILE, documents });
}

function plannedIds(manual = false): string[] {
  return scanForms(PROFILE, { manual }).results.flatMap((r) => r.fills.map((f) => f.element.id));
}

beforeEach(() => {
  document.body.innerHTML = "";
  configure();
});

describe("matchFieldKey on saved application forms", () => {
  it("Rhino (Greenhouse)", () => {
    loadFixture("rhino-greenhouse.html");
    expect(matchFieldKey(byId("first_name"))).toBe("firstName");
    expect(matchFieldKey(byId("last_name"))).toBe("lastName");
    expect(matchFieldKey(byId("email"))).toBe("email");
    expect(matchFieldKey(byId("country"))).toBeNull();
    expect(matchFieldKey(byId("iti-0__search-input"))).toBeNull();
    expect(matchFieldKey(byId("phone"))).toBe("phone");
    expect(matchFieldKey(byId("question_4576438009"))).toBe("linkedin");
    expect(matchFieldKey(byId("question_4576439009"))).toBe("website");
  });

  it("Jeenai (Comeet)", () => {
    loadFixture("jeenai-comeet.html");
    expect(matchFieldKey(byId("inputFirstName"))).toBe("firstName");
    expect(matchFieldKey(byId("inputLastName"))).toBe("lastName");
    expect(matchFieldKey(byId("inputEmail"))).toBe("email");
    expect(matchFieldKey(document.querySelector<HTMLElement>(".iti__search-input")!)).toBeNull();
    expect(matchFieldKey(byId("inputTel"))).toBe("phone");
    expect(matchFieldKey(byId("cv"))).toBe("resume");
    expect(matchFieldKey(byId("inputLink"))).toBe("website");
    expect(matchFieldKey(byId("coverLetter"))).toBe("coverLetter");
    expect(matchFieldKey(byId("portfolio"))).toBe("portfolio");
    expect(matchFieldKey(byId("inputNote"))).toBeNull();
    expect(matchFieldKey(byId("g-recaptcha-response-100000"))).toBeNull();
  });

  it("Webiks (Civi, span labels)", () => {
    loadFixture("webiks-civi.html");
    expect(matchFieldKey(byId("name"))).toBe("fullName");
    expect(matchFieldKey(byId("phone"))).toBe("phone");
    expect(matchFieldKey(byId("email"))).toBe("email");
    expect(matchFieldKey(byId("cv"))).toBe("resume");
  });

  it("finds an unlabelled hidden upload from its wrapper text", () => {
    document.body.innerHTML = `
      <div class="upload"><h4>Attach your Résumé / CV</h4><input type="file" id="f1" hidden></div>
      <div class="upload"><h4>Cover letter (optional)</h4><input type="file" id="f2" hidden></div>`;
    expect(matchFieldKey(byId("f1"))).toBe("resume");
    expect(matchFieldKey(byId("f2"))).toBe("coverLetter");
  });
});

describe("career form detection", () => {
  it.each([
    ["rhino-greenhouse.html", ["first_name", "last_name", "email", "phone", "question_4576438009", "question_4576439009"]],
    ["jeenai-comeet.html", ["inputFirstName", "inputLastName", "inputEmail", "inputTel", "inputLink"]],
    ["webiks-civi.html", ["name", "phone", "email"]],
  ])("%s plans the expected text fills", (fixture, ids) => {
    loadFixture(fixture);
    expect(plannedIds().sort()).toEqual([...ids].sort());
  });

  it("Tikal (form inside an iframe) has nothing to fill in the top frame", () => {
    loadFixture("tikal-iframe.html");
    const scan = scanForms(PROFILE, { manual: false });
    expect(scan.results).toEqual([]);
    expect(scan.needsDocuments).toBe(false);
  });

  it("ignores a generic newsletter form", () => {
    document.body.innerHTML = `<form><label for="e">Email</label><input id="e" type="email"><button>Subscribe</button></form>`;
    expect(plannedIds()).toEqual([]);
  });

  it("asks for documents before planning when attaching is on and they aren't loaded", () => {
    loadFixture("webiks-civi.html");
    configure({}, null);
    const scan = scanForms(PROFILE, { manual: false });
    expect(scan.needsDocuments).toBe(true);
    expect(scan.results).toEqual([]);

    configure({ autofillAttachFiles: false }, null);
    expect(scanForms(PROFILE, { manual: false }).needsDocuments).toBe(false);
  });
});

describe("acceptsDocument", () => {
  const input = (accept: string) => Object.assign(document.createElement("input"), { type: "file", accept });

  it("accepts anything when there is no accept attribute", () => {
    expect(acceptsDocument(input(""), RESUME_PDF)).toBe(true);
  });

  it("matches by extension, exact MIME and wildcard MIME", () => {
    expect(acceptsDocument(input(".doc,.PDF"), RESUME_PDF)).toBe(true);
    expect(acceptsDocument(input("application/pdf"), RESUME_PDF)).toBe(true);
    expect(acceptsDocument(input("application/*"), RESUME_PDF)).toBe(true);
    expect(acceptsDocument(input(" .docx , .rtf "), doc("cv.DOCX", "application/octet-stream"))).toBe(true);
  });

  it("rejects files the input doesn't accept", () => {
    expect(acceptsDocument(input(".doc,.docx"), RESUME_PDF)).toBe(false);
    expect(acceptsDocument(input("image/*"), RESUME_PDF)).toBe(false);
  });

  it("drives the attach plan and note on a real form", () => {
    loadFixture("jeenai-comeet.html");
    configure({}, { resume: doc("resume.txt", "text/plain"), coverLetter: RESUME_PDF });
    const [result] = scanForms(PROFILE, { manual: false }).results;
    expect(result.attaches.map((a) => a.slot)).toEqual(["coverLetter"]);
    expect(result.notes.join()).toMatch(/Resume not attached: this site only accepts/);
  });

  it("plans the resume attach and notes when no resume is stored", () => {
    loadFixture("webiks-civi.html");
    configure({}, { resume: RESUME_PDF });
    expect(scanForms(PROFILE, { manual: false }).results[0].attaches).toEqual([
      { slot: "resume", target: byId("cv"), viaDrop: false },
    ]);

    configure({}, {});
    const [result] = scanForms(PROFILE, { manual: false }).results;
    expect(result.attaches).toEqual([]);
    expect(result.notes).toContain("Add your resume in the extension popup to auto-attach");
  });
});

describe("skip-filled, user-touched and once-per-page rules", () => {
  beforeEach(() => loadFixture("webiks-civi.html"));

  it("skips prefilled fields when autofillSkipFilled is on, fills them when off", () => {
    byId("email").value = "someone@else.com";
    expect(plannedIds()).not.toContain("email");
    configure({ autofillSkipFilled: false });
    expect(plannedIds()).toContain("email");
  });

  it("never overwrites a field the user typed in, even with skipFilled off or a manual fill", () => {
    configure({ autofillSkipFilled: false });
    byId("email").value = "typed@by.user";
    markUserEdited(byId("email"));
    expect(plannedIds()).not.toContain("email");
    expect(plannedIds(true)).not.toContain("email");
  });

  it("only counts trusted input events as user edits", () => {
    configure({ autofillSkipFilled: false });
    byId("email").value = "script@set.it";
    const event = new Event("input", { bubbles: true });
    byId("email").dispatchEvent(event);
    trackUserEdits(event); // isTrusted is false for synthetic events
    expect(plannedIds()).toContain("email");
  });

  it("respects per-field toggles", () => {
    configure({ autofillFields: { phone: false } });
    expect(plannedIds()).not.toContain("phone");
  });

  it("skips hidden (honeypot) fields", () => {
    byId("phone").style.display = "none";
    expect(plannedIds()).not.toContain("phone");
  });

  it("fills each field once per page; a manual fill can refill a cleared field", () => {
    applyFills(scanForms(PROFILE, { manual: false }).results, false);
    expect(byId("email").value).toBe(PROFILE.email);

    byId("email").value = "";
    expect(plannedIds()).not.toContain("email");
    expect(plannedIds(true)).toContain("email");
  });
});

describe("fill and undo", () => {
  beforeEach(() => loadFixture("webiks-civi.html"));

  it("fills values with input/change events and reports the count", () => {
    const onInput = vi.fn();
    const onChange = vi.fn();
    byId("email").addEventListener("input", onInput);
    byId("email").addEventListener("change", onChange);

    const count = applyFills(scanForms(PROFILE, { manual: false }).results, false);

    expect(count).toBe(3);
    expect(byId("name").value).toBe("Test Person");
    expect(byId("phone").value).toBe(PROFILE.phone);
    expect(byId("email").value).toBe(PROFILE.email);
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("undo restores previous values and dispatches events", () => {
    configure({ autofillSkipFilled: false });
    byId("phone").value = "page-default";
    applyFills(scanForms(PROFILE, { manual: false }).results, false);

    const onInput = vi.fn();
    byId("phone").addEventListener("input", onInput);
    expect(undoLastCareerFill()).toBe(3);

    expect(byId("name").value).toBe("");
    expect(byId("phone").value).toBe("page-default");
    expect(byId("email").value).toBe("");
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(byId("email").hasAttribute("data-career-autofilled")).toBe(false);
  });

  it("undo leaves fields the user changed after the fill", () => {
    applyFills(scanForms(PROFILE, { manual: false }).results, false);
    byId("email").value = "changed@by.user";

    expect(undoLastCareerFill()).toBe(2);
    expect(byId("email").value).toBe("changed@by.user");
    expect(byId("name").value).toBe("");
  });

  it("undo only applies once", () => {
    applyFills(scanForms(PROFILE, { manual: false }).results, false);
    undoLastCareerFill();
    expect(undoLastCareerFill()).toBe(0);
  });
});
