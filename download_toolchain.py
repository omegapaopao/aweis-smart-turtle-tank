"""多线程分块下载 — 解决 PlatformIO 工具链下载慢的问题"""
import os
import sys
import time
import threading
import urllib.request

URL = "https://dl.registry.ns3.platformio.org/tools/7e/eb/bb10eecc5a7e4f220cf676ccd7fbd0be8c660836de05a0041fbcde31c976/toolchain-riscv32-esp-windows_amd64-8.4.0+2021r2-patch5.tar.gz"
OUTPUT = os.path.expanduser("~/.platformio/.cache/downloads/riscv32-toolchain.tar.gz")
THREADS = 8  # 并发数

def get_file_size(url):
    """获取远程文件大小"""
    req = urllib.request.Request(url, method="HEAD")
    resp = urllib.request.urlopen(req, timeout=30)
    size = int(resp.headers.get("Content-Length", 0))
    print(f"文件大小: {size / 1024 / 1024:.1f} MB")
    return size

def download_chunk(url, start, end, index, results):
    """下载指定范围的字节块"""
    req = urllib.request.Request(url)
    req.add_header("Range", f"bytes={start}-{end}")
    for retry in range(3):
        try:
            resp = urllib.request.urlopen(req, timeout=120)
            data = resp.read()
            results[index] = data
            chunk_mb = len(data) / 1024 / 1024
            pct = (start / results['total_size']) * 100
            print(f"  线程{index:02d}: {start//1024//1024:3d}MB-{end//1024//1024:3d}MB ({chunk_mb:.1f}MB) 完成 [{pct:.0f}%]")
            return
        except Exception as e:
            print(f"  线程{index:02d}: 重试 {retry+1}/3 ({e})")
            time.sleep(5)
    raise Exception(f"线程{index} 下载失败")

def main():
    print("=" * 60)
    print("多线程下载 PlatformIO RISC-V 工具链")
    print("=" * 60)

    total_size = get_file_size(URL)
    if total_size == 0:
        print("无法获取文件大小!")
        sys.exit(1)

    chunk_size = total_size // THREADS
    threads = []
    results = {'total_size': total_size}

    start_time = time.time()

    for i in range(THREADS):
        start = i * chunk_size
        end = start + chunk_size - 1 if i < THREADS - 1 else total_size - 1
        t = threading.Thread(target=download_chunk, args=(URL, start, end, i, results))
        threads.append(t)
        t.start()

    for t in threads:
        t.join()

    elapsed = time.time() - start_time
    speed = total_size / elapsed / 1024 / 1024
    print(f"\n下载完成! 耗时: {elapsed:.0f}秒 | 平均速度: {speed:.1f} MB/s")

    # 合并分块
    print("合并分块...")
    with open(OUTPUT, "wb") as f:
        for i in range(THREADS):
            f.write(results[i])

    file_mb = os.path.getsize(OUTPUT) / 1024 / 1024
    print(f"文件已保存: {OUTPUT} ({file_mb:.1f} MB)")
    print("请运行: platformio run")

if __name__ == "__main__":
    main()
