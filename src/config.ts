// Where the weekly-digest signup form posts. This is the Function app in subscriptions/ (see infra/deploy-subscriptions.ps1).
export const SUBSCRIBE_URL = "https://func-almanac-subs.azurewebsites.net/api/subscribe";

// The form is hidden until the sender domain (mail.pluginalmanac.com) is verified, so subscribers never get mail from
// the temporary Azure address.
export const SUBSCRIBE_ENABLED = false;
