#!/bin/sh
set -eu
resources=$1
client_uid=$2
client_hash=$3
server_hash=$4
worker_hash=$5
label=local.unsleep.power-service
parent=/Library/PrivilegedHelperTools
directory=$parent/$label
job=/Library/LaunchDaemons/$label.plist

test "$(id -u)" -eq 0
test "$client_uid" -gt 0
printf '%s\n' "$client_hash" | /usr/bin/grep -Eq '^[a-f0-9]{40}$'
test ! -e "$directory"
test ! -e "$job"
/bin/mkdir -p -m 0755 "$parent"
/bin/mkdir -m 0755 "$directory"
loaded=0
cleanup() {
    if [ "$loaded" -ne 1 ]; then
        /bin/rm -f "$job" "$directory/server" "$directory/worker.sh" "$directory/client-hash"
        /bin/rmdir "$directory"
    fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

/usr/bin/install -m 0755 -o root -g wheel "$resources/unsleep-server" "$directory/server"
/usr/bin/install -m 0644 -o root -g wheel "$resources/unsleep-worker.sh" "$directory/worker.sh"
actual_server=$(/usr/bin/shasum -a 256 "$directory/server")
actual_worker=$(/usr/bin/shasum -a 256 "$directory/worker.sh")
test "${actual_server%% *}" = "$server_hash"
test "${actual_worker%% *}" = "$worker_hash"
/usr/bin/codesign --verify --strict "$directory/server"

umask 022
printf '%s\n' "$client_hash" > "$directory/client-hash"
requirement="identifier \"local.unsleep.power-client\" and cdhash H\"$client_hash\""
cat > "$job" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
    <key>Label</key><string>$label</string>
    <key>ProgramArguments</key>
    <array><string>$directory/server</string><string>$requirement</string><string>$client_uid</string></array>
    <key>MachServices</key><dict><key>$label</key><true/></dict>
</dict></plist>
PLIST
/usr/sbin/chown root:wheel "$directory" "$directory/client-hash" "$job"
/usr/bin/plutil -lint "$job"
/bin/launchctl bootstrap system "$job"
loaded=1
