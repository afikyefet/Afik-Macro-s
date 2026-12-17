import React, { useEffect, useState } from "react";
import { BRAND } from "~/brand/tokens";
import { SETTINGS_KEY } from "~/utils/settings";
import { Brand, Kbd, useToast } from "~/components/controls";
import { AutofillSettings, JobHighlightSettings, SuggestionsSettings, useSettings } from "~/components/settingsPanels";
import { OPTIONS_SECTIONS, OPTIONS_SECTION_KEY, type OptionsSection } from "~/components/openOptions";
import { DocumentsSection, ProfileSection, useSavedFlash } from "./ProfileSections";
import { MacrosSection } from "./MacrosSection";
import { LinkedInSection } from "./LinkedInSection";
import "./App.css";

const NAV: Record<OptionsSection, { label: string; title: string; description: string; icon: React.ReactNode }> = {
  profile: {
    label: "Profile",
    title: "My profile",
    description: "The details Snapkey uses to fill job application forms.",
    icon: (
      <>
        <circle cx="8" cy="5.5" r="2.75" />
        <path d="M2.75 13.5C3.5 11 5.5 9.75 8 9.75s4.5 1.25 5.25 3.75" />
      </>
    ),
  },
  documents: {
    label: "Documents",
    title: "Documents",
    description: "Your resume and cover letter, ready to attach to applications.",
    icon: (
      <>
        <path d="M4 1.75h5.5L12.25 4.5v9.75H4z" />
        <path d="M9.25 1.75V4.75h3M6 8h4.5M6 10.75h4.5" />
      </>
    ),
  },
  suggestions: {
    label: "Suggestions",
    title: "Suggestions",
    description: "When the macro suggestions popup appears while you type.",
    icon: (
      <>
        <rect x="1.75" y="3.25" width="12.5" height="9.5" rx="2" />
        <path d="M4.5 6.5h2M4.5 9.5h7M8.5 6.5h3" />
      </>
    ),
  },
  autofill: {
    label: "Autofill",
    title: "Autofill",
    description: "How and where your profile is filled into forms.",
    icon: <path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z" />,
  },
  linkedin: {
    label: "LinkedIn",
    title: "LinkedIn jobs",
    description: "Color-code, filter and score LinkedIn job listings.",
    icon: (
      <>
        <rect x="1.75" y="4.75" width="12.5" height="8.5" rx="1.75" />
        <path d="M5.75 4.75v-1a1 1 0 0 1 1-1h2.5a1 1 0 0 1 1 1v1M1.75 8.5h12.5" />
      </>
    ),
  },
  macros: {
    label: "Macros",
    title: "Macros",
    description: "Everything you can expand. Edit, back up or restore your snippets.",
    icon: (
      <>
        <path d="M5.5 4 2 8l3.5 4M10.5 4 14 8l-3.5 4" />
      </>
    ),
  },
  about: {
    label: "About",
    title: `About ${BRAND.name}`,
    description: BRAND.tagline,
    icon: (
      <>
        <circle cx="8" cy="8" r="6.25" />
        <path d="M8 7.25v4M8 4.75v.01" />
      </>
    ),
  },
};

const isSection = (v: unknown): v is OptionsSection => OPTIONS_SECTIONS.includes(v as OptionsSection);

function readHash(): OptionsSection {
  const h = location.hash.slice(1);
  return isSection(h) ? h : "profile";
}

function AboutSection() {
  const version = chrome.runtime.getManifest().version;
  return (
    <div className="panel sk-card about">
      <div className="about-hero">
        <Brand size={40} />
        <p className="about-tagline">{BRAND.tagline}</p>
        <span className="about-version">v{version}</span>
      </div>
      <div className="sk-label">Keyboard</div>
      <dl className="shortcuts">
        <dt>
          <Kbd>{BRAND.shortcutHint}</Kbd>
        </dt>
        <dd>Open suggestions in any text field</dd>
        <dt>
          <Kbd>Tab</Kbd>
        </dt>
        <dd>Accept the inline ghost suggestion / expand a macro name</dd>
        <dt>
          <Kbd>↑</Kbd> <Kbd>↓</Kbd> <Kbd>↵</Kbd> <Kbd>Esc</Kbd>
        </dt>
        <dd>Navigate, insert and dismiss suggestions</dd>
        <dt>
          <Kbd>/</Kbd>
        </dt>
        <dd>Search macros in the toolbar popup</dd>
        <dt>
          <Kbd>Ctrl+N</Kbd>
        </dt>
        <dd>New macro from the toolbar popup</dd>
      </dl>
      <div>
        <button
          type="button"
          className="sk-btn"
          onClick={() => chrome.tabs.create({ url: "chrome://extensions/shortcuts" })}
        >
          Customize browser shortcuts
        </button>
      </div>
    </div>
  );
}

