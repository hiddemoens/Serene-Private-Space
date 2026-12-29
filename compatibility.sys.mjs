export const supportedVersion = "1.28b";
export const supportedBuild = Services.appinfo.name === "Zen" &&
  Services.appinfo.version === supportedVersion;

export const mask = "chrome://sine/content/serene-preview/mask.svg";
const ownershipPreference = "sine.serene-private-space.local-space-ids";

function ownedIds() {
  return JSON.parse(Services.prefs.getStringPref(ownershipPreference, "[]"));
}

const hasOriginalIdentity = space => space.icon === mask &&
  (space.name === "Serene Demo" || space.name === "Private Space");

export function findSereneSpaces(spaces) {
  const ids = ownedIds();
  const byId = new Map(spaces.map(space => [space.uuid, space]));
  return [
    ...ids.map(id => byId.get(id)).filter(Boolean),
    ...spaces.filter(space => !ids.includes(space.uuid) && hasOriginalIdentity(space)),
  ];
}

export const isSereneSpaceId = id => ownedIds().includes(id);

export const isSereneSpace = space => isSereneSpaceId(space.uuid) ||
  hasOriginalIdentity(space);
