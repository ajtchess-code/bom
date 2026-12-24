#!/usr/bin/env bash
# Checks joining, preview and picture on pieces like those that the recorder writes.
set -euo pipefail
cd "$(dirname "$0")/.."; dir=$(mktemp -d); tool=vendor/replay-capture
for s in s1 s2; do
  ffmpeg -loglevel error -y -f lavfi -i testsrc2=s=1280x720:r=30:d=20 -f lavfi -i sine=440:d=20 -c:v h264_videotoolbox -b:v 4M -g 60 -pix_fmt yuv420p -c:a aac \
    -f hls -hls_time 4 -hls_list_size 0 -hls_segment_type fmp4 -hls_fmp4_init_filename $s.init -hls_segment_filename "$dir/$s-%06d.m4s" "$dir/$s.m3u8"
done
# Not from the beginning, because the oldest pieces have usually been recorded over.
$tool join "$dir/clip.part.mp4" "$dir"/s1-00000[2-4].m4s "$dir"/s2-*.m4s
$tool preview "$dir/clip.part.mp4" "$dir/small.part.mp4" 20 10 2600000
$tool picture "$dir/clip.part.mp4" "$dir/p.jpg" 25
read_length() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1"; }
a=$(read_length "$dir/clip.part.mp4") b=$(read_length "$dir/small.part.mp4"); size=$(stat -f %z "$dir/p.jpg")
bad=$(ffmpeg -v error -i "$dir/clip.part.mp4" -f null - 2>&1 | head -3)
echo "::notice title=macOS helper::joined $a s (expected 32), preview $b s (expected 10), picture $size bytes $bad"
awk "BEGIN{exit !($a>31 && $a<33.5 && $b>9 && $b<11 && $size>5000)}" || { echo "::error::The macOS helper made a wrong clip: $a $b $size $bad"; exit 1; }
