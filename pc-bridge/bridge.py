"""
智能龟缸温度监控 — BLE 数据采集 + 本地 HTTP API

功能:
  1. 扫描并连接 TurtleSensor BLE 设备
  2. 订阅温度通知, 实时接收数据
  3. 存储到本地 SQLite 数据库
  4. 提供 HTTP REST API 供小程序查询
  5. 断线自动重连

配置: config.json
启动: py -3.12 bridge.py
"""

import asyncio
import json
import logging
import os
import sqlite3
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import aiohttp
from aiohttp import web
from bleak import BleakScanner, BleakClient

# ============================================================
# 配置
# ============================================================
CONFIG_FILE = Path(__file__).parent / "config.json"

def load_config():
    if CONFIG_FILE.exists():
        with open(CONFIG_FILE, "r", encoding="utf-8") as f:
            cfg = json.load(f)
            print(f"[配置] 已加载: {CONFIG_FILE}")
            return cfg
    default_config = {
        "device_id": "turtle_tank_1",
        "target_device_name": "TurtleSensor",
        "target_device_address": "",
        "service_uuid": "4fafc201-1fb5-459e-8fcc-c5c9c331914b",
        "characteristic_uuid": "beb5483e-36e1-4688-b7f5-ea07361b26a8",
        "scan_timeout": 10,
        "reconnect_delay": 5,
        "upload_interval": 5,
        "http_port": 8765
    }
    with open(CONFIG_FILE, "w", encoding="utf-8") as f:
        json.dump(default_config, f, indent=2, ensure_ascii=False)
    print(f"[配置] 已生成默认配置: {CONFIG_FILE}")
    return default_config

config = load_config()

TARGET_DEVICE_NAME = config["target_device_name"]
TARGET_DEVICE_ADDR = config.get("target_device_address", "")
SERVICE_UUID       = config["service_uuid"]
CHAR_UUID          = config["characteristic_uuid"]
DEVICE_ID          = config["device_id"]
SCAN_TIMEOUT       = config["scan_timeout"]
RECONNECT_DELAY    = config["reconnect_delay"]
UPLOAD_INTERVAL    = config["upload_interval"]
HTTP_PORT          = config.get("http_port", 8080)

# ============================================================
# SQLite 数据库
# ============================================================
DB_FILE = Path(__file__).parent / "temperature.db"

