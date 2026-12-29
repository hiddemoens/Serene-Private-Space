import { supportedBuild, isSereneSpaceId } from "./compatibility.sys.mjs";

// Protect restored tabs before the window-level script runs.
if (supportedBuild) {
  for (const module of ["session", "local-sync", "navigation-guard"]) {
    ChromeUtils.importESModule(`chrome://sine/content/serene-preview/${module}.sys.mjs`);
  }

  const { gZenSpaceRoutingManager: routing } = ChromeUtils.importESModule(
    "resource:///modules/zen/spacerouting/ZenSpaceRoutingManager.sys.mjs"
  );
  const { isPrivateRoute, openPrivateRoute } = ChromeUtils.importESModule(
    "chrome://sine/content/serene-preview/navigation-guard.sys.mjs"
  );
  const beforeAdd = routing.onBeforeAddTab;
  routing.onBeforeAddTab = function (uri, options, window) {
    if (!options.skipRoute && isPrivateRoute(uri)) {
      openPrivateRoute(window, uri);
      return { shouldEarlyExit: true };
    }
    return beforeAdd.call(this, uri, options, window);
  };

  const defaultRoute = routing.getDefaultExternalRoute;
  routing.getDefaultExternalRoute = function () {
    const destination = defaultRoute.call(this);
    return isSereneSpaceId(destination) ? "most-recent-space" : destination;
  };
  const redirect = routing.getRedirectTargetWorkspaceId;
  routing.getRedirectTargetWorkspaceId = function (uri, current, ...args) {
    return isSereneSpaceId(current) || isPrivateRoute(uri) ? null : redirect.call(this, uri, current, ...args);
  };
}
