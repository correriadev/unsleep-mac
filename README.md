![A pixel-art coffee cup next to the UnSleep Mac title against a colorful sunset](assets/cover.jpg)

# UnSleep Mac

UnSleep Mac is a small macOS menu bar app that keeps your Mac awake, even with the lid closed. With only the built-in display in use, the app asks macOS to turn the display off when you close the lid.

## Install

1. On an Apple silicon Mac, download the app ZIP from [GitHub Releases](https://github.com/correriadev/unsleep-mac/releases).
2. Extract it, drag **UnSleep Mac.app** to **Applications**, and open it.
3. Click the cup in the menu bar, select **Prevent Sleep**, and approve the macOS prompt. Select **Allow Sleep** to end the session.

The release has an ad hoc signature and macOS may require approval before opening the downloaded app. Each release includes a SHA-256 checksum.

## Use the menu bar

- **Keep Awake for…** starts a 30-minute, one-hour, or two-hour session. Choose **Keep Awake Indefinitely** to clear the timer during a session.
- **Stop at 20% Battery** restores normal sleep at 20% charge or below while using battery power.
- **Open at Login** starts the menu bar app when you sign in.
- **Open Window** shows the controls and the version. The cup fills and shows steam while a session is active.

### Optional Touch ID setup

The default prompt accepts an administrator password. To use Touch ID with a login password fallback, use the setup script from the matching release's source checkout. Pass the absolute path of the extracted app.

```sh
sh native/setup.sh "/absolute/path/to/UnSleep Mac.app"
```

The setup asks for administrator approval once and authorizes that particular build and local macOS user.

## Contribute

You need an Apple silicon Mac and Apple's Command Line Tools. Fork the repository, clone your fork, and run the build.

```sh
sh build.sh
sh scripts/verify-app.sh "dist/UnSleep Mac 0.1.11.zip"
```

Open an issue for bugs or feature ideas. For a pull request, include the macOS version you tested and how to reproduce or verify your change. For sleep behavior changes, test with the lid open and closed, and check that **Allow Sleep** restores normal sleep.

[GitHub Actions](https://github.com/correriadev/unsleep-mac/actions) builds and verifies the ZIP. Releases use the ZIP and checksum from a selected successful build on `main`.
