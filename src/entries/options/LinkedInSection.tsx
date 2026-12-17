import React, { useCallback, useEffect, useRef, useState } from "react";
import { Segmented, Switch } from "~/components/controls";
import {
  DEFAULT_LF_SETTINGS,
  DEFAULT_PROFILE,
  getLfSettings,
  getProfile,
  onLfSettingsChanged,
  onProfileChanged,
  saveProfile,
  updateLfSettings,
  yearsDev,
  type FilterMode,
  type LfSettings,
  type Profile,
  type RuleId,
  type Workplace,
} from "~/utils/linkedinFilter";
import { LinkedInLlmPanel } from "./LinkedInLlmPanel";
import { LinkedInPresetsPanel } from "./LinkedInPresetsPanel";
import { LinkedInTrackerPanel } from "./LinkedInTrackerPanel";

interface Callbacks {
  onError: (message: string) => void;
  onSaved: () => void;
}

/** Live lf:settings with optimistic writes (same pattern as useSettings). */
function useLfSettings({ onError, onSaved }: Callbacks) {
  const [settings, setSettings] = useState<LfSettings>(DEFAULT_LF_SETTINGS);
  const cb = useRef({ onError, onSaved });
  cb.current = { onError, onSaved };

  useEffect(() => {
    getLfSettings().then(setSettings);
    return onLfSettingsChanged(setSettings);
  }, []);

  const patch = useCallback((p: Partial<LfSettings>) => {
    setSettings((prev) => ({ ...prev, ...p }));
    updateLfSettings(p)
      .then(() => cb.current.onSaved())
      .catch((error) => {
        console.error("Error saving job filter settings:", error);
        cb.current.onError("Failed to save settings");
        getLfSettings().then(setSettings);
      });
  }, []);

  return { settings, patch };
}

function useProfile({ onError, onSaved }: Callbacks) {
  const [profile, setProfile] = useState<Profile>(DEFAULT_PROFILE);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const cb = useRef({ onError, onSaved });
  cb.current = { onError, onSaved };

  useEffect(() => {
    getProfile().then(setProfile);
    return onProfileChanged(setProfile);
  }, []);

  const patch = useCallback((p: Partial<Profile>) => {
    const next = { ...profileRef.current, ...p };
    setProfile(next);
    saveProfile(next)
      .then(() => cb.current.onSaved())
      .catch((error) => {
        console.error("Error saving job profile:", error);
        cb.current.onError("Failed to save profile");
        getProfile().then(setProfile);
      });
  }, []);

  return { profile, patch };
}

