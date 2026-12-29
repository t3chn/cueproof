#!/usr/bin/env bash
# Run from the repository root with a project-local ffsubsync 0.5.1 and
# the same two test clips and shifted SRTs as desktop/tests/edge.cjs.
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1
sync=${FFSUBSYNC:-target/qa-tools/ffsync-env/bin/ffsubsync}
codecs=${FFMPEG_DIR:-"$PWD/target/sync/bin"}
for mode in fixed limited auto; do
  for lang in ru en; do
    seconds=90
    if [ "$lang" = en ]; then seconds=42; fi
    args=()
    if [ "$mode" != auto ]; then args+=(--no-fix-framerate); fi
    if [ "$mode" = limited ]; then args+=(--max-offset-seconds 3); fi
    base="target/sync/$lang-$mode"
    "$sync" "target/asr/$lang-$seconds.webm" -i "target/sync/$lang-late.srt" \
      -o "$base.srt" --vad webrtc --ffmpeg-path "$codecs" ${args[@]+"${args[@]}"} >"$base.log" 2>&1
    echo "$lang $mode"
    grep -E 'offset seconds:|framerate scale factor:|Skipped subtitle' "$base.log"
  done
done