def init_db():
    conn = sqlite3.connect(str(DB_FILE))
    conn.execute("""
        CREATE TABLE IF NOT EXISTS temperature_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            device_id TEXT NOT NULL,
            temperature REAL NOT NULL,
            timestamp INTEGER NOT NULL,
            create_time TEXT NOT NULL
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_device_time ON temperature_records(device_id, timestamp)")
    conn.commit()
    conn.close()
    print(f"[数据库] SQLite 已就绪: {DB_FILE}")

def save_temperature(device_id, temperature):
    conn = sqlite3.connect(str(DB_FILE))
    now = datetime.now(timezone.utc).isoformat()
    ts = int(time.time() * 1000)
    conn.execute(
        "INSERT INTO temperature_records (device_id, temperature, timestamp, create_time) VALUES (?, ?, ?, ?)",
        (device_id, round(temperature, 1), ts, now)
    )
    conn.commit()
    conn.close()

CLOUD_WRITER_URL = config.get("cloud_writer_url", "http://127.0.0.1:8766")

async def upload_to_cloud(device_id, temperature):
    """推送温度数据到云数据库 (通过 cloud-writer 代理)"""
    try:
        ts = int(time.time() * 1000)
        async with aiohttp.ClientSession() as session:
            async with session.post(
                f"{CLOUD_WRITER_URL}/upload",
                json={"device_id": device_id, "temperature": round(temperature, 1), "timestamp": ts},
                timeout=aiohttp.ClientTimeout(total=5)
            ) as resp:
                if resp.status == 200:
                    data = await resp.json()
                    logger.info(f"[云上传] {temperature}°C | id:{data.get('data',{}).get('id','?')}")
                else:
                    logger.warning(f"[云上传失败] HTTP {resp.status}")
    except Exception as e:
        logger.warning(f"[云上传异常] {e}")

def query_temperature(device_id, hours=24, limit=200):
    conn = sqlite3.connect(str(DB_FILE))
    start_ts = int((time.time() - hours * 3600) * 1000)
    rows = conn.execute(
        "SELECT device_id, temperature, timestamp, create_time FROM temperature_records WHERE device_id = ? AND timestamp >= ? ORDER BY timestamp ASC LIMIT ?",
        (device_id, start_ts, min(limit, 500))
    ).fetchall()
    conn.close()
    return [{"device_id": r[0], "temperature": r[1], "timestamp": r[2], "createTime": r[3]} for r in rows]

def query_latest(device_id):
    conn = sqlite3.connect(str(DB_FILE))
    row = conn.execute(
        "SELECT device_id, temperature, timestamp, create_time FROM temperature_records WHERE device_id = ? ORDER BY timestamp DESC LIMIT 1",
        (device_id,)
    ).fetchone()
    conn.close()
    if row:
        return {"device_id": row[0], "temperature": row[1], "timestamp": row[2], "createTime": row[3]}
    return None

# ============================================================
# 日志
# ============================================================
LOG_FILE = Path(__file__).parent / "bridge.log"
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
    handlers=[
        logging.StreamHandler(sys.stdout),
        logging.FileHandler(LOG_FILE, encoding="utf-8")
    ]
)
logger = logging.getLogger(__name__)

# ============================================================
# 全局状态
# ============================================================
last_save_time = 0.0
current_temperature = None


# ============================================================
# HTTP API 服务
# ============================================================

async def api_get_temperature(request):
    device = request.query.get("device_id", DEVICE_ID)
    hours = int(request.query.get("hours", 24))
    limit = int(request.query.get("limit", 200))
    records = query_temperature(device, hours, limit)
    return web.json_response({
        "code": 0,
        "data": {"records": records, "total": len(records), "device_id": device},
        "message": "ok"
    })

async def api_get_latest(request):
    device = request.query.get("device_id", DEVICE_ID)
    record = query_latest(device)
    return web.json_response({
        "code": 0,
        "data": record,
        "message": "ok"
    })

async def api_status(request):
    return web.json_response({
        "code": 0,
        "data": {
            "current_temperature": current_temperature,
            "device_id": DEVICE_ID,
            "status": "running",
            "timestamp": int(time.time() * 1000)
        }
    })

@web.middleware
async def cors_middleware(request, handler):
    if request.method == "OPTIONS":
        resp = web.Response()
    else:
        resp = await handler(request)
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET,POST,OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return resp

def start_http_server():
    app = web.Application(middlewares=[cors_middleware])
    app.router.add_get("/api/temperature", api_get_temperature)
    app.router.add_get("/api/temperature/latest", api_get_latest)
    app.router.add_get("/api/status", api_status)
    return app


# ============================================================
# BLE 回调
# ============================================================
def notification_handler(sender, data):
    global current_temperature
    try:
        temp_str = data.decode("utf-8").strip()
        if temp_str.startswith("--"):
            return
        temp = float(temp_str)
        current_temperature = temp
        now_str = datetime.now().strftime("%H:%M:%S")
        logger.info(f"[{now_str}] 温度: {temp} C")
    except (ValueError, UnicodeDecodeError):
        pass


# ============================================================
# BLE 主循环
# ============================================================
async def ble_loop():
    global last_save_time, current_temperature

    while True:
        try:
            device_addr = TARGET_DEVICE_ADDR

            if not device_addr:
                logger.info(f"扫描 BLE (超时 {SCAN_TIMEOUT}s)...")
                target_device = None

                def scan_callback(device, adv_data):
                    nonlocal target_device
                    if device.name and TARGET_DEVICE_NAME == device.name:
                        target_device = device
                        logger.info(f"发现 {device.name} [{device.address}] RSSI: {adv_data.rssi}dBm")

                scanner = BleakScanner(detection_callback=scan_callback)
                await scanner.start()
                await asyncio.sleep(SCAN_TIMEOUT)
                await scanner.stop()

                if target_device is None:
                    logger.warning(f"未找到 '{TARGET_DEVICE_NAME}', {RECONNECT_DELAY}s 后重试...")
                    await asyncio.sleep(RECONNECT_DELAY)
                    continue
                device_addr = target_device.address

            logger.info(f"连接 {device_addr}...")
            async with BleakClient(device_addr, timeout=20.0) as client:
                if not client.is_connected:
                    logger.error("连接失败")
                    await asyncio.sleep(RECONNECT_DELAY)
                    continue

                logger.info(f"已连接")

                # 初始读数
                try:
                    temp_data = await client.read_gatt_char(CHAR_UUID)
                    temp_str = temp_data.decode("utf-8").strip()
                    if not temp_str.startswith("--"):
                        current_temperature = float(temp_str)
                        logger.info(f"初始温度: {current_temperature} C")
                except Exception:
                    pass

                await client.start_notify(CHAR_UUID, notification_handler)

                while client.is_connected:
                    now = time.time()
                    if current_temperature is not None and now - last_save_time >= UPLOAD_INTERVAL:
                        save_temperature(DEVICE_ID, current_temperature)
                        asyncio.create_task(upload_to_cloud(DEVICE_ID, current_temperature))
                        last_save_time = now
                    await asyncio.sleep(1)

                await client.stop_notify(CHAR_UUID)
                logger.warning("BLE 断开, 重连中...")

        except asyncio.CancelledError:
            return
        except Exception as e:
            logger.error(f"异常: {type(e).__name__}: {e}")
            await asyncio.sleep(RECONNECT_DELAY)


# ============================================================
# 主入口
# ============================================================
async def main():
    init_db()

    print("=" * 50)
    print("  智能龟缸温度监控 — BLE 采集 + HTTP API")
    print("=" * 50)
    logger.info("========== 启动 ==========")
    logger.info(f"设备名称: {TARGET_DEVICE_NAME}")
    logger.info(f"MAC 直连: {TARGET_DEVICE_ADDR if TARGET_DEVICE_ADDR else '(扫描模式)'}")
    logger.info(f"HTTP 端口: {HTTP_PORT}")
    logger.info(f"存储间隔: {UPLOAD_INTERVAL}s")
    logger.info(f"数据库: {DB_FILE}")

    # 启动 HTTP 服务
    app = start_http_server()
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "0.0.0.0", HTTP_PORT)
    await site.start()
    logger.info(f"HTTP API: http://localhost:{HTTP_PORT}/api/status")

    # BLE 采集
    try:
        await ble_loop()
    except KeyboardInterrupt:
        pass
    finally:
        await runner.cleanup()
        logger.info("已停止")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\n已退出")
