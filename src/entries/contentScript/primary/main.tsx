import "../../enableDevHmr";
import { initializeAutocomplete } from "../../../content/macroAutocomplete";
import { initializeCareerAutofill } from "../../../content/careerAutofill";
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

// LinkedIn job highlighting and filter. Loaded only on LinkedIn's top frame: this script runs in every frame of every page.
if (window.top === window && isLinkedInHost(location.hostname)) {
  import("../../../content/linkedinJobs")
    .then(({ initializeLinkedInJobs }) => initializeLinkedInJobs())
    .catch((error) => {
      console.error('Failed to initialize LinkedIn jobs:', error);
    });

  // Dev builds only: log how LinkedIn's filter UI changes search params, to verify src/utils/linkedinUrl.ts
  if (import.meta.env.MODE === "development") {
    import("../../../content/linkedin/paramProbe").then(({ startParamProbe }) => startParamProbe());
  }
}
