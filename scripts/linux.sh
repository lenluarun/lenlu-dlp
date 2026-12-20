#!/usr/bin/env bash
# Package only the native payload already verified by scripts/desktop.mjs.
set -euo pipefail
umask 022
version=$(node -p "require('./package.json').version")
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $(uname -m) == x86_64 ]]
dist=$PWD/dist
out=$dist/Lenlu-DLP-$version-Linux-x64
stage=$(mktemp -d "$dist/linux.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
app=$stage/AppDir
deb=$stage/deb
mkdir -p "$app/usr/lib/lenlu-dlp" "$deb/DEBIAN" "$deb/usr/bin" "$deb/usr/share/applications" "$deb/usr/share/icons/hicolor/512x512/apps"
cp -a "$dist/Lenlu-DLP" "$dist/resources" "$app/usr/lib/lenlu-dlp/"
chmod -R a+rX "$app"
cat > "$app/AppRun" <<'RUN'
#!/bin/sh
exec "$(dirname "$(readlink -f "$0")")/usr/lib/lenlu-dlp/Lenlu-DLP" "$@"
RUN
chmod 755 "$app/AppRun"
cp mobile/web/logo.png "$app/lenlu-dlp.png"
cat > "$app/lenlu-dlp.desktop" <<'ENTRY'
[Desktop Entry]
Name=LENLU DLP
Type=Application
Exec=lenlu-dlp
Icon=lenlu-dlp
Terminal=false
Categories=AudioVideo;
StartupWMClass=Lenlu-DLP
ENTRY
chmod 644 "$app/lenlu-dlp.png"
cp -a "$app/usr/lib" "$deb/usr/"
ln -s /usr/lib/lenlu-dlp/Lenlu-DLP "$deb/usr/bin/lenlu-dlp"
cp "$app/lenlu-dlp.desktop" "$deb/usr/share/applications/"
cp "$app/lenlu-dlp.png" "$deb/usr/share/icons/hicolor/512x512/apps/"
cat > "$deb/DEBIAN/control" <<CONTROL
Package: lenlu-dlp
Version: $version
Architecture: amd64
Maintainer: LENLU GROUPS <lenlugroups@gmail.com>
Section: video
Priority: optional
Depends: libc6, libgcc-s1, libasound2, libgl1, libx11-6, libxkbcommon0, xdg-utils
Recommends: xdg-desktop-portal
Description: Native media downloader and converter for permitted media
CONTROL
dpkg-deb --root-owner-group -Zxz -z3 --build "$deb" "$out.deb"
dpkg-deb --info "$out.deb"
[[ $(dpkg-deb -f "$out.deb" Version) == "$version" && $(dpkg-deb -f "$out.deb" Architecture) == amd64 ]]
[[ $("$dist/Lenlu-DLP" --version) == "LENLU DLP $version" ]]
tar -xOf "$out.tar.gz" Lenlu-DLP | cmp - "$dist/Lenlu-DLP"
dpkg-deb --fsys-tarfile "$out.deb" | tar -xOf - ./usr/lib/lenlu-dlp/Lenlu-DLP | cmp - "$dist/Lenlu-DLP"
fetch() {
    local name=$1 hash=$2 url=$3
    if [ ! -f "$dist/cache/$name" ]; then curl --proto '=https' --proto-redir '=https' --retry 3 -fsSL "$url" -o "$dist/cache/$name"; fi
    printf '%s  %s\n' "$hash" "$dist/cache/$name" | sha256sum -c -
}
fetch appimagetool e8c1169c4af66c3184d7ee110713d4be04befe671fa358e2c1591ee840553b03 https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage
fetch runtime 617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46 https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-x86_64
chmod +x "$dist/cache/appimagetool"
cd "$stage"
"$dist/cache/appimagetool" --appimage-extract >/dev/null
ARCH=x86_64 squashfs-root/AppRun --no-appstream --runtime-file "$dist/cache/runtime" "$app" "$out.AppImage"
"$out.AppImage" --appimage-extract-and-run --check-tools
[[ $("$out.AppImage" --appimage-extract-and-run --version) == "LENLU DLP $version" ]]
cd "$dist"
sha256sum "Lenlu-DLP-$version-Linux-x64."{deb,AppImage,tar.gz} > SHA256SUMS.txt
sha256sum -c SHA256SUMS.txt
