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
/usr/bin/plutil -replace CFBundleIdentifier -string local.manter-mac-acordado "$plist"
/usr/bin/plutil -replace CFBundleDevelopmentRegion -string en_US "$plist"
/usr/bin/plutil -replace CFBundleLocalizations -json '["en_US"]' "$plist"
/usr/bin/plutil -replace CFBundleShortVersionString -string 0.1.4 "$plist"
/usr/bin/plutil -replace CFBundleVersion -string 5 "$plist"
/usr/bin/plutil -replace NSSystemAdministrationUsageDescription -string 'UnSleep Mac requests administrator authorization to prevent sleep and restore it when the session ends.' "$plist"
/usr/bin/codesign --force --sign - "$bundle"
/usr/bin/codesign --verify --deep --strict "$bundle"
/usr/bin/ditto -c -k --keepParent "$bundle" "$build_dir/UnSleep Mac 0.1.4.zip"
mv "$build_dir/UnSleep Mac 0.1.4.zip" dist/
