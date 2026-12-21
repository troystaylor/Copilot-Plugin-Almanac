// Where the weekly-digest signup form posts. This is the Function app in subscriptions/ (see infra/deploy-subscriptions.ps1).
export const SUBSCRIBE_URL = "https://func-almanac-subs.azurewebsites.net/api/subscribe";

// The form is hidden until the sender domain (mail.pluginalmanac.com) is verified, so subscribers never get mail from
// the temporary Azure address.
export const SUBSCRIBE_ENABLED = false;

// Anonymous usage counts in Application Insights (see src/analytics.ts). The instrumentation key only allows sending
// events, so it is safe to publish. Events are dropped by the browser code for Do Not Track, bots and localhost.
export const ANALYTICS_ENABLED = true;
export const ANALYTICS_KEY = "91fe9926-a940-450f-8c29-28a0cc8f8b9b";
export const ANALYTICS_ENDPOINT = "https://eastus2-3.in.applicationinsights.azure.com/v2/track";
