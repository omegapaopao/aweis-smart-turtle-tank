"""
ESP32-C3 PlatformIO 包下载器
支持断点续传、自动重试、SHA256 校验
用法: py download_packages.py
"""
import requests
import hashlib
import os
import shutil
import time
import tarfile
from pathlib import Path

# ========== 配置 ==========
PLATFORMIO_DIR = Path.home() / ".platformio"
PACKAGES_DIR = PLATFORMIO_DIR / "packages"
CACHE_DIR = PLATFORMIO_DIR / "_cache"

# 镜像主机 (PlatformIO 自动切换)
MIRROR_HOSTS = [
    "dl.registry.platformio.org",
    "dl.registry.nm1.platformio.org",
]

# 需要下载的包 (数据来自 PlatformIO 注册表 API)
PACKAGES = [
    {
        "name": "toolchain-riscv32-esp",
        "dir_name": "toolchain-riscv32-esp@8.4.0+2021r2-patch5",
        "path": "/download/espressif/tool/toolchain-riscv32-esp/8.4.0+2021r2-patch5/toolchain-riscv32-esp-windows_amd64-8.4.0+2021r2-patch5.tar.gz",
        "sha256": "55c5c36593d87021ff19857d99da17a85fe4d708e77333e98ff54a8ac0ed1804",
        "estimated_mb": 247,
    },
    {
        "name": "framework-arduinoespressif32",
        "dir_name": "framework-arduinoespressif32@3.20017.241212+sha.dcc1105b",
        "path": "/download/platformio/tool/framework-arduinoespressif32/3.20017.241212+sha.dcc1105b/framework-arduinoespressif32-3.20017.241212+sha.dcc1105b.tar.gz",
        "sha256": "7dbcfb86f9dfd5ecf6c881ed8226239d9ef63f27e1e1a2ddd87a87762e2ffbc9",
        "estimated_mb": 235,
    },
    {
        "name": "tool-esptoolpy",
        "dir_name": "tool-esptoolpy@2.41100.0",
        "path": "/download/platformio/tool/tool-esptoolpy/2.41100.0/tool-esptoolpy-2.41100.0.tar.gz",
        "sha256": "ec80a347efa02e64706075575fbe07b32d3140f4c4aaa7002350ea7d9f71b826",
        "estimated_mb": 1,
    },
]


