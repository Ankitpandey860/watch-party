// ============================================================================================
//  MEDIA PROVIDER REGISTRATION + CONFIGURATION  (the only file to edit to add/remove a source)
// ============================================================================================
//  ADD a provider    1) create providers/<yourProvider>.js (see providers/internetArchive.js)
//                    2) import it below and add ONE entry to MEDIA_PROVIDERS
//  REMOVE a provider delete its entry (and optionally its file) - or just set `enabled: false`
//  ENABLE/DISABLE    set `enabled` below, or override at deploy time without code changes:
//                      MEDIA_PROVIDERS=internet_archive,my_library   (only these are enabled; order is irrelevant)
//                      MEDIA_PROVIDERS_DISABLED=my_library           (these are disabled)
//  Nothing else (MediaService, routes, room logic, the frontend) mentions individual providers.
//
//  Per entry:   id            unique, lowercase_with_underscores
//               displayName   shown in the UI
//               enabled       default on/off
//               priority      lower numbers are listed first
//  Per-provider settings (API keys, URLs, files) live in ENVIRONMENT variables that the adapter declares
//  (requiredEnv / optionalEnv). The registry passes the adapter ONLY the variables it declared.
// ============================================================================================
import internetArchive from "./providers/internetArchive.js";
import userLibrary from "./providers/userLibrary.js";

export const MEDIA_PROVIDERS = [
  { adapter: internetArchive, config: { id: "internet_archive", displayName: "Internet Archive (public domain)", enabled: true, priority: 10 } },
  { adapter: userLibrary, config: { id: "my_library", displayName: "My library", enabled: true, priority: 20 } }, // inactive until MEDIA_LIBRARY_FILE is set
];
