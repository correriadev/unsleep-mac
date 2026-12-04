#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p dist
build_dir=$(mktemp -d "$PWD/dist/build.XXXXXX")
trap 'rm -rf "$build_dir"' EXIT
bundle="$build_dir/UnSleep Mac.app"
/usr/bin/osascript -l JavaScript -e 'ObjC.import("Foundation"); function run(args) { return "const workerSource = " + JSON.stringify(ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(args[0], $.NSUTF8StringEncoding, null))) + ";"; }' "$PWD/worker.sh" > "$build_dir/bundle.js"
cat app.js >> "$build_dir/bundle.js"
/usr/bin/osacompile -l JavaScript -s -o "$bundle" "$build_dir/bundle.js"
plist="$bundle/Contents/Info.plist"
/usr/bin/plutil -replace LSUIElement -bool YES "$plist"
/usr/bin/plutil -replace CFBundleIdentifier -string local.manter-mac-acordado "$plist"
/usr/bin/plutil -replace CFBundleDevelopmentRegion -string en_US "$plist"
/usr/bin/plutil -replace CFBundleLocalizations -json '["en_US"]' "$plist"
/usr/bin/plutil -replace CFBundleShortVersionString -string 0.1.11 "$plist"
/usr/bin/plutil -replace CFBundleVersion -string 12 "$plist"
/usr/bin/plutil -replace NSSystemAdministrationUsageDescription -string 'UnSleep Mac requests administrator authorization to prevent sleep and restore it when the session ends.' "$plist"
resources="$bundle/Contents/Resources"
for executable in client server; do
    mode=
    if [ "$executable" = server ]; then mode=-DPOWER_SERVER; fi
    /usr/bin/xcrun clang -Wall -Wextra -Werror -fobjc-arc -fblocks $mode         -framework Foundation -framework LocalAuthentication native/power.m -o "$resources/unsleep-$executable"
    /usr/bin/codesign --force --sign - --options runtime --identifier "local.unsleep.power-$executable"         "$resources/unsleep-$executable"
done
/usr/bin/codesign -d --verbose=4 "$resources/unsleep-client" 2>&1 | /usr/bin/awk -F= '$1 == "CDHash" { print $2 }' > "$resources/unsleep-client-hash"
/usr/bin/grep -Eq '^[a-f0-9]{40}$' "$resources/unsleep-client-hash"
cp worker.sh "$resources/unsleep-worker.sh"
/usr/bin/codesign --force --sign - "$bundle"
/usr/bin/codesign --verify --deep --strict "$bundle"
/usr/bin/ditto -c -k --keepParent "$bundle" "$build_dir/UnSleep Mac 0.1.11.zip"
mv "$build_dir/UnSleep Mac 0.1.11.zip" dist/
