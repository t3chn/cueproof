#!/usr/bin/env bash
# Local HTTP smoke test in an isolated Linux container with a private /tmp.
# Pass the executable or the Wine command as arguments. No private URLs are printed.
set -euo pipefail
coproc SERVICE { exec "$@" --listen; }
pid=$SERVICE_PID
trap 'kill "$pid" 2>/dev/null || :' EXIT
read -r -t 80 addr <&"${SERVICE[0]}"
addr="${addr%$'\r'}"
host=${addr#http://}
host=${host%%/*}
port=${host#*:}
secret=${addr##*#}
[[ $host = 127.0.0.1:* && $port =~ ^[0-9]+$ && $secret =~ ^[0-9a-f]{64}$ ]]
for file in / /decode.js /review.js /ac3.js /dts.js; do
  exec 3<>/dev/tcp/127.0.0.1/$port
  printf 'GET %s HTTP/1.1\r\nHost: %s\r\nConnection: close\r\n\r\n' "$file" "$host" >&3
  cat <&3 > /tmp/page
  exec 3>&-
  grep -q '200 OK' /tmp/page
  if [ "$file" = / ];then grep -q 'id="scan"' /tmp/page;grep -q '/watch' /tmp/page; fi
  if [ "$file" = /review.js ];then grep -q 'substantialChange' /tmp/page;fi
  printf 'Found %s, ' "$file"
  wc -c < /tmp/page
done
exec 3<>/dev/tcp/127.0.0.1/$port
printf 'POST /close HTTP/1.1\r\nHost: %s\r\nContent-Length: 0\r\nConnection: close\r\n\r\n' "$host" >&3
cat <&3 > /tmp/rejected
exec 3>&-
grep -q '403 Forbidden' /tmp/rejected
exec 3<>/dev/tcp/127.0.0.1/$port
printf 'POST /close HTTP/1.1\r\nHost: %s\r\nOrigin: http://%s\r\nX-Cueproof: %s\r\nContent-Length: 0\r\nConnection: close\r\n\r\n' "$host" "$host" "$secret" >&3
cat <&3 > /tmp/accepted
exec 3>&-
grep -q '204 No Content' /tmp/accepted
wait "$pid"
trap - EXIT
echo 'Local UI and codec routes, rejection and graceful close passed.'