def sha256_file(filepath):
    """计算文件的 SHA256"""
    h = hashlib.sha256()
    with open(filepath, "rb") as f:
        for chunk in iter(lambda: f.read(128 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def try_download_with_mirrors(path, dest_path, max_retries=20):
    """
    尝试从多个镜像下载，每个镜像有独立的重试次数。
    返回 True 表示成功。
    """
    dest_path = Path(dest_path)
    tmp_path = dest_path.with_suffix(dest_path.suffix + ".part")
    archive_name = Path(path).name

    for mirror_idx, mirror_host in enumerate(MIRROR_HOSTS):
        url = f"https://{mirror_host}{path}"
        print(f"  镜像 [{mirror_idx + 1}/{len(MIRROR_HOSTS)}]: {mirror_host}")

        for attempt in range(max_retries):
            try:
                # 断点续传
                resume_pos = tmp_path.stat().st_size if tmp_path.exists() else 0
                headers = {"User-Agent": "PlatformIO/6.1.19"}
                if resume_pos > 0:
                    headers["Range"] = f"bytes={resume_pos}-"
                    print(f"  [续传] 从 {resume_pos / 1024 / 1024:.1f} MB 继续")

                resp = requests.get(
                    url,
                    headers=headers,
                    stream=True,
                    timeout=(30, 600),
                    allow_redirects=True,
                )

                if resp.status_code in (200, 206):
                    total = None
                    if "Content-Length" in resp.headers:
                        total = int(resp.headers["Content-Length"])
                        if resume_pos > 0:
                            total += resume_pos

                    mode = "ab" if resume_pos > 0 else "wb"
                    downloaded = resume_pos
                    last_update = time.time()

                    with open(tmp_path, mode) as f:
                        for chunk in resp.iter_content(chunk_size=256 * 1024):
                            if chunk:
                                f.write(chunk)
                                downloaded += len(chunk)
                                now = time.time()
                                if now - last_update >= 3:
                                    mb = downloaded / 1024 / 1024
                                    if total:
                                        pct = downloaded / total * 100
                                        total_mb = total / 1024 / 1024
                                        speed = (downloaded - resume_pos) / (now - last_update + 0.001) / 1024 / 1024
                                        print(f"  [{pct:4.0f}%] {mb:6.1f}/{total_mb:.0f} MB | {speed:.1f} MB/s   ", end="\r")
                                    else:
                                        print(f"  已下载: {mb:.1f} MB   ", end="\r")
                                    last_update = now

                    print()
                    tmp_path.rename(dest_path)
                    return True

                elif resp.status_code == 416:
                    # Range Not Satisfiable - 文件可能已完整
                    if tmp_path.exists():
                        tmp_path.rename(dest_path)
                    return True

                else:
                    print(f"  HTTP {resp.status_code}, 重试 {attempt + 1}/{max_retries}")
                    time.sleep(min(5 * (attempt + 1), 60))

            except (requests.ConnectionError, requests.Timeout,
                    requests.exceptions.ChunkedEncodingError,
                    requests.exceptions.ReadTimeout) as e:
                # 连接中断 - 常见于大文件下载
                mb = tmp_path.stat().st_size / 1024 / 1024 if tmp_path.exists() else 0
                print(f"\n  [断连] {type(e).__name__}: 已下载 {mb:.1f} MB")
                print(f"  重试 {attempt + 1}/{max_retries}, 等待后继续...")
                time.sleep(min(15 * (attempt + 1), 120))
            except Exception as e:
                print(f"\n  [错误] {type(e).__name__}: {e}")
                time.sleep(min(15 * (attempt + 1), 120))

        print(f"  镜像 {mirror_host} 全部重试失败, 尝试下一个镜像...")

    return False


def extract_tarball(archive_path, dest_dir):
    """解压 tar.gz 到目标目录 (自动处理 strip_components)"""
    dest_dir = Path(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)
    print(f"  解压中...")

    with tarfile.open(archive_path, "r:gz") as tar:
        # 检测是否需要 strip (看第一个成员是否只有一层目录)
        first_member = tar.getmembers()[0] if tar.getmembers() else None
        if first_member:
            top_dir = first_member.name.split("/")[0]
            # 如果所有文件都在同一个顶级目录下, 则 strip 一层
            all_same_top = all(m.name.startswith(top_dir + "/") or m.name == top_dir
                             for m in tar.getmembers())
            strip = 1 if all_same_top else 0
        else:
            strip = 0

        for member in tar.getmembers():
            parts = member.name.split("/", strip)
            if len(parts) <= strip:
                continue
            member.name = "/".join(parts[strip:])
            if member.name:
                tar.extract(member, dest_dir)

    print(f"  解压完成 -> {dest_dir}")


def main():
    print("=" * 60, flush=True)
    print("  ESP32-C3 PlatformIO 包下载器", flush=True)
    print("  断点续传 + 多镜像 + SHA256 校验", flush=True)
    print("=" * 60, flush=True)

    PACKAGES_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    total_pkgs = len(PACKAGES)
    for idx, pkg in enumerate(PACKAGES, 1):
        print(f"\n{'=' * 60}")
        print(f"[{idx}/{total_pkgs}] {pkg['name']}")
        print(f"  预估大小: ~{pkg['estimated_mb']} MB")

        pkg_dir = PACKAGES_DIR / pkg["dir_name"]

        # 检查已安装
        if pkg_dir.exists():
            piopm = pkg_dir / ".piopm"
            has_content = any(
                f.name != ".piopm" for f in pkg_dir.iterdir()
            )
            if has_content or piopm.exists():
                print(f"  [跳过] 已安装")
                continue

        # 清理空目录
        if pkg_dir.exists():
            shutil.rmtree(pkg_dir, ignore_errors=True)

        # 下载
        archive_name = Path(pkg["path"]).name
        cache_path = CACHE_DIR / archive_name

        need_download = True
        if cache_path.exists():
            # 校验已有文件
            print(f"  校验已有文件: {archive_name}")
            if sha256_file(cache_path) == pkg["sha256"]:
                print(f"  [校验通过] 文件完整, 跳过下载")
                need_download = False
            else:
                print(f"  [校验失败] 文件不完整, 重新下载")
                cache_path.unlink()
                # 也清理 .part 文件
                part_file = cache_path.with_suffix(cache_path.suffix + ".part")
                if part_file.exists():
                    part_file.unlink()

        if need_download:
            print(f"  下载: {archive_name}")
            if not try_download_with_mirrors(pkg["path"], cache_path):
                print(f"  [失败] 所有镜像均下载失败")
                continue

        # 校验
        print(f"  校验 SHA256...")
        file_sha = sha256_file(cache_path)
        if file_sha != pkg["sha256"]:
            print(f"  [错误] SHA256 不匹配!")
            print(f"    预期: {pkg['sha256']}")
            print(f"    实际: {file_sha}")
            cache_path.unlink()
            continue
        print(f"  [校验通过]")

        # 解压
        pkg_dir.mkdir(parents=True, exist_ok=True)
        try:
            extract_tarball(cache_path, pkg_dir)
        except Exception as e:
            print(f"  [错误] 解压失败: {e}")
            shutil.rmtree(pkg_dir, ignore_errors=True)
            continue

        # 创建 .piopm 标记
        piopm_file = pkg_dir / ".piopm"
        piopm_file.write_text("{}")

        print(f"  [完成] {pkg['name']}")

    print(f"\n{'=' * 60}")
    print(f"  全部操作完成!")
    print(f"  运行编译: cd esp32 && py -m platformio run")
    print(f"{'=' * 60}")


if __name__ == "__main__":
    main()
