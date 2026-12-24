#!/usr/bin/env bash
# Records a pretend game with the finished app and checks the clip. Usage: selftest.sh <app> <ffmpeg> <ffplay>
set -uo pipefail
app=$1 ffmpeg=$2 ffplay=$3 dir=$(mktemp -d)
say() { echo "$1"; [ -n "${GITHUB_ACTIONS:-}" ] && echo "::$2 title=Replay on $(uname -s)::${1//$'\n'/%0A}"; return 0; }
native() { if command -v cygpath >/dev/null; then cygpath -w "$1"; else echo "$1"; fi; }
video=libopenh264; "$ffmpeg" -hide_banner -encoders 2>/dev/null | grep -q libx264 && video=libx264
"$ffmpeg" -loglevel error -y -f lavfi -i testsrc2=s=960x540:r=30:d=90 -f lavfi -i "aevalsrc='0.4*sin(880*PI*t)*lt(mod(t,1),0.1)':d=90" -c:v $video -b:v 6M -c:a aac "$(native "$dir/game.mp4")"
"$ffplay" -loglevel error -window_title "World of Sea Battle" -loop 0 "$(native "$dir/game.mp4")" >/dev/null 2>&1 & game=$!
sleep 4
export MISFIT_REPLAY_DATA=$(native "$dir/data") MISFIT_REPLAY_SITE=http://127.0.0.1:9
folder=$(native "$dir/clips"); folder=${folder//\\/\\\\}
# Encoders that this computer lacks are tried first, so give it time to reach one that works.
( sleep 2; echo "set {\"minutes\":1,\"folder\":\"$folder\"}"; sleep "${WAIT:-50}"; echo view; echo clip; sleep 15; echo view; sleep 1; echo quit ) | "$app" --headless > "$dir/log" 2>&1
code=$?
kill $game 2>/dev/null
clip=$(ls "$dir"/clips/*.mp4 2>/dev/null | head -1)
status=$(grep '^view' "$dir/log" | tail -1 | grep -o '"status":{.*' | cut -c1-600)
if [ -z "$clip" ]; then say "No clip was made (exit $code). $status $(grep -v '^view' "$dir/log" | tail -5)" error; exit 1; fi
facts=$("$ffmpeg" -hide_banner -i "$(native "$clip")" -vf "signalstats,metadata=print:key=lavfi.signalstats.SATAVG:file=-" -an -f null - 2>&1)
seconds=$(echo "$facts" | grep -o 'Duration: [0-9:.]*' | head -1 | awk -F'[: ]+' '{print $2*3600+$3*60+$4}')
colour=$(echo "$facts" | grep -o 'SATAVG=[0-9.]*' | tail -1 | cut -d= -f2)
frames=$(echo "$facts" | grep -c 'SATAVG=')
report="encoder $(echo "$status" | grep -o '"encoder":"[^"]*"'), $seconds s, $frames frames, colour $colour, $(echo "$facts" | grep -o 'Stream #0.*' | head -2 | tr '\n' ' ')"
if awk "BEGIN{exit !($seconds>8 && $frames>$seconds*10 && ${colour:-0}>30)}"; then say "Clip is good: $report" notice; else say "The clip is wrong: $report $status" error; exit 1; fi
