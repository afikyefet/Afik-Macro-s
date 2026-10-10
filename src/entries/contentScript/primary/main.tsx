import "../../enableDevHmr";
import { initializeAutocomplete } from "../../../content/macroAutocomplete";
import { initializeCareerAutofill } from "../../../content/careerAutofill";
import { initializeLinkedInJobs } from "../../../content/linkedinJobs";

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
