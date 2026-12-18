#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ "$(uname -s)-$(uname -m)" != Linux-x86_64 ]; then
  echo "Run make:appimage on Linux x86-64." >&2
  exit 1
fi
command -v file >/dev/null || { echo "Install the file utility first." >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

fetch_tool() {
  curl -fsSL --proto '=https' --retry 3 --max-time 180 \
    "https://github.com/AppImage/$1/releases/download/continuous/$2" -o "$work/$2"
  printf '%s  %s\n' "$3" "$work/$2" | sha256sum -c -
}
if [ -z "${APPIMAGETOOL:-}" ]; then
  fetch_tool appimagetool appimagetool-x86_64.AppImage \
    e8c1169c4af66c3184d7ee110713d4be04befe671fa358e2c1591ee840553b03
  chmod +x "$work/appimagetool-x86_64.AppImage"
  (cd "$work" && ./appimagetool-x86_64.AppImage --appimage-extract >/dev/null)
  APPIMAGETOOL="$work/squashfs-root/AppRun"
fi
if [ -z "${APPIMAGE_RUNTIME:-}" ]; then
  fetch_tool type2-runtime runtime-x86_64 \
    617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46
  APPIMAGE_RUNTIME="$work/runtime-x86_64"
fi

npm run package -- --platform=linux --arch=x64
app="$work/Savtill.AppDir"
icons=usr/share/icons/hicolor/512x512/apps
mkdir -p "$app/usr/bin" "$app/usr/lib" "$app/usr/share/applications" "$app/$icons"
cp -a out/Savtill-linux-x64 "$app/usr/lib/savtill"
chmod 755 "$app/usr/lib/savtill"
ln -s ../lib/savtill/Savtill "$app/usr/bin/savtill"
ln -s usr/lib/savtill/Savtill "$app/AppRun"
install -m644 resources/icon.png "$app/$icons/savtill.png"
ln -s "$icons/savtill.png" "$app/savtill.png"
ln -s savtill.png "$app/.DirIcon"
cat > "$app/usr/share/applications/savtill.desktop" <<'DESKTOP'
[Desktop Entry]
Type=Application
Name=Savtill
GenericName=Research Reader
Comment=Research articles with traceable sources and interactive explanations
Exec=savtill
Icon=savtill
Terminal=false
StartupWMClass=Savtill
Categories=Science;
DESKTOP
ln -s usr/share/applications/savtill.desktop "$app/savtill.desktop"

version=$(node -p 'require("./package.json").version')
name="Savtill-$version-x86_64.AppImage"
ARCH=x86_64 VERSION="$version" "$APPIMAGETOOL" \
  --runtime-file "$APPIMAGE_RUNTIME" --comp zstd \
  --mksquashfs-opt=-processors --mksquashfs-opt=4 \
  --mksquashfs-opt=-Xcompression-level --mksquashfs-opt=19 \
  "$app" "$work/$name"
dest=out/make/appimage/x64
install -Dm755 "$work/$name" "$dest/$name"
(cd "$dest" && sha256sum "$name" > "$name.sha256")
echo "Built $dest/$name"
