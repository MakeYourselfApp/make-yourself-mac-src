# Make Yourself for Mac - BETA

> ## ⚠️ BETA. NOT AN OFFICIAL RELEASE.
> This Mac version is **still being tested**. It is **not** the official, finished Make Yourself.
> It can have bugs, can crash, and can lose or mix up data. **Do not rely on it for anything
> important** and keep a copy of your data elsewhere. It is **not signed or notarized by Apple**, so
> macOS will warn you the first time (see "Opening it on a Mac" below). Use it at your own risk.
> The official apps are the Android app on Google Play and the Windows app on makeyourself.app.
> Found a problem? Open an issue on this repository.


The MacBook version of the Make Yourself laptop app. It has the same Electron source as the
Windows app (`make-yourself-windows-src`), but it is kept in its own repository so the two
releases stay apart.

## Getting a DMG

1. Open the **Actions** tab, then **Mac build**, then **Run workflow**.
2. When the run finishes, download the **MakeYourself-mac** artifact. It holds two DMGs:
   `arm64` for Apple-chip Macs (M1 and newer) and `x64` for Intel Macs.

## Opening it on a Mac (no Apple Developer account)

The app is not signed or notarized. Signing and notarizing need Apple's $99-a-year
Developer Program. So the first start goes like this:

- Drag **Make Yourself** to Applications.
- Right-click the app, choose **Open**, then **Open** again.
- On newer macOS versions (Sequoia and later) that may not be enough. In that case go to
  **System Settings → Privacy & Security**, scroll down, click **Open Anyway**, and confirm.

After that first start it opens normally.

## What the Mac build leaves out

Some features are Windows-only and simply stay off on a Mac:

- app/website blocking
- Windows Hello lock
- Windows voice typing
- grayscale mode

Everything else is the same as on Windows, including sync with the phone.
