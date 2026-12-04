# UnSleep Mac

A macOS menu bar app that keeps your Mac awake, including when the lid is closed. With only the built-in display in use, the app requests display sleep when you close the lid.

Choose **Prevent Sleep** or **Keep Awake for…** from the menu bar and authorize the session. Timed sessions start counting down after authorization. Choose **Keep Awake Indefinitely** under **Keep Awake for…** to clear the timer while keeping the current session active. **Stop at 20% Battery** restores normal sleep when running on battery. **Open at Login** starts the menu bar app without starting a sleep prevention session. Choose **Open Window** from the menu bar to show the controls. Closing the window hides it while the app keeps running. The coffee cup in the menu bar is filled and shows steam while sleep prevention is active. Select **Allow Sleep** or **Quit** to restore normal sleep. macOS manages the display when the lid reopens.

## Build

Run `./build.sh` on macOS. The signed ZIP is written to `dist/`.

## Local Touch ID setup

Build with the macOS Command Line Tools. Extract the ZIP and run `sh native/setup.sh "/absolute/path/to/UnSleep Mac.app"` from this checkout. Approve the one-time administrator prompt. The installed service accepts requests from that local build and macOS user. For each session, macOS offers Touch ID and the login password fallback. The app uses its regular administrator prompt when the local service has not been set up for that build.

## Install from GitHub

Download the Apple silicon ZIP and its SHA-256 file from [Releases](https://github.com/correriadev/unsleep-mac/releases). With the two files in the same folder, run `shasum -a 256 -c "UnSleep Mac 0.1.11.zip.sha256"` for version 0.1.11. Extract the ZIP, move **UnSleep Mac.app** to **Applications**, and open the app. The ZIP uses an ad hoc signature and has no Apple notarization. Touch ID requires the separate local setup above.

GitHub Actions builds and checks the ZIP on an Apple silicon runner. The release workflow copies the verified files from a selected successful build on `main`.
