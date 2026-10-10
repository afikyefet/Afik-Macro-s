import "../../enableDevHmr";
import { initializeAutocomplete } from "../../../content/macroAutocomplete";
import { initializeCareerAutofill } from "../../../content/careerAutofill";
import { initializeLinkedInJobs } from "../../../content/linkedinJobs";
import { startParamProbe } from "../../../content/linkedin/paramProbe";
import { isLinkedInHost } from "../../../utils/jobHistory";

// Initialize macro autocomplete system
try {
  initializeAutocomplete();
} catch (error) {
  console.error('Failed to initialize autocomplete:', error);
}

// Initialize career form autofill
initializeCareerAutofill().catch((error) => {
  console.error('Failed to initialize career autofill:', error);
});

// Color-code viewed / applied LinkedIn jobs (no-op on other sites)
initializeLinkedInJobs().catch((error) => {
  console.error('Failed to initialize LinkedIn job highlighting:', error);
});

// Dev builds only: log how LinkedIn's filter UI changes search params, to verify src/utils/linkedinUrl.ts
if (import.meta.env.MODE === "development" && window.top === window && isLinkedInHost(location.hostname)) {
  startParamProbe();
}
