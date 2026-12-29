# iOS build status

This is a configured iPhone/iPad project scaffold, not a signed or tested iOS release.

The matching @capacitor/ios 9.2.0 dependency could not be downloaded here (npm HTTP 403). On a Mac, run `npm run ios:setup` from the repository root, then `npm run ios:open`. Setup runs Capacitor sync to generate the plugin Swift package dependencies for Filesystem and Share. Do not build the unsynced scaffold directly.

Use a local Xcode installation and signing team. No cloud runtime or cloud build service is needed. Confirm airplane-mode first launch, camera scanning, picker/export/share, persistence across relaunches, iPhone/iPad layouts, and iCloud backup exclusions on devices before release.
