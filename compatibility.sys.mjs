export const supportedVersion = "1.28b";
export const supportedBuild = Services.appinfo.name === "Zen" &&
  Services.appinfo.version === supportedVersion;

export const mask = "chrome://sine/content/serene-preview/mask.svg";
export const isSereneSpace = space => space.icon === mask &&
  (space.name === "Serene Demo" || space.name === "Private Space");
