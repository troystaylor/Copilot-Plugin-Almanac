// Display names for catalog categories. The catalog reports categories as identifiers such as "ITAdmin" or
// "NewsWeather", which read badly once split into words, so the ones that need it are renamed here.
const LABELS = new Map([
  ["itadmin", "IT admin"],
  ["it admin", "IT admin"],
  ["news weather", "News and weather"],
  ["newsweather", "News and weather"],
  ["utilities tools", "Utilities and tools"],
  ["utilitiestools", "Utilities and tools"],
]);

export const categoryLabel = (name) => LABELS.get(String(name).trim().toLowerCase()) ?? name;

/** A plugin's categories with display names applied and duplicates removed. */
export const labelTags = (tags = []) => [...new Set(tags.map(categoryLabel))];
