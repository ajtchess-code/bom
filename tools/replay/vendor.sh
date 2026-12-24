#!/usr/bin/env bash
# Puts the programs that ship with the app into vendor/. FFmpeg is the LGPL build, checked against vendor.txt.
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p vendor
case "$(uname -s)" in
  Darwin) swiftc -O -target "$(uname -m)-apple-macos13.0" -parse-as-library macos/capture.swift -o vendor/replay-capture; exit ;;
  Linux) kind=linux64; program=ffmpeg ;;
  *) kind=win64; program=ffmpeg.exe ;;
esac
if [ $kind = win64 ]; then
  # Tauri's own installer script for the version in the workflow, with our window put around its progress page.
  curl -fsSL --retry 3 -o vendor/installer.nsi https://raw.githubusercontent.com/tauri-apps/tauri/tauri-cli-v2.13.1/crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi
  echo "e313b8af98f5359f0008aeff78138e3b29e905537d79a30f4c709eaccecf4c10  vendor/installer.nsi" | sha256sum -c -
  sed -i 's/^!insertmacro MUI_PAGE_INSTFILES$/!define MUI_PAGE_CUSTOMFUNCTION_SHOW SplashProgress\n&/' vendor/installer.nsi
  grep -q SplashProgress vendor/installer.nsi
fi
read -r sum url < <(grep "$kind" vendor.txt)
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 3 -o "$work/ffmpeg" "$url"
echo "$sum  $work/ffmpeg" | sha256sum -c -
if [ $kind = win64 ]; then mv "$work/ffmpeg" "$work/ffmpeg.zip"; 7z e -y -o"$work/out" "$work/ffmpeg.zip" "*/bin/$program" '*/bin/ffplay.exe' '*/LICENSE.txt' > /dev/null
else mkdir "$work/out"; tar -xf "$work/ffmpeg" -C "$work/out" --strip-components=1; mv "$work/out/bin/$program" "$work/out/"; fi
mv "$work/out/$program" vendor/; mv "$work/out/LICENSE.txt" vendor/FFMPEG-LICENSE.txt
if [ -f "$work/out/ffplay.exe" ]; then mkdir -p vendor/test; mv "$work/out/ffplay.exe" vendor/test/; fi
