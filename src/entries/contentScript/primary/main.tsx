import "../../enableDevHmr";
import { initializeAutocomplete } from "../../../content/macroAutocomplete";
import { initializeCareerAutofill } from "../../../content/careerAutofill";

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
