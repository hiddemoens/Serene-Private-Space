const { ContextualIdentityService: containers } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs"
);

const preference = "sine.serene-private-space.pending-cleanup";
const prefix = "Serene Temporary ";
const pending = new Map(JSON.parse(Services.prefs.getStringPref(preference, "[]")));

function save() {
  Services.prefs.setStringPref(preference, JSON.stringify([...pending]));
  Services.prefs.savePrefFile(null);
}

export function startSession() {
  const name = prefix + Services.uuid.generateUUID();
  const { userContextId } = containers.create(name, "circle", "purple");
  pending.set(userContextId, name);
  save();
  return userContextId;
}

export async function clearSession(id) {
  const name = pending.get(id);
  if (!name) return;
  const identity = containers.getPublicIdentityFromId(id);
  if (identity && identity.name !== name) return;

  const failed = await new Promise(resolve => {
    Services.clearData.deleteDataFromOriginAttributesPattern(
      { userContextId: id }, { onDataDeleted: resolve }
    );
  });
  if (failed) throw new Error("Serene could not clear all scoped website data: " + failed);

  if (identity) containers.remove(id);
  pending.delete(id);
  save();
}

export function isPending(id) {
  return pending.has(id);
}

export const abandoned = [...pending.keys()];

// Keep SessionStore and Zen's sidebar snapshots from persisting the tab's
// URL, form state or session storage. Retain the ID for abandoned-tab cleanup.
const { TabState } = ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/TabState.sys.mjs"
);
const collect = TabState.collect;
TabState.collect = function (tab, ...args) {
  const id = Number(tab.getAttribute("usercontextid"));
  if (isPending(id)) {
    return { entries: [], hidden: tab.hidden, userContextId: id, lastAccessed: tab.lastAccessed };
  }
  return collect.call(this, tab, ...args);
};

Services.obs.addObserver(browser => {
  if (isPending(Number(browser.getAttribute("usercontextid")))) {
    browser.setAttribute("disableglobalhistory", "true");
  }
}, "tabbrowser-browser-element-will-be-inserted");
