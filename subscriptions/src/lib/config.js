// Settings come from the Function app's application settings. Nothing secret is needed: storage and email use the
// app's managed identity.
const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`The application setting ${name} is not set.`);
  return value;
};

module.exports = {
  site: () => (process.env.SITE_URL ?? "https://pluginalmanac.com").replace(/\/$/, ""),
  /** Public base URL of this Function app, used in the links inside emails. */
  apiBase: () => required("API_BASE").replace(/\/$/, ""),
  storageAccount: () => required("STORAGE_ACCOUNT"),
  acsEndpoint: () => required("ACS_ENDPOINT").replace(/\/$/, ""),
  mailFrom: () => required("MAIL_FROM"),
  contactEmail: () => process.env.CONTACT_EMAIL ?? "troy@troystaylor.com",
  allowedOrigin: () => process.env.ALLOWED_ORIGIN ?? "https://pluginalmanac.com",
  /** Confirmation emails allowed per day across all visitors, so the form cannot be used to flood anyone. */
  dailyConfirmationCap: () => Number(process.env.DAILY_CONFIRMATION_CAP ?? 300),
  /** Confirmation or change emails allowed per day to any one address, whoever asks. */
  dailyEmailsPerAddress: () => Number(process.env.DAILY_EMAILS_PER_ADDRESS ?? 3),
  /** Signup requests allowed per visitor address per hour. */
  hourlyRequestsPerIp: () => Number(process.env.HOURLY_REQUESTS_PER_IP ?? 5),
};
