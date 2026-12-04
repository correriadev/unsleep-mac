#!/bin/sh
set -eu

[ "$#" -eq 2 ] || exit 2
lease=$1
token=$2
runtime=/private/var/run/local.manter-mac-acordado
case "$token" in ''|*[!A-F0-9-]*) exit 2 ;; esac
case "$lease" in /*/"mac-acordado-$token") ;; *) exit 2 ;; esac

power_state() {
    settings=$(/usr/bin/pmset -g) || return 1
    printf '%s\n' "$settings" | /usr/bin/awk '
        $1 == "SleepDisabled" { print $2; found = 1; exit }
        END { if (!found) print 0 }
    '
}

lease_alive() {
    modified=$(/usr/bin/stat -f %m "$lease/pulso" 2>/dev/null) || return 1
    now=$(/bin/date +%s) || return 1
    [ "$modified" -le "$now" ] && [ "$((now - modified))" -lt 10 ]
}

lease_alive || exit 0
umask 022
if ! /bin/mkdir -m 0755 "$runtime" 2>/dev/null; then
    printf 'A session already exists or recovery is pending.\n' >&2
    exit 1
fi

changed=0
cleanup() {
    result=$?
    trap - EXIT
    trap '' HUP INT TERM
    if [ "$changed" -eq 1 ]; then
        if ! /usr/bin/pmset -a disablesleep 0 || [ "$(power_state)" != 0 ]; then
            printf 'Could not restore sleep. Run sudo /usr/bin/pmset -a disablesleep 0 and restart your Mac to clear the session.\n' >&2
            exit 1
        fi
    fi
    /bin/rm -f "$runtime/ativo"
    /bin/rmdir "$runtime"
    exit "$result"
}
trap cleanup EXIT
trap 'exit 0' HUP INT TERM

if [ "$(power_state)" != 0 ]; then
    printf 'Sleep is already disabled or macOS did not report its status.\n' >&2
    exit 1
fi

lease_alive || exit 0
changed=1
/usr/bin/pmset -a disablesleep 1
if [ "$(power_state)" != 1 ]; then
    printf 'macOS did not confirm that sleep was disabled.\n' >&2
    exit 1
fi

printf '%s\n' "$token" > "$runtime/ativo"
while lease_alive; do
    /bin/sleep 1
    if [ "$(power_state)" != 1 ]; then
        printf 'macOS stopped preventing sleep.\n' >&2
        exit 1
    fi
done
