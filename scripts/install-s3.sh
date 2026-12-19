#!/bin/sh
# Installs the latest s3 Windows installer from the fork's GitHub releases.
# Short URL once deployed: https://install.soaptic.xyz
set -eu

repo="Souptik-De/t3code"
api="https://api.github.com/repos/$repo/releases/latest"

case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN* | Windows_NT) ;;
  *)
    echo "s3 publishes a Windows installer only right now." >&2
    echo "Build from source instead: https://github.com/$repo" >&2
    exit 1
    ;;
esac

url=$(curl -fsSL "$api" |
  grep -o '"browser_download_url": *"[^"]*\.exe"' |
  head -n 1 |
  sed 's/.*"\(https[^"]*\)"/\1/')

if [ -z "$url" ]; then
  echo "The latest s3 release has no .exe installer yet." >&2
  echo "See https://github.com/$repo/releases" >&2
  exit 1
fi

tmp="${TMPDIR:-/tmp}/s3-installer.exe"
echo "Downloading $url"
curl -fL "$url" -o "$tmp"
echo "Starting the installer..."
"$tmp"
