import { isPending } from "./session.sys.mjs";

const windows = new WeakMap();

export function blockNavigation(window) {
  if (!window?.gNotificationBox || window.gNotificationBox.getNotificationWithValue("serene-isolation")) return;
  const box = window.gNotificationBox;
  box.appendNotification("serene-isolation", {
    label: "Private Space blocked an action that could leave its temporary container.",
    priority: box.PRIORITY_WARNING_MEDIUM,
  }).catch(console.error);
}

export function protectWindow(window, spaceId, getSessionId) {
  windows.set(window, { spaceId, getSessionId });
}

export function releaseWindow(window) {
  windows.delete(window);
}

// Last line of defense for unexpected web navigations, before HTTP is sent.
Services.obs.addObserver(subject => {
  const channel = subject.QueryInterface(Ci.nsIHttpChannel);
  const info = channel.loadInfo;
  if (info.externalContentPolicyType !== Ci.nsIContentPolicy.TYPE_DOCUMENT) return;

  const context = (info.targetBrowsingContext ?? info.browsingContext)?.top;
  const element = context?.embedderElement;
  const window = element?.ownerDocument?.defaultView;
  const state = windows.get(window);
  const tab = window?.gBrowser?.getTabForBrowser(element);
  const sourceId = info.triggeringPrincipal?.originAttributes.userContextId;
  const targetId = info.originAttributes.userContextId;
  const inPrivateSpace = state && (
    tab?.getAttribute("zen-workspace-id") === state.spaceId ||
    (window.gZenWorkspaces.activeWorkspace === state.spaceId && element === window.gBrowser.selectedBrowser)
  );

  const wrongOwner = isPending(targetId) && targetId !== state?.getSessionId();
  if (wrongOwner || (isPending(sourceId) && targetId !== sourceId) ||
      (inPrivateSpace && (!isPending(targetId) || targetId !== state.getSessionId()))) {
    channel.cancel(Cr.NS_ERROR_ABORT);
    Services.tm.dispatchToMainThread(() => {
      if (wrongOwner && window?.toolbar?.visible === false && window.gBrowser?.tabs.length === 1) {
        window.close();
        const owner = Array.from(Services.wm.getEnumerator("navigator:browser")).find(
          candidate => windows.get(candidate)?.getSessionId() === targetId
        );
        blockNavigation(owner);
      } else {
        blockNavigation(window);
      }
    });
  }
}, "http-on-modify-request");

const { ZenWindowSync } = ChromeUtils.importESModule("resource:///modules/zen/ZenWindowSync.sys.mjs");
const isPrivateTab = tab => isPending(Number(tab?.getAttribute?.("usercontextid")));
const onTabOpen = ZenWindowSync.on_TabOpen;
ZenWindowSync.on_TabOpen = function (event, ...args) {
  const tab = event.target;
  if (isPrivateTab(tab)) {
    tab._zenContentsVisible = true;
    tab.id ||= "serene-local-" + Services.uuid.generateUUID().toString().slice(1, -1);
    return;
  }
  return onTabOpen.call(this, event, ...args);
};
