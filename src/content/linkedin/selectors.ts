/**
 * Every LinkedIn DOM selector Snapkey uses, in one place: when LinkedIn ships new markup, this is the file to fix.
 * Prefer data attributes and ARIA; LinkedIn's hashed class names change with every deploy.
 * Array fields are tried in order, first non-empty match wins. Card parsing falls back to text order when all miss.
 */
export const SELECTORS = {
  /** Classic search, collections and job view: the <li> keeps the job id even before LinkedIn renders the card into it. */
  listItem: "li[data-occludable-job-id]",
  card: "li[data-occludable-job-id], .job-card-container[data-job-id]",
  /**
   * New search layout (/jobs/search-results/): hashed classes, no job links inside cards. The card is the outermost
   * element with this componentkey (LinkedIn nests a second one inside); the job id is the key's suffix.
   * Lines: title, company, location, then insight and footer text ("Viewed", "Applied", "Saved", "Easy Apply").
   */
  newLayoutCard: '[componentkey^="job-card-component-ref-"]',
  newLayoutCardPrefix: "job-card-component-ref-",
  jobLink: 'a[href*="/jobs/view/"]',

  title: [".job-card-list__title--link strong", ".job-card-list__title--link", ".job-card-container__link"],
  company: [
    ".artdeco-entity-lockup__subtitle",
    ".job-card-container__primary-description",
    ".job-card-container__company-name",
  ],
  location: [".job-card-container__metadata-wrapper li", ".artdeco-entity-lockup__caption"],
  /** LinkedIn's footer "Viewed" / "Applied" state. */
  badge: ".job-card-container__footer-job-state",
  /** Text that isn't shown as a line of the card: screen-reader duplicates and button labels. */
  skipText: ".visually-hidden, script, style, button",

  detailPane: ".scaffold-layout__detail, .jobs-search__job-details",
  /**
   * Job description of the open job; both layouts render it lazily, after the rest of the pane.
   * New layout: one <p> per paragraph, then "Requirements added by the job poster" as "• …" lines.
   */
  description: [
    '[componentkey^="JobDetails_AboutTheJob_"] [data-testid="expandable-text-box"]',
    '[componentkey^="JobDetails_AboutTheJob_"]',
    "#job-details",
    ".jobs-description__container",
  ],
  /** New layout: the description container's key ends with the job id it shows. */
  newLayoutDescriptionPrefix: "JobDetails_AboutTheJob_",
  /** Success banner that replaces the Apply button once you've applied. */
  appliedBanner: ".jobs-s-apply .artdeco-inline-feedback--success",
} as const;
