#!/bin/sh
set -eu
test "$#" -eq 1
bundle_zip=$1
/usr/bin/unzip -tq "$bundle_zip"
stage=$(/usr/bin/mktemp -d)
trap 'rm -rf "$stage"' EXIT
/usr/bin/ditto -xk "$bundle_zip" "$stage"
app="$stage/UnSleep Mac.app"
resources="$app/Contents/Resources"
plist="$app/Contents/Info.plist"
/usr/bin/codesign --verify --deep --strict "$app"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist")" = local.manter-mac-acordado
test "$(/usr/libexec/PlistBuddy -c 'Print :LSUIElement' "$plist")" = true
version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist")
test "$(basename "$bundle_zip")" = "UnSleep Mac $version.zip"
for target in "$app/Contents/MacOS/applet" "$resources/unsleep-client" "$resources/unsleep-server"; do
    /usr/bin/lipo "$target" -verify_arch arm64
done
client_hash=$(cat "$resources/unsleep-client-hash")
printf '%s\n' "$client_hash" | /usr/bin/grep -Eq '^[a-f0-9]{40}$'
/usr/bin/codesign --verify --strict -R="identifier \"local.unsleep.power-client\" and cdhash H\"$client_hash\"" "$resources/unsleep-client"
/usr/bin/codesign --verify --strict -R='identifier "local.unsleep.power-server"' "$resources/unsleep-server"
/bin/sh -n "$resources/unsleep-worker.sh"
printf '%s\n' "Verified UnSleep Mac $version (Apple silicon)."
