#!/bin/bash
# Run with bash. Supply the exact portal bytes on stdin, never in the command line.
set -euo pipefail
umask 077
export LC_ALL=C
die() { echo "$1" >&2; exit 1; }
[[ $# == 2 ]] || die 'Usage: proof.sh install|verify merchant|nearby|partner < proof-file'
case "$2" in
    merchant) host=mcp.kash.click ;;
    nearby)   host=nearby.kash.click ;;
    partner)  host=kash.click ;;
    *) die 'Unknown application' ;;
esac
name=openai-apps-challenge
dir=/var/lib/kash-openai/$2
case "$1" in
    install)
        [[ $EUID == 0 ]] || die 'Install requires root'
        [[ ! -L /var/lib/kash-openai && ! -L $dir ]] || die 'Unexpected symlink'
        install -d -o root -g root -m 0755 /var/lib/kash-openai "$dir"
        work=$(mktemp -d "$dir/.new.XXXXXXXX")
        ;;
    verify) work=$(mktemp -d) ;;
    *) die 'Unknown operation' ;;
esac
trap 'rm -f -- "$work/expected" "$work/received"; rmdir -- "$work"' EXIT
[[ ! -t 0 ]] || die 'Use a private file or pipe on stdin'
head -c 8193 > "$work/expected"
[[ $(wc -c < "$work/expected") -le 8192 && $(wc -l < "$work/expected") == 0 ]] &&
    grep -aEq '^[[:graph:]]+$' "$work/expected" &&
    ! grep -aEq '[<>{}"]' "$work/expected" ||
    die 'Expected a single plain token without spaces, BOM or line break'

if [[ $1 == install ]]; then
    # Link only a complete file. Never replace a different proof, even on concurrent installs.
    chmod 0644 "$work/expected"
    if ! ln -T -- "$work/expected" "$dir/$name" 2>/dev/null; then
        [[ ! -L $dir/$name && -f $dir/$name ]] && cmp -s "$work/expected" "$dir/$name" ||
            die 'Cannot install proof. Check the existing assignment, nothing overwritten.'
    fi
    echo "$host: proof installed locally"
else
    result=$(curl -q -fsS --noproxy '*' --proto '=https' --max-time 15 --max-filesize 8192 \
        -o "$work/received" -w '%{http_code} %{content_type}' "https://$host/.well-known/$name")
    [[ $result == '200 text/plain' ]] && cmp -s "$work/expected" "$work/received" ||
        die 'Invalid HTTP response or different proof'
    echo "$host: HTTPS, plain text and exact bytes verified"
fi