/** Editable list of short terms as chips. Typing "a, b" adds both. */
function WordList({
  label,
  values,
  onChange,
  placeholder,
  disabled,
}: {
  label: string;
  values: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
  disabled?: boolean;
}) {
  const [value, setValue] = useState("");
  const terms = value
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t && !values.some((v) => v.toLowerCase() === t.toLowerCase()));
  const add = () => {
    if (terms.length === 0) return;
    onChange([...values, ...new Set(terms)]);
    setValue("");
  };
  return (
    <div className="sk-blocked" aria-disabled={disabled}>
      {values.length > 0 && (
        <ul className="sk-blocked-list" aria-label={label}>
          {values.map((v) => (
            <li key={v} className="sk-chip" dir="auto">
              {v}
              <button
                type="button"
                className="sk-chip-remove"
                disabled={disabled}
                onClick={() => onChange(values.filter((x) => x !== v))}
                aria-label={`Remove ${v}`}
                title={`Remove ${v}`}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="sk-add-site">
        <input
          className="sk-input sk-input-sm"
          placeholder={placeholder}
          aria-label={`Add to ${label}`}
          value={value}
          disabled={disabled}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        <button type="button" className="sk-btn sk-btn-sm" onClick={add} disabled={disabled || terms.length === 0}>
          Add
        </button>
      </div>
    </div>
  );
}

/** Number input that only reports valid values within range. */
function NumberInput({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <input
      type="number"
      className="sk-input sk-input-sm sk-number"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(e) => {
        const n = Number(e.target.value);
        if (e.target.value !== "" && Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
      }}
    />
  );
}

const WORKPLACES: readonly { value: Workplace; label: string }[] = [
  { value: "onsite", label: "On-site" },
  { value: "hybrid", label: "Hybrid" },
  { value: "remote", label: "Remote" },
];

function WorkplaceChecks({ value, onChange, disabled }: { value: Workplace[]; onChange: (v: Workplace[]) => void; disabled?: boolean }) {
  return (
    <div className={`sk-field-grid ${disabled ? "disabled" : ""}`}>
      {WORKPLACES.map((w) => (
        <label key={w.value} className="sk-field-option">
          <input
            type="checkbox"
            className="sk-checkbox"
            checked={value.includes(w.value)}
            disabled={disabled}
            onChange={(e) => onChange(e.target.checked ? [...value, w.value] : value.filter((x) => x !== w.value))}
          />
          {w.label}
        </label>
      ))}
    </div>
  );
}

const MODE_OPTIONS: readonly { value: FilterMode; label: string; hint: string }[] = [
  { value: "dim", label: "Dim", hint: "Jobs that don't fit stay in the list, faded, with the reasons on a badge." },
  { value: "hide", label: "Hide", hint: "Jobs that don't fit disappear. “Show hidden” in the on-page bar brings them back." },
  { value: "collapse", label: "Collapse", hint: "Jobs that don't fit shrink to their title. A chevron on the card opens and closes them." },
];

type SettingsApi = ReturnType<typeof useLfSettings>;
type ProfileApi = ReturnType<typeof useProfile>;

function RuleRow({
  id,
  title,
  hint,
  api,
  children,
}: {
  id: RuleId;
  title: string;
  hint: string;
  api: SettingsApi;
  children?: React.ReactNode;
}) {
  const { settings, patch } = api;
  const on = settings.rules[id];
  return (
    <>
      <div className="sk-row">
        <div>
          <div className="sk-row-title">{title}</div>
          <p className="sk-hint">{hint}</p>
        </div>
        <Switch
          label={title}
          checked={on}
          disabled={!settings.enabled}
          onChange={(value) => patch({ rules: { ...settings.rules, [id]: value } })}
        />
      </div>
      {children && on && settings.enabled && children}
    </>
  );
}

function CardRules({ api }: { api: SettingsApi }) {
  const { settings, patch } = api;
  return (
    <div className="sk-settings-group">
      <div className="sk-label">From the job card</div>
      <RuleRow id="titleExclude" title="Title words to filter" hint="Whole words, any case. “Lead” doesn't match “Leading”." api={api}>
        <WordList label="Title words to filter" values={settings.titleExclude} onChange={(titleExclude) => patch({ titleExclude })} placeholder="Senior, Lead" />
      </RuleRow>
      <RuleRow id="titleInclude" title="Only these titles" hint="Filter jobs whose title has none of these words." api={api}>
        <WordList label="Titles to keep" values={settings.titleInclude} onChange={(titleInclude) => patch({ titleInclude })} placeholder="full stack, frontend" />
      </RuleRow>
      <RuleRow id="companyBlock" title="Blocked companies" hint="Exact names. “Acme Ltd.” also matches “ACME”." api={api}>
        <WordList label="Blocked companies" values={settings.companyBlock} onChange={(companyBlock) => patch({ companyBlock })} placeholder="Company name" />
      </RuleRow>
      <RuleRow id="workplace" title="Workplace" hint="Filter workplaces you didn't tick. Jobs that don't say stay." api={api}>
        <WorkplaceChecks value={settings.workplaceAllowed} onChange={(workplaceAllowed) => patch({ workplaceAllowed })} />
      </RuleRow>
      <RuleRow id="locationExclude" title="Locations to filter" hint="Any part of the location, e.g. a city." api={api}>
        <WordList label="Locations to filter" values={settings.locationExclude} onChange={(locationExclude) => patch({ locationExclude })} placeholder="Haifa" />
      </RuleRow>
      <RuleRow id="maxAge" title="Older than" hint={`Filter jobs posted more than ${settings.maxAgeDays} days ago.`} api={api}>
        <div className="sk-row">
          <span className="sk-hint">Days</span>
          <NumberInput label="Maximum job age in days" value={settings.maxAgeDays} min={1} max={365} onChange={(maxAgeDays) => patch({ maxAgeDays })} />
        </div>
      </RuleRow>
      <RuleRow id="hidePromoted" title="Promoted jobs" hint="Paid placements." api={api} />
      <RuleRow id="hideViewed" title="Jobs you've viewed" hint="LinkedIn's “Viewed” label or Snapkey's history." api={api} />
      <RuleRow id="hideApplied" title="Jobs you've applied to" hint="LinkedIn's “Applied” label or Snapkey's history." api={api} />
      <RuleRow id="hideReposted" title="Reposted jobs" hint="Often the same opening, still unfilled." api={api} />
      <RuleRow id="easyApplyOnly" title="Easy Apply only" hint="Filter jobs that apply on the company's site." api={api} />
      <RuleRow id="dedupe" title="Mark duplicates" hint="Same company and title already seen this session." api={api} />
    </div>
  );
}

function DetailRules({ api, profileApi }: { api: SettingsApi; profileApi: ProfileApi }) {
  const { profile, patch } = profileApi;
  const years = yearsDev(profile);
  return (
    <div className="sk-settings-group">
      <div className="sk-label">From the job description</div>
      <p className="sk-hint">Read when you open a job. Jobs you've opened show these in the list too.</p>
      <RuleRow id="maxYoe" title="Too many years required" hint={`Filter jobs asking for more than ${profile.maxYearsAcceptable} years.`} api={api}>
        <div className="sk-row">
          <span className="sk-hint">Most years you'd apply for</span>
          <NumberInput
            label="Most years of experience you'd apply for"
            value={profile.maxYearsAcceptable}
            min={0}
            max={20}
            onChange={(maxYearsAcceptable) => patch({ maxYearsAcceptable })}
          />
        </div>
      </RuleRow>
      <RuleRow id="warnYoe" title="More years than you have" hint={`Flag jobs asking for more than your ${years} years.`} api={api} />
      <RuleRow id="primaryLanguageBlock" title="Main language you don't use" hint="Filter jobs built on a language from your blocked list below, unless they also need TS/JS." api={api} />
      <RuleRow id="stackScore" title="Stack match score" hint="Score jobs by how much of their required stack you know." api={api} />
      <RuleRow id="bodySeniority" title="Senior wording" hint="Flag “mentor the team”, “own the architecture” and similar." api={api} />
      <RuleRow id="degreeRequired" title="Degree required" hint="Flag jobs that require a degree outright." api={api} />
      <RuleRow id="clearance" title="Security clearance" hint="Flag jobs that need a clearance." api={api} />
      <RuleRow id="eliteUnit" title="Elite unit background" hint="Flag jobs asking for 8200, Mamram and similar." api={api} />
      <RuleRow id="agency" title="Recruiting agencies" hint="Flag listings posted for “our client”." api={api} />
      <RuleRow id="hebrewRequired" title="Hebrew required" hint="Info chip only." api={api} />
    </div>
  );
}

function TrackerRules({ api }: { api: SettingsApi }) {
  const { settings, patch } = api;
  return (
    <div className="sk-settings-group">
      <div className="sk-label">From your applications</div>
      <RuleRow
        id="appliedCompany"
        title="Companies you applied to"
        hint={`Filter other jobs at a company you applied to in the last ${settings.appliedCompanyDays} days.`}
        api={api}
      >
        <div className="sk-row">
          <span className="sk-hint">Days</span>
          <NumberInput
            label="Days to filter a company after applying"
            value={settings.appliedCompanyDays}
            min={1}
            max={365}
            onChange={(appliedCompanyDays) => patch({ appliedCompanyDays })}
          />
        </div>
      </RuleRow>
    </div>
  );
}

function JobTrackerSync({ api }: { api: SettingsApi }) {
  const { settings, patch } = api;
  const jt = settings.jobTracker;
  return (
    <div className="sk-settings-group">
      <div className="sk-row">
        <div>
          <div className="sk-row-title">Job Tracker</div>
          <p className="sk-hint">
            Mark jobs Job Tracker knows you applied to, and send your LinkedIn applications to it. Local app only.
          </p>
        </div>
        <Switch label="Sync with Job Tracker" checked={jt.enabled} onChange={(enabled) => patch({ jobTracker: { ...jt, enabled } })} />
      </div>
      <TextField label="Job Tracker URL" value={jt.url} onCommit={(url) => patch({ jobTracker: { ...jt, url: url || DEFAULT_LF_SETTINGS.jobTracker.url } })} />
    </div>
  );
}

/** Text input saved when it loses focus, so each keystroke doesn't re-run the filter in open LinkedIn tabs. */
function TextField({ label, value, onCommit }: { label: string; value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <label className="sk-blocked">
      <span className="sk-label">{label}</span>
      <input
        className="sk-input sk-input-sm"
        dir="auto"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft.trim() !== value && onCommit(draft.trim())}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
    </label>
  );
}

const PROFILE_LISTS: readonly { key: keyof Profile; label: string; placeholder: string }[] = [
  { key: "titleTargets", label: "Titles you're after", placeholder: "Full Stack Developer" },
  { key: "stackStrong", label: "Stack you know well", placeholder: "React" },
  { key: "stackSome", label: "Stack you've used", placeholder: "MongoDB" },
  { key: "stackNone", label: "Stack you haven't used", placeholder: "Kafka" },
  { key: "blockedPrimaryLanguages", label: "Main languages to avoid", placeholder: "Java" },
  { key: "boostDomains", label: "Domains you like", placeholder: "SaaS" },
  { key: "languages", label: "Languages you speak", placeholder: "Hebrew (native)" },
];

function ProfileEditor({ profileApi }: { profileApi: ProfileApi }) {
  const { profile, patch } = profileApi;
  return (
    <div className="sk-settings-group">
      <div>
        <div className="sk-row-title">Your profile</div>
        <p className="sk-hint">What the filter and the AI scoring compare jobs against. Stored only in this browser.</p>
      </div>
      <div className="sk-row">
        <div>
          <div className="sk-row-title">Started developing</div>
          <p className="sk-hint">{`${yearsDev(profile)} years of development experience, counted from this date.`}</p>
        </div>
        <input
          type="date"
          className="sk-input sk-input-sm"
          aria-label="Date you started developing"
          value={profile.devStartDate}
          onChange={(e) => e.target.value && patch({ devStartDate: e.target.value })}
        />
      </div>
      <div className="sk-row">
        <div>
          <div className="sk-row-title">Years in tech overall</div>
          <p className="sk-hint">Including non-developer roles.</p>
        </div>
        <NumberInput
          label="Years in tech overall"
          value={profile.yearsTotalTech}
          min={0}
          max={50}
          step={0.1}
          onChange={(yearsTotalTech) => patch({ yearsTotalTech })}
        />
      </div>
      {PROFILE_LISTS.map((f) => (
        <div key={f.key} className="sk-blocked">
          <span className="sk-label">{f.label}</span>
          <WordList
            label={f.label}
            values={profile[f.key] as string[]}
            onChange={(values) => patch({ [f.key]: values })}
            placeholder={f.placeholder}
          />
        </div>
      ))}
      <TextField label="Degree" value={profile.degree} onCommit={(degree) => patch({ degree })} />
      <TextField label="Location" value={profile.location} onCommit={(location) => patch({ location })} />
      <span className="sk-label">Workplaces you'd take</span>
      <WorkplaceChecks value={profile.workplace} onChange={(workplace) => patch({ workplace })} />
    </div>
  );
}

/** Options-page "LinkedIn" section: the job filter, its rules and the profile it scores against. */
export function LinkedInSection({ onError, onSaved }: Callbacks) {
  const api = useLfSettings({ onError, onSaved });
  const profileApi = useProfile({ onError, onSaved });
  const { settings, patch } = api;

  return (
    <>
      <div className="panel sk-card">
        <div className="sk-settings-group">
          <div className="sk-row">
            <div>
              <div className="sk-row-title">Filter job listings</div>
              <p className="sk-hint">Dim or hide LinkedIn jobs that don't fit you, with the reasons on each card</p>
            </div>
            <Switch label="Filter job listings" checked={settings.enabled} onChange={(enabled) => patch({ enabled })} />
          </div>
          <div className="sk-label">Jobs that don't fit are</div>
          <Segmented label="Jobs that don't fit are" value={settings.mode} options={MODE_OPTIONS} onChange={(mode) => patch({ mode })} />
          <p className="sk-hint">{MODE_OPTIONS.find((o) => o.value === settings.mode)?.hint}</p>
        </div>
      </div>

      <div className="panel sk-card">
        <CardRules api={api} />
      </div>
      <div className="panel sk-card">
        <DetailRules api={api} profileApi={profileApi} />
      </div>
      <div className="panel sk-card">
        <TrackerRules api={api} />
      </div>
      <div className="panel sk-card">
        <JobTrackerSync api={api} />
      </div>

      <div className="panel sk-card">
        <LinkedInPresetsPanel showToast={(message, type) => (type === "negative" ? onError(message) : onSaved())} />
      </div>
      <div className="panel sk-card">
        <LinkedInTrackerPanel onError={onError} onSaved={onSaved} />
      </div>
      <div className="panel sk-card">
        <LinkedInLlmPanel onError={onError} />
      </div>

      <div className="panel sk-card">
        <ProfileEditor profileApi={profileApi} />
      </div>
    </>
  );
}
