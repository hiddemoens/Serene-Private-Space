# Serene Private Space

<img src="assets/serene-logo.webp" alt="Serene logo" width="64">

Serene adds a desktop-only Private Space to the far right of Zen’s Space switcher. Swipe into it to start blank. When you swipe out, it closes the session’s tabs and clears the temporary container. Each window gets its own session.

## Screenshot

![Private Space blank after switching away and returning](assets/serene-private-space-reset.png)

## Compatibility

This release supports Zen Beta 1.28b with Sine 2.3.4.1c. It checks the browser version and required internal hooks before enabling Private Space. New Zen versions need separate testing.

## Route a site to Private Space

In Zen’s **Space Routing** settings, add a matching rule and choose **Private Space** as the destination. Matching web links open in the receiving window’s temporary container. If the mod cannot start that session, it blocks the navigation and shows a warning. Form submissions are not replayed across containers.

## Privacy behavior

The mod disables global history for its temporary tabs and excludes Private Space from Zen Spaces Sync, Firefox Open Tabs Sync, and local window mirroring. Temporary site data can be written to disk while browsing. The mod clears it when you leave or close the window. After a force-quit, a cleanup list lets the mod remove leftover data on the next launch with the mod enabled.

This is a container-based feature. Use Zen’s built-in Private Window if you need native private browsing. Downloaded files and items you explicitly save may persist.

## Packaging for Sine

In Sine settings, install from `hiddemoens/Serene-Private-Space`. This repository includes the Sine manifest, scripts, and mask asset.

The local preview and this package share the mod ID `serene-preview`.

## License

The mod is licensed under MPL-2.0. The Venetian Mask icon comes from Lucide and is distributed with its [license](Lucide-LICENSE.txt).
