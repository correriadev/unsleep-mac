#!/bin/sh
set -eu
cd "$(dirname "$0")"
resources=$1/Contents/Resources
/usr/bin/codesign --verify --deep --strict "$1"
client_hash=$(cat "$resources/unsleep-client-hash")
requirement="identifier \"local.unsleep.power-client\" and cdhash H\"$client_hash\""
/usr/bin/codesign --verify --strict -R="$requirement" "$resources/unsleep-client"
server_hash=$(/usr/bin/shasum -a 256 "$resources/unsleep-server")
worker_hash=$(/usr/bin/shasum -a 256 "$resources/unsleep-worker.sh")
exec /usr/bin/osascript -l JavaScript - "$(cat install-service.sh)" "$resources" "$(id -u)" "$client_hash" "${server_hash%% *}" "${worker_hash%% *}" <<'JXA'
function run(args) {
    const quote = text => "'" + text.replace(/'/g, "'\\''") + "'";
    const command = '/bin/sh -c ' + quote(args[0]) + ' -- ' + args.slice(1).map(quote).join(' ');
    const app = Application.currentApplication();
    app.includeStandardAdditions = true;
    return app.doShellScript(command, {administratorPrivileges: true});
}
JXA
