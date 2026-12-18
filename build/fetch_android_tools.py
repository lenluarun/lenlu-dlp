import os
import re
import io
import lzma
import urllib.request
import tarfile

PKGS = [
    "n/nodejs",
    "p/python",
    "liba/libandroid-support",
    "libf/libffi",
    "o/openssl",
    "s/sqlite",
    "z/zlib",
    "x/xz-utils",
    "b/bzip2",
    "f/ffmpeg"
]

def get_deb_url(pkg_path):
    url = f"https://packages.termux.dev/apt/termux-main/pool/main/{pkg_path}/"
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    try:
        with urllib.request.urlopen(req) as resp:
            html = resp.read().decode('utf-8', errors='ignore')
            matches = re.findall(r'href="([^"]*aarch64\.deb)"', html)
            if matches:
                return url + matches[-1]
    except Exception as e:
        print(f"Error finding deb for {pkg_path}: {e}")
    return None

def extract_deb_package(deb_url, bin_dir, lib_dir, py_lib_dir):
    print(f"Downloading {deb_url}...")
    req = urllib.request.Request(deb_url, headers={'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(req) as resp:
        deb_bytes = resp.read()

    if not deb_bytes.startswith(b"!<arch>\n"):
        raise ValueError("Invalid deb file")

    pos = 8
    data_bytes = None
    data_name = ""

    while pos < len(deb_bytes):
        header = deb_bytes[pos:pos+60]
        if len(header) < 60:
            break
        name = header[:16].decode('ascii', errors='ignore').strip()
        size_str = header[48:58].decode('ascii', errors='ignore').strip()
        size = int(size_str)
        pos += 60
        chunk = deb_bytes[pos:pos+size]
        pos += size
        if pos % 2 != 0:
            pos += 1

        if name.startswith("data.tar"):
            data_name = name
            data_bytes = chunk
            break

    if not data_bytes:
        print("No data.tar found in deb")
        return

    print(f"Decompressing {data_name} ({len(data_bytes)} bytes)...")
    if data_name.endswith(".xz"):
        decompressed = lzma.decompress(data_bytes)
    else:
        decompressed = data_bytes

    tf = tarfile.open(fileobj=io.BytesIO(decompressed))
    for member in tf.getmembers():
        # Extract bin executables
        if "/bin/node" in member.name:
            extract_file(tf, member, os.path.join(bin_dir, "node"))
        elif "/bin/python3." in member.name and not member.name.endswith("-config") and not member.name.endswith(".so"):
            extract_file(tf, member, os.path.join(bin_dir, "python"))
            extract_file(tf, member, os.path.join(bin_dir, "python3"))
        elif "/bin/ffmpeg" in member.name:
            extract_file(tf, member, os.path.join(bin_dir, "ffmpeg"))
        elif "/bin/ffprobe" in member.name:
            extract_file(tf, member, os.path.join(bin_dir, "ffprobe"))

        # Extract shared libraries (.so)
        if "/lib/" in member.name and (".so" in member.name):
            out_name = os.path.basename(member.name)
            extract_file(tf, member, os.path.join(lib_dir, out_name))

        # Extract python stdlib files
        if "/lib/python3." in member.name and not member.isdir():
            rel_path = member.name.split("/lib/python3.")[-1]
            parts = rel_path.split("/", 1)
            if len(parts) == 2:
                out_path = os.path.join(py_lib_dir, parts[1])
                extract_file(tf, member, out_path)

def extract_file(tf, member, out_path):
    try:
        f = tf.extractfile(member)
        if f:
            os.makedirs(os.path.dirname(out_path), exist_ok=True)
            with open(out_path, "wb") as out:
                out.write(f.read())
            print(f"Extracted -> {out_path} ({os.path.getsize(out_path)} bytes)")
    except Exception:
        pass

assets_dir = r"android/app/src/main/assets"
bin_dir = os.path.join(assets_dir, "bin")
lib_dir = os.path.join(assets_dir, "lib")
py_lib_dir = os.path.join(assets_dir, "python_lib")

os.makedirs(bin_dir, exist_ok=True)
os.makedirs(lib_dir, exist_ok=True)
os.makedirs(py_lib_dir, exist_ok=True)

for pkg in PKGS:
    pkg_url = get_deb_url(pkg)
    if pkg_url:
        extract_deb_package(pkg_url, bin_dir, lib_dir, py_lib_dir)

# Download pure Python yt-dlp script
ytdlp_path = os.path.join(bin_dir, "yt-dlp")
print("Downloading pure Python yt-dlp script...")
req = urllib.request.Request("https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp", headers={'User-Agent': 'Mozilla/5.0'})
with urllib.request.urlopen(req) as resp, open(ytdlp_path, "wb") as out:
    out.write(resp.read())
print("Downloaded yt-dlp script:", os.path.getsize(ytdlp_path), "bytes")

print("All Android Bionic ARM64 binaries and Python stdlib successfully bundled!")
