import urllib.request
import re

def check_pkg(pkg_path):
    url = f"https://packages.termux.dev/apt/termux-main/pool/main/{pkg_path}"
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    try:
        with urllib.request.urlopen(req) as resp:
            html = resp.read().decode('utf-8')
            debs = re.findall(r'href="([^"]*aarch64\.deb)"', html)
            print(f"{pkg_path} -> {debs[-1] if debs else 'NONE'}")
    except Exception as e:
        print(f"{pkg_path} -> ERROR: {e}")

check_pkg("liba/libandroid-support/")
check_pkg("libf/libffi/")
check_pkg("o/openssl/")
check_pkg("s/sqlite/")
check_pkg("z/zlib/")
check_pkg("x/xz-utils/")
check_pkg("b/bzip2/")
check_pkg("libm/libmpdec/")
