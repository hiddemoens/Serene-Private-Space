import { isPending } from "./session.sys.mjs";

const { ZenSpacesSyncModel: model } = ChromeUtils.importESModule(
  "resource:///modules/zen/ZenSpacesSyncModel.sys.mjs"
);
const { ZenSpacesSyncApplier: applier } = ChromeUtils.importESModule(
  "resource:///modules/zen/ZenSpacesSyncApplier.sys.mjs"
);
const mask = "chrome://sine/content/serene-preview/mask.svg";
const localSpaceIds = new Set(JSON.parse(
  Services.prefs.getStringPref("sine.serene-private-space.local-space-ids", "[]")
));

export function rememberLocalSpace(id) {
  if (localSpaceIds.has(id)) return;
  localSpaceIds.add(id);
  Services.prefs.setStringPref(
    "sine.serene-private-space.local-space-ids", JSON.stringify([...localSpaceIds])
  );
  model.invalidate();
}

const isLocalSpace = record => record.kind === "space" && record.data.icon === mask;
const projections = model.projections;
const filteredMaps = new WeakMap();
model.projections = function () {
  const source = projections.call(this);
  for (const [id, record] of source) {
    if (isLocalSpace(record)) rememberLocalSpace(id);
  }
  if (filteredMaps.has(source)) return filteredMaps.get(source);
  const localContainers = new Set();
  for (const [id, record] of source) {
    if (record.kind === "container" && (
      record.data.name?.startsWith("Serene Temporary {") ||
      isPending(this.contextIdForGuid(id))
    )) {
      localContainers.add(id);
    }
  }

  const result = new Map(source);
  for (const [id, record] of source) {
    const { data } = record;
    if (localSpaceIds.has(id) || localSpaceIds.has(data.workspaceUuid) ||
        localContainers.has(id) || localContainers.has(data.containerGuid)) {
      result.delete(id);
    }
  }
  const layout = result.get("layout");
  if (layout) {
    const essentials = Object.fromEntries(
      Object.entries(layout.data.essentials).filter(([id]) => !localContainers.has(id))
        .map(([id, tabs]) => [id, tabs.filter(tab => result.has(tab))])
    );
    result.set("layout", {
      ...layout,
      data: { ...layout.data, spaces: layout.data.spaces.filter(id => !localSpaceIds.has(id)), essentials },
    });
  }
  filteredMaps.set(source, result);
  return result;
};

const applyBatch = applier.applyBatch;
applier.applyBatch = function (records, ...args) {
  return applyBatch.call(this, records.filter(record =>
    !localSpaceIds.has(record.id) &&
    !(record.cleartext && isLocalSpace(record.cleartext))
  ), ...args);
};

// Firefox's separate Open Tabs sync reads live browser tabs directly.
const { TabProvider } = ChromeUtils.importESModule("resource://services-sync/engines/tabs.sys.mjs");
const collectTabs = TabProvider.getAllTabsWithEstimatedMax;
TabProvider.getAllTabsWithEstimatedMax = async function (...args) {
  const hidden = new WeakMap();
  for (const window of this.getOrderedNonPrivateWindows()) {
    const privateIndices = new Set();
    Array.from(window.gBrowser.tabs).forEach((tab, index) => {
      if (isPending(Number(tab.getAttribute("usercontextid"))) ||
          localSpaceIds.has(tab.getAttribute("zen-workspace-id"))) {
        privateIndices.add(index);
      }
    });
    hidden.set(window, privateIndices);
  }
  const collected = await collectTabs.apply(this, args);
  collected.tabs = collected.tabs.filter(tab => {
    const index = Number(tab.windowId.slice("window-".length));
    return !hidden.get(collected.orderedWindows[index])?.has(tab.index);
  });
  collected.referencedWindowIds = new Set(collected.tabs.map(tab => tab.windowId));
  collected.referencedGroupIds = new Set(collected.tabs.map(tab => tab.tabGroupId).filter(Boolean));
  return collected;
};
