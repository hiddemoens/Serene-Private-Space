import { supportedBuild } from "./compatibility.sys.mjs";

// Protect restored tabs before the window-level script runs.
if (supportedBuild) {
  for (const module of ["session", "local-sync", "navigation-guard"]) {
    ChromeUtils.importESModule(`chrome://sine/content/serene-preview/${module}.sys.mjs`);
  }
}
