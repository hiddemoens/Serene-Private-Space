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
  const { supportedBuild, supportedVersion, mask, isSereneSpace, findSereneSpaces } = ChromeUtils.importESModule(
    "chrome://sine/content/serene-preview/compatibility.sys.mjs"
  );
  const [existing, ...duplicates] = findSereneSpaces(spaces.getWorkspaces());
  const required = [
    [spaces, "createAndSaveWorkspace"], [spaces, "changeWorkspace"],
    [spaces, "removeWorkspace"], [spaces, "saveWorkspace"], [spaces, "reorderWorkspace"],
    [spaces, "propagateWorkspaces"], [spaces, "moveTabsToWorkspace"],
    [spaces, "_shouldShowTab"], [spaces, "shouldBlockTabSelection"],
    [browser, "addTab"], [browser, "adoptTab"], [browser, "replaceTabWithWindow"],
    [window.gZenThemePicker, "openThemePicker"], [window.gZenGlanceManager, "openGlance"], [window.gZenTabRenamer, "start"],
    [window.gZenFolders, "createFolder"], [window.gZenFolders, "changeFolderToSpace"],
    [browser, "addTabGroup"], [browser, "removeTabGroup"],
    ...["openURI", "createContentWindow", "openURIInFrame", "createContentWindowInFrame"]
      .map(method => [window.browserDOMWindow, method]),
  ];

  async function unavailable() {
    window.sereneSpaceUnavailable = true;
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
  if (!serene || !previous) return;
  sync.rememberLocalSpace(serene.uuid);

  // Older versions rediscovered the Space by its editable icon. Remove
  // empty duplicates while preserving anything that now contains user data.
  for (const duplicate of duplicates) {
    const hasContent = Array.from(Services.wm.getEnumerator("navigator:browser")).some(candidate => {
      const manager = candidate.gZenWorkspaces;
      return manager?.allStoredTabs?.some(tab =>
        tab.getAttribute("zen-workspace-id") === duplicate.uuid && !tab.hasAttribute("zen-empty-tab")
      ) || manager?.allTabGroups?.some(group =>
        group.getAttribute("zen-workspace-id") === duplicate.uuid
      );
    });
    if (hasContent || !spaces.getWorkspaceFromId(duplicate.uuid)) continue;
    if (spaces.activeWorkspace === duplicate.uuid) await spaces.changeWorkspace(serene);
    await spaces.removeWorkspace(duplicate.uuid);
  }

  const theme = structuredClone(serene.theme);
  const protectedSpaces = new WeakSet();
  function restoreIdentity(space) {
    if (!protectedSpaces.has(space)) {
      for (const [property, value] of Object.entries({ name: "Private Space", icon: mask })) {
        Object.defineProperty(space, property, {
          configurable: true, enumerable: true,
          get: () => value,
          set: () => {},
        });
      }
      protectedSpaces.add(space);
    }
    space.theme = structuredClone(theme);
    space.containerTabId = 0;
    delete space.locked;
  }
  const needsRepair = serene.name !== "Private Space" || serene.icon !== mask ||
    serene.containerTabId || serene.locked;
  restoreIdentity(serene);
  if (needsRepair) spaces.saveWorkspace(serene);

  const libraryCard = `.zen-library-space[data-uuid="${CSS.escape(serene.uuid)}"]`;
  const libraryStyle = document.createElementNS("http://www.w3.org/1999/xhtml", "style");
  const displayOnly = libraryCard + " :is(.zen-library-space-icon, .zen-library-space-name)";
  libraryStyle.textContent =
    libraryCard + ' :is([data-l10n-id="library-spaces-theme-button"],' +
    ' [data-l10n-id="library-spaces-move-button"]) { display: none !important; } ' +
    displayOnly + ':disabled { opacity: 1; pointer-events: none; } ' +
    libraryCard + ' .zen-library-space-footer { justify-content: flex-end !important; }';
  document.documentElement.append(libraryStyle);
  function disableLibraryEditors() {
    for (const button of document.querySelectorAll(displayOnly)) button.disabled = true;
  }
  const libraryObserver = new MutationObserver(disableLibraryEditors);
  libraryObserver.observe(document.documentElement, { subtree: true, childList: true });
  disableLibraryEditors();
  restore.push(() => {
    libraryObserver.disconnect();
    libraryStyle.remove();
    for (const button of document.querySelectorAll(displayOnly)) button.disabled = false;
  });

  let menuTargetsPrivate = false;
  const menu = document.getElementById("zenWorkspaceMoreActions");
  const controls = [
    "context_zenEditWorkspace", "context_zenEditWorkspaceIcon", "context_zenChangeWorkspaceTheme",
    "context_zenWorkspacesOpenInContainerTab", "context_zenSpaceLock",
    "context_zenShareWorkspace", "context_zenDeleteWorkspace",
  ];
  const hiddenStates = new Map();
  function restoreMenu() {
    for (const [item, hidden] of hiddenStates) item.hidden = hidden;
    hiddenStates.clear();
    menu?.removeAttribute("serene-managed");
  }

  function updateManagedMenu(event) {
    if (event.target !== menu) return;
    const target = menu.triggerNode || menu.anchorNode || event.explicitOriginalTarget;
    const anchor = target?.closest?.("[zen-workspace-id]");
    menuTargetsPrivate = (anchor?.getAttribute("zen-workspace-id") ?? spaces.activeWorkspace) === serene.uuid;
    if (!menuTargetsPrivate) return;
    menu.setAttribute("serene-managed", "true");
    for (const id of controls) {
      const item = document.getElementById(id);
      if (!item) continue;
      hiddenStates.set(item, item.hidden);
      item.hidden = true;
    }
  }

  function onMenuHidden(event) {
    if (event.target === menu) restoreMenu();
  }
  menu?.addEventListener("popupshowing", updateManagedMenu);
  menu?.addEventListener("popuphidden", onMenuHidden);
  restore.push(() => {
    restoreMenu();
    menu?.removeEventListener("popupshowing", updateManagedMenu);
    menu?.removeEventListener("popuphidden", onMenuHidden);
  });

  const renamer = window.gZenTabRenamer;
  const startRename = renamer.start;
  replace(renamer, "start", function (event, ...args) {
    const indicator = event?.target?.closest(".zen-current-workspace-indicator-name");
    if (indicator?.closest("[zen-workspace-id]")?.getAttribute("zen-workspace-id") === serene.uuid) {
      return;
    }
    return startRename.call(this, event, ...args);
  });

  const changeWorkspaceIcon = spaces.changeWorkspaceIcon;
  replace(spaces, "changeWorkspaceIcon", function (...args) {
    const editingPrivate = menu?.state === "open" || menu?.state === "showing"
      ? menuTargetsPrivate : this.activeWorkspace === serene.uuid;
    if (!editingPrivate) return changeWorkspaceIcon.apply(this, args);
  });

  const removeWorkspace = spaces.removeWorkspace;
  replace(spaces, "removeWorkspace", function (id) {
    if (id === serene.uuid) return Promise.resolve();
    return removeWorkspace.call(this, id);
  });

  const saveWorkspace = spaces.saveWorkspace;
  replace(spaces, "saveWorkspace", function (space, position = {}) {
    if (space.uuid === serene.uuid) restoreIdentity(space);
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
    if (index >= 0) {
      restoreIdentity(order[index]);
      if (index < order.length - 1) {
        order = [...order.slice(0, index), ...order.slice(index + 1), order[index]];
      }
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
  const themePicker = window.gZenThemePicker;
  const openThemePicker = themePicker.openThemePicker;
  replace(themePicker, "openThemePicker", function (...args) {
    if (!isActive()) return openThemePicker.apply(this, args);
  });
  const regularDestination = () => spaces.getWorkspaces().find(space => !isSereneSpace(space));
  guard.protectWindow(window, serene.uuid, () => currentId, async uri => {
    const target = spaces.getWorkspaceFromId(serene.uuid);
    if (!target) throw new Error("Private Space is unavailable");
    if (!isActive()) await spaces.changeWorkspace(target);
    if (!isActive()) throw new Error("Private Space could not be selected");
    const tab = browser.addTrustedTab(uri, { skipRoute: true, zenWorkspaceId: serene.uuid });
    if (!tab || !sessions.isPending(tabContainerId(tab))) {
      throw new Error("Private Space container was not established");
    }
    browser.selectedTab = tab;
  });

  const addTab = browser.addTab;
  replace(browser, "addTab", function (uri, options = {}) {
    const openerId = options.openWindowInfo?.originAttributes.userContextId ??
      options.openerBrowser?.browsingContext?.originAttributes.userContextId ??
      options.triggeringPrincipal?.originAttributes.userContextId;
    if (!options.skipRoute && !options._forZenEmptyTab && guard.isPrivateRoute(uri)) {
      guard.openPrivateRoute(window, uri);
      return null;
    }
    if (options.fromExternal && isActive()) {
      const fallback = regularDestination();
      if (!fallback) return null;
      options = { ...options, zenWorkspaceId: fallback.uuid };
    }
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
      if (isActive() && (flags & Ci.nsIBrowserDOMWindow.OPEN_EXTERNAL) &&
          (where === Ci.nsIBrowserDOMWindow.OPEN_CURRENTWINDOW ||
           where === Ci.nsIBrowserDOMWindow.OPEN_DEFAULTWINDOW)) {
        where = Ci.nsIBrowserDOMWindow.OPEN_NEWTAB;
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
    const shouldClean = currentId !== null || this.activeWorkspace === serene.uuid;
    const tabs = shouldClean ? Array.from(this.allStoredTabs) : [];
    const result = await changeWorkspace.apply(this, args);
    if (shouldClean && this.activeWorkspace !== serene.uuid) await endSession(tabs);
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
