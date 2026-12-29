// ==UserScript==
// @name Serene Private Space
// @include main
// ==/UserScript==

(async function installSereneDemo() {
  if (window.sereneSpaceDemoLoading) return;
  window.sereneSpaceDemoLoading = true;
  await window.delayedStartupPromise;
  const spaces = window.gZenWorkspaces;
  if (!spaces || spaces.isPrivateWindow) return;

  // Zen restores Spaces after browser-delayed-startup-finished.
  let previous;
  for (let attempt = 0; attempt < 120; attempt++) {
    previous = spaces.getActiveWorkspace();
    if (previous && spaces.activeWorkspaceElement) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!previous || !spaces.activeWorkspaceElement || !spaces.workspaceEnabled) return;
  const browser = window.gBrowser;
  const { supportedBuild, supportedVersion, mask, isSereneSpace } = ChromeUtils.importESModule(
    "chrome://sine/content/serene-preview/compatibility.sys.mjs"
  );
  const existing = spaces.getWorkspaces().find(isSereneSpace);
  const required = [
    [spaces, "createAndSaveWorkspace"], [spaces, "changeWorkspace"],
    [spaces, "removeWorkspace"], [spaces, "saveWorkspace"], [spaces, "reorderWorkspace"],
    [spaces, "propagateWorkspaces"], [spaces, "moveTabsToWorkspace"],
    [spaces, "_shouldShowTab"], [spaces, "shouldBlockTabSelection"],
    [browser, "addTab"], [browser, "adoptTab"], [browser, "replaceTabWithWindow"],
    [window.gZenGlanceManager, "openGlance"],
    [window.gZenFolders, "createFolder"], [window.gZenFolders, "changeFolderToSpace"],
    [browser, "addTabGroup"], [browser, "removeTabGroup"],
    ...["openURI", "createContentWindow", "openURIInFrame", "createContentWindowInFrame"]
      .map(method => [window.browserDOMWindow, method]),
  ];

  async function unavailable() {
    // Hide an older installed instance immediately, including while its
    // normal removal is still updating the switcher.
    if (existing) {
      const selector = `[zen-workspace-id="${CSS.escape(existing.uuid)}"]`;
      const style = document.createElementNS("http://www.w3.org/1999/xhtml", "style");
      style.textContent = `${selector} { display: none !important; }`;
      document.documentElement.append(style);
      const regular = spaces.getWorkspaces().find(space => !isSereneSpace(space));
      if (regular && spaces.activeWorkspace === existing.uuid) await spaces.changeWorkspace(regular);
      await spaces.removeWorkspace?.(existing.uuid);
      style.remove();
    }
    const box = window.gNotificationBox;
    await box?.appendNotification("serene-unsupported", {
      label: `Serene Private Space is disabled. This version supports Zen ${supportedVersion}.`,
      priority: box.PRIORITY_WARNING_MEDIUM,
    });
  }

  if (!supportedBuild || required.some(([object, method]) => typeof object?.[method] !== "function")) {
    await unavailable();
    return;
  }

  let sessions, guard, sync;
  try {
    sessions = ChromeUtils.importESModule("chrome://sine/content/serene-preview/session.sys.mjs");
    guard = ChromeUtils.importESModule("chrome://sine/content/serene-preview/navigation-guard.sys.mjs");
    sync = ChromeUtils.importESModule("chrome://sine/content/serene-preview/local-sync.sys.mjs");
  } catch (error) {
    await unavailable();
    throw error;
  }

  const restore = [];
  function replace(object, method, replacement) {
    const original = object[method];
    object[method] = replacement;
    restore.push(() => {
      if (object[method] === replacement) object[method] = original;
    });
  }

  const serene = existing ?? await spaces.createAndSaveWorkspace("Private Space", mask);
  if (existing?.name === "Serene Demo") {
    existing.name = "Private Space";
    await spaces.saveWorkspace(existing);
  }
  if (!serene || !previous) return;
  sync.rememberLocalSpace(serene.uuid);

  const saveWorkspace = spaces.saveWorkspace;
  replace(spaces, "saveWorkspace", function (space, position = {}) {
    if (space.uuid !== serene.uuid && !this.getWorkspaceFromId(space.uuid)) {
      const order = this.getWorkspaces();
      const last = order.at(-1);
      const hasEarlierPosition =
        order.some(item => item.uuid === position.insertBeforeId) ||
        order.some(item => item.uuid !== serene.uuid && item.uuid === position.insertAfterId);
      if (last?.uuid === serene.uuid && !hasEarlierPosition) {
        position = { ...position, insertAfterId: null, insertBeforeId: serene.uuid };
      }
    }
    return saveWorkspace.call(this, space, position);
  });

  const reorderWorkspace = spaces.reorderWorkspace;
  replace(spaces, "reorderWorkspace", function (id, index) {
    const order = this.getWorkspaces();
    const privateIndex = order.findIndex(space => space.uuid === serene.uuid);
    if (privateIndex >= 0) {
      const lastIndex = order.length - 1;
      if (id === serene.uuid) index = lastIndex;
      else if (index === lastIndex && privateIndex === lastIndex) index--;
    }
    return reorderWorkspace.call(this, id, index);
  });

  const propagateWorkspaces = spaces.propagateWorkspaces;
  replace(spaces, "propagateWorkspaces", function (order) {
    const index = order.findIndex(space => space.uuid === serene.uuid);
    if (index >= 0 && index < order.length - 1) {
      order = [...order.slice(0, index), ...order.slice(index + 1), order[index]];
    }
    return propagateWorkspaces.call(this, order);
  });

  await spaces.reorderWorkspace(serene.uuid, spaces.getWorkspaces().length - 1);

  if (previous.uuid !== serene.uuid && spaces.activeWorkspace === serene.uuid) {
    await spaces.changeWorkspace(previous);
  }

  const tabContainerId = tab => Number(tab.getAttribute("usercontextid"));
  for (const tab of Array.from(spaces.allStoredTabs)) {
    if (sessions.abandoned.includes(tabContainerId(tab))) {
      browser.removeTab(tab, { animate: false, skipSessionStore: true });
    }
  }
  await Promise.all(sessions.abandoned.map(id => sessions.clearSession(id)));

  let currentId = null;
  const isActive = () => spaces.activeWorkspace === serene.uuid;
  const notifyBlocked = () => guard.blockNavigation(window);
  guard.protectWindow(window, serene.uuid, () => currentId);

  const addTab = browser.addTab;
  replace(browser, "addTab", function (uri, options = {}) {
    const openerId = options.openWindowInfo?.originAttributes.userContextId ??
      options.openerBrowser?.browsingContext?.originAttributes.userContextId ??
      options.triggeringPrincipal?.originAttributes.userContextId;
    const destination = options.zenWorkspaceId ?? spaces.activeWorkspace;
    if (sessions.isPending(openerId) && (!isActive() || openerId !== currentId)) {
      notifyBlocked();
      return null;
    }
    if (!options._forZenEmptyTab && (destination === serene.uuid || sessions.isPending(openerId))) {
      currentId ??= sessions.startSession();
      options = {
        ...options,
        essential: false,
        pinned: false,
        skipRoute: true,
        userContextId: currentId,
        zenWorkspaceId: serene.uuid,
      };
    }
    return addTab.call(this, uri, options);
  });

  // Zen Glance and cross-window transfers can create or reuse browsers
  // outside addTab. Keep these actions inside the regular browsing workflow.
  const folders = window.gZenFolders;
  const createFolder = folders.createFolder;
  replace(folders, "createFolder", function (tabs = [], options = {}) {
    if ((options.workspaceId ?? spaces.activeWorkspace) === serene.uuid ||
        tabs.some(tab => sessions.isPending(tabContainerId(tab)))) {
      notifyBlocked();
      return null;
    }
    return createFolder.call(this, tabs, options);
  });

  const folderToSpace = folders.changeFolderToSpace;
  replace(folders, "changeFolderToSpace", function (folder, destination, options) {
    if (destination === serene.uuid || folder?.getAttribute("zen-workspace-id") === serene.uuid) {
      notifyBlocked();
      return;
    }
    return folderToSpace.call(this, folder, destination, options);
  });

  const addTabGroup = browser.addTabGroup;
  replace(browser, "addTabGroup", function (tabs, ...args) {
    if (isActive() || tabs?.some(tab => sessions.isPending(tabContainerId(tab)))) {
      notifyBlocked();
      return null;
    }
    return addTabGroup.call(this, tabs, ...args);
  });

  // Older previews could leave folders behind. Preserve actual regular
  // tabs by moving their folders back to a normal Space.
  async function clearPrivateFolders() {
    const regular = spaces.getWorkspaces().find(space => space.uuid !== serene.uuid);
    for (const group of Array.from(spaces.allTabGroups)) {
      if (!group.isConnected || group.getAttribute("zen-workspace-id") !== serene.uuid) continue;
      if (group.tabs.some(tab => !tab.hasAttribute("zen-empty-tab") &&
          !sessions.isPending(tabContainerId(tab)))) {
        if (regular && group.isZenFolder) folderToSpace.call(folders, group, regular.uuid);
        continue;
      }
      for (const tab of group.tabs.filter(tab => tab.hasAttribute("zen-empty-tab"))) {
        browser.removeTab(tab, { animate: false, skipSessionStore: true });
      }
      if (group.isConnected) await browser.removeTabGroup(group, {
        skipSessionStore: true, skipPermitUnload: true,
      });
    }
  }

  const glance = window.gZenGlanceManager;
  const openGlance = glance.openGlance;
  replace(glance, "openGlance", function (options, ...args) {
    if (isActive() || sessions.isPending(options?.triggeringPrincipal?.originAttributes.userContextId)) {
      notifyBlocked();
      return;
    }
    return openGlance.call(this, options, ...args);
  });

  const moveTabs = spaces.moveTabsToWorkspace;
  replace(spaces, "moveTabsToWorkspace", function (tabs, destination, options) {
    const allowed = tabs.filter(tab => tab.hasAttribute("zen-empty-tab") ||
      (destination === serene.uuid) === sessions.isPending(tabContainerId(tab)));
    if (allowed.length !== tabs.length) notifyBlocked();
    return moveTabs.call(this, allowed, destination, options);
  });

  const adoptTab = browser.adoptTab;
  replace(browser, "adoptTab", function (tab, options) {
    if (sessions.isPending(tabContainerId(tab)) || isActive() || options?.zenWorkspaceId === serene.uuid) {
      notifyBlocked();
      return null;
    }
    return adoptTab.call(this, tab, options);
  });

  const detachTab = browser.replaceTabWithWindow;
  replace(browser, "replaceTabWithWindow", function (tab, ...args) {
    if (sessions.isPending(tabContainerId(tab))) {
      notifyBlocked();
      return null;
    }
    return detachTab.call(this, tab, ...args);
  });

  const domWindow = window.browserDOMWindow;
  for (const method of ["openURI", "createContentWindow", "openURIInFrame", "createContentWindowInFrame"]) {
    const original = domWindow[method];
    replace(domWindow, method, function (uri, opener, where, flags, ...args) {
      const openerId = opener?.originAttributes?.userContextId ??
        opener?.openerOriginAttributes?.userContextId ??
        opener?.triggeringPrincipal?.originAttributes.userContextId;
      if (sessions.isPending(openerId) &&
          (!isActive() || openerId !== currentId || where === Ci.nsIBrowserDOMWindow.OPEN_NEWWINDOW ||
           where === Ci.nsIBrowserDOMWindow.OPEN_DEFAULTWINDOW)) {
        notifyBlocked();
        return null;
      }
      return original.call(this, uri, opener, where, flags, ...args);
    });
  }

  const shouldShowTab = spaces._shouldShowTab;
  replace(spaces, "_shouldShowTab", function (tab, spaceId, ...args) {
    if (spaceId === serene.uuid && tab && !tab.hasAttribute("zen-empty-tab") &&
        tabContainerId(tab) !== currentId) {
      return false;
    }
    return shouldShowTab.call(this, tab, spaceId, ...args);
  });

  const blockTabSelection = spaces.shouldBlockTabSelection;
  replace(spaces, "shouldBlockTabSelection", function (tab) {
    if (this.activeWorkspace === serene.uuid && tab &&
        !tab.hasAttribute("zen-empty-tab") && tabContainerId(tab) !== currentId) {
      return true;
    }
    return blockTabSelection.call(this, tab);
  });

  window.addEventListener("unload", () => {
    if (currentId !== null) sessions.clearSession(currentId).catch(console.error);
  }, { once: true });

  async function endSession(tabs = Array.from(spaces.allStoredTabs)) {
    const endingId = currentId;
    currentId = null;
    if (endingId === null) {
      await clearPrivateFolders();
      return;
    }
    for (const tab of tabs) {
      if (tabContainerId(tab) === endingId) {
        browser.removeTab(tab, { animate: false, skipSessionStore: true });
      }
    }
    await clearPrivateFolders();
    await sessions.clearSession(endingId);
  }

  const changeWorkspace = spaces.changeWorkspace;
  replace(spaces, "changeWorkspace", async function (...args) {
    const wasPrivate = this.activeWorkspace === serene.uuid;
    const tabs = wasPrivate ? Array.from(this.allStoredTabs) : [];
    const result = await changeWorkspace.apply(this, args);
    if (wasPrivate && this.activeWorkspace !== serene.uuid) await endSession(tabs);
    return result;
  });

  async function stop() {
    const regular = spaces.getWorkspaces().find(space => space.uuid !== serene.uuid);
    if (regular && isActive()) await spaces.changeWorkspace(regular);
    await endSession();
    restore.reverse().forEach(undo => undo());
    guard.releaseWindow(window);
    delete window.sereneSpaceDemo;
    delete window.sereneSpaceDemoLoading;
  }

  await clearPrivateFolders();
  window.sereneSpaceDemo = { serene, previous, changeWorkspace, stop };
  const { default: manager } = ChromeUtils.importESModule(
    "chrome://userscripts/content/core/manager.sys.mjs"
  );
  manager.addUnloadListener("chrome://sine/content/serene-preview/lifecycle", null, async () => {
    const running = Array.from(Services.wm.getEnumerator("navigator:browser"))
      .filter(candidate => candidate.sereneSpaceDemo);
    await Promise.all(running.map(candidate => candidate.sereneSpaceDemo.stop()));
    const owner = running.find(candidate => candidate.gZenWorkspaces.getWorkspaceFromId(serene.uuid));
    if (owner) await owner.gZenWorkspaces.removeWorkspace(serene.uuid);
  });
})().catch(error => console.error("Serene Private Space setup failed", error));