function App() {
  const [section, setSection] = useState<OptionsSection>(readHash);
  const { showToast, toastNode } = useToast();
  const settingsApi = useSettings((msg) => showToast(msg, "negative"));
  const { markSaved, savedVisible } = useSavedFlash();

  useEffect(() => {
    const onHash = () => setSection(readHash());
    window.addEventListener("hashchange", onHash);

    // The popup requests a section via storage so an already-open tab can switch to it.
    const consume = (value: unknown) => {
      if (!isSection(value)) return;
      location.hash = value;
      chrome.storage.local.remove(OPTIONS_SECTION_KEY);
    };
    chrome.storage.local.get(OPTIONS_SECTION_KEY).then((r) => consume(r[OPTIONS_SECTION_KEY]));
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && changes[OPTIONS_SECTION_KEY]) consume(changes[OPTIONS_SECTION_KEY].newValue);
    };
    chrome.storage.onChanged.addListener(onStorage);

    return () => {
      window.removeEventListener("hashchange", onHash);
      chrome.storage.onChanged.removeListener(onStorage);
    };
  }, []);

  useEffect(() => {
    document.title = `${NAV[section].label} · ${BRAND.name} Settings`;
    window.scrollTo(0, 0);
  }, [section]);

  // Settings writes are instant; flash the badge whenever they land.
  useEffect(() => {
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "sync" && changes[SETTINGS_KEY]) markSaved();
    };
    chrome.storage.onChanged.addListener(onStorage);
    return () => chrome.storage.onChanged.removeListener(onStorage);
  }, [markSaved]);

  const nav = NAV[section];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <Brand size={28} tagline />
        </div>
        <nav className="nav" aria-label="Settings sections">
          {OPTIONS_SECTIONS.map((id) => (
            <a
              key={id}
              href={`#${id}`}
              className={`nav-item ${section === id ? "active" : ""}`}
              aria-current={section === id ? "page" : undefined}
            >
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                {NAV[id].icon}
              </svg>
              {NAV[id].label}
            </a>
          ))}
        </nav>
        <div className="sidebar-foot">
          <Kbd>{BRAND.shortcutHint}</Kbd>
          <span>in any field</span>
        </div>
      </aside>

      <main className="main">
        <header className="main-header">
          <div>
            <h1>{nav.title}</h1>
            <p className="sk-hint">{nav.description}</p>
          </div>
          <span className={`saved-badge ${savedVisible ? "visible" : ""}`} aria-live="polite">
            {savedVisible ? "Saved" : ""}
          </span>
        </header>

        <div className="main-body" key={section}>
          {section === "profile" && <ProfileSection onSaved={markSaved} />}
          {section === "documents" && <DocumentsSection settingsApi={settingsApi} onSaved={markSaved} />}
          {section === "suggestions" && (
            <div className="panel sk-card">
              <SuggestionsSettings {...settingsApi} />
            </div>
          )}
          {section === "autofill" && (
            <div className="panel sk-card">
              <AutofillSettings {...settingsApi} />
            </div>
          )}
          {section === "linkedin" && (
            <>
              <div className="panel sk-card">
                <JobHighlightSettings {...settingsApi} />
              </div>
              <LinkedInSection onError={(msg) => showToast(msg, "negative")} onSaved={markSaved} />
            </>
          )}
          {section === "macros" && <MacrosSection showToast={showToast} />}
          {section === "about" && <AboutSection />}
        </div>
      </main>

      {toastNode}
    </div>
  );
}

export default App;
