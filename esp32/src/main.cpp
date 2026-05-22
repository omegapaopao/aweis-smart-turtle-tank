/**
 * 智能龟缸温度监控 - ESP32-C3 BLE 温度传感器固件
 *
 * 硬件: ESP32-C3 SuperMini + DS18B20 防水温度传感器
 * 框架: ESP-IDF (NimBLE + FreeRTOS)
 * 接线: DS18B20 DATA → GPIO4, VCC → 3.3V, GND → GND
 *       4.7kΩ 上拉电阻连接在 DATA 和 VCC 之间
 */

extern "C" {
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "host/ble_hs.h"
#include "host/util/util.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"
#include "host/ble_hs_adv.h"
}

#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <driver/gpio.h>
#include <esp_log.h>
#include <nvs_flash.h>
#include <cstring>

// ===================== 引脚与常量 =====================
#define ONE_WIRE_BUS         GPIO_NUM_4   // DS18B20 数据引脚
#define TEMP_READ_INTERVAL_MS 1000         // 温度读取间隔 (毫秒)
#define TAG                   "Turtle"     // 日志标签

// ===================== BLE 参数 =====================
#define DEVICE_NAME  "TurtleSensor"

// Service UUID:  4fafc201-1fb5-459e-8fcc-c5c9c331914b
// Char UUID:     beb5483e-36e1-4688-b7f5-ea07361b26a8
// BLE 使用小端字节序, 需将 UUID 字符串的 16 字节整体反转
static const ble_uuid128_t svc_uuid = BLE_UUID128_INIT(
    0x4b, 0x91, 0x31, 0xc3, 0xc9, 0xc5, 0xcc, 0x8f,
    0x9e, 0x45, 0xb5, 0x1f, 0x01, 0xc2, 0xaf, 0x4f
);
static const ble_uuid128_t chr_uuid = BLE_UUID128_INIT(
    0xa8, 0x26, 0x1b, 0x36, 0x07, 0xea, 0xf5, 0xb7,
    0x88, 0x46, 0xe1, 0x36, 0x3e, 0x48, 0xb5, 0xbe
);

// ===================== 全局状态 =====================
static portMUX_TYPE ow_spinlock = portMUX_INITIALIZER_UNLOCKED;

static bool     ble_ready       = false;   // NimBLE 主机栈是否就绪
static bool     device_connected = false;   // BLE 客户端连接状态
static uint16_t conn_handle     = BLE_HS_CONN_HANDLE_NONE;
static uint16_t chr_val_handle  = 0;       // 特征值句柄 (用于通知)
static float    current_temp    = -127.0f; // 当前温度 °C

// 广播参数 (全局, 供断线重连复用)
static struct ble_hs_adv_fields adv_fields;
static struct ble_gap_adv_params adv_params;

// ==================== OneWire 位操作 (微秒级时序) ====================

static inline void ow_pull_low(void) {
    gpio_set_direction(ONE_WIRE_BUS, GPIO_MODE_OUTPUT);
    gpio_set_level(ONE_WIRE_BUS, 0);
}

static inline void ow_release(void) {
    gpio_set_direction(ONE_WIRE_BUS, GPIO_MODE_INPUT);
    gpio_set_pull_mode(ONE_WIRE_BUS, GPIO_PULLUP_ONLY);
}

// OneWire 复位: 拉低 480us, 释放, 等待存在脉冲
static bool ow_reset(void) {
    portENTER_CRITICAL(&ow_spinlock);
    ow_pull_low();
    esp_rom_delay_us(480);
    ow_release();
    esp_rom_delay_us(70);
    bool present = (gpio_get_level(ONE_WIRE_BUS) == 0);
    portEXIT_CRITICAL(&ow_spinlock);
    esp_rom_delay_us(410);
    return present;
}

static void ow_write_bit(bool bit) {
    portENTER_CRITICAL(&ow_spinlock);
    ow_pull_low();
    if (bit) {
        esp_rom_delay_us(6);   // 写 1: 拉低 6us, 释放 64us
        ow_release();
        esp_rom_delay_us(64);
    } else {
        esp_rom_delay_us(60);  // 写 0: 拉低 60us, 释放 10us
        ow_release();
        esp_rom_delay_us(10);
    }
    portEXIT_CRITICAL(&ow_spinlock);
}

static bool ow_read_bit(void) {
    bool bit;
    portENTER_CRITICAL(&ow_spinlock);
    ow_pull_low();
    esp_rom_delay_us(6);       // 拉低 6us
    ow_release();
    esp_rom_delay_us(9);       // 等待 9us 后采样
    bit = gpio_get_level(ONE_WIRE_BUS);
    portEXIT_CRITICAL(&ow_spinlock);
    esp_rom_delay_us(55);      // 等待时隙结束
    return bit;
}

static void ow_write_byte(uint8_t byte) {
    for (int i = 0; i < 8; i++) {
        ow_write_bit(byte & 0x01);
        byte >>= 1;
    }
}

static uint8_t ow_read_byte(void) {
    uint8_t byte = 0;
    for (int i = 0; i < 8; i++) {
        if (ow_read_bit()) byte |= (1 << i);
    }
    return byte;
}

// ===================== DS18B20 温度读取 =====================

/**
 * 读取 DS18B20 温度
 * @return 温度值 (°C), 失败返回 -127
 *
 * DS18B20 12 位转换需要约 750ms
 * 这里使用 vTaskDelay 而非忙等, 让出 CPU 给其他任务
 */
static float ds18b20_read_temp(void) {
    uint8_t scratchpad[9];

    // 第一步: 启动温度转换
    if (!ow_reset()) return -127.0f;
    ow_write_byte(0xCC);  // Skip ROM — 单传感器无需寻址
    ow_write_byte(0x44);  // Convert T

    // 等待转换完成 (750ms, 12-bit 精度)
    vTaskDelay(pdMS_TO_TICKS(750));

    // 第二步: 读取暂存器
    if (!ow_reset()) return -127.0f;
    ow_write_byte(0xCC);  // Skip ROM
    ow_write_byte(0xBE);  // Read Scratchpad

    for (int i = 0; i < 9; i++) {
        scratchpad[i] = ow_read_byte();
    }

    // CRC 校验 (可选但推荐)
    uint8_t crc = 0;
    for (int i = 0; i < 8; i++) {
        uint8_t val = scratchpad[i];
        for (int j = 0; j < 8; j++) {
            uint8_t mix = (crc ^ val) & 0x01;
            crc >>= 1;
            if (mix) crc ^= 0x8C;
            val >>= 1;
        }
    }
    if (crc != scratchpad[8]) {
        ESP_LOGW(TAG, "DS18B20 CRC 校验失败");
        return -127.0f;
    }

    // 温度 = (MSB << 8 | LSB) / 16.0 (12-bit 精度)
    int16_t raw = (scratchpad[1] << 8) | scratchpad[0];
    return raw / 16.0f;
}

// ===================== NimBLE GATT 访问回调 =====================

// 客户端读取特征值时调用
static int gatt_access_cb(uint16_t conn_handle, uint16_t attr_handle,
                          struct ble_gatt_access_ctxt *ctxt, void *arg) {
    char temp_str[10];
    if (current_temp > -100.0f) {
        snprintf(temp_str, sizeof(temp_str), "%.1f", current_temp);
    } else {
        snprintf(temp_str, sizeof(temp_str), "--.-");
    }

    switch (ctxt->op) {
    case BLE_GATT_ACCESS_OP_READ_CHR:
        os_mbuf_append(ctxt->om, temp_str, strlen(temp_str));
        return 0;
    default:
        return BLE_ATT_ERR_UNLIKELY;
    }
}

// ===================== NimBLE GAP 事件处理 =====================

static int gap_event_cb(struct ble_gap_event *event, void *arg) {
    switch (event->type) {
    case BLE_GAP_EVENT_CONNECT:
        if (event->connect.status == 0) {
            device_connected = true;
            conn_handle = event->connect.conn_handle;
            ESP_LOGI(TAG, "BLE 设备已连接");
        }
        return 0;

    case BLE_GAP_EVENT_DISCONNECT:
        device_connected = false;
        conn_handle = BLE_HS_CONN_HANDLE_NONE;
        ESP_LOGI(TAG, "BLE 设备已断开, 重新广播");
        ble_gap_adv_set_fields(&adv_fields);
        ble_gap_adv_start(BLE_OWN_ADDR_PUBLIC, NULL, BLE_HS_FOREVER,
                          &adv_params, gap_event_cb, NULL);
        return 0;

    case BLE_GAP_EVENT_ADV_COMPLETE:
        ESP_LOGI(TAG, "广播完成, 重新启动...");
        ble_gap_adv_set_fields(&adv_fields);
        ble_gap_adv_start(BLE_OWN_ADDR_PUBLIC, NULL, BLE_HS_FOREVER,
                          &adv_params, gap_event_cb, NULL);
        return 0;

    default:
        return 0;
    }
}

// ===================== NimBLE GATT 服务定义 =====================

static const struct ble_gatt_chr_def gatt_characteristics[] = {
    {
        .uuid           = &chr_uuid.u,
        .access_cb      = gatt_access_cb,
        .arg            = nullptr,
        .descriptors    = nullptr,
        .flags          = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_NOTIFY,
        .min_key_size   = 0,
        .val_handle     = &chr_val_handle,
        .cpfd           = nullptr,
    },
    {
        .uuid           = nullptr,
        .access_cb      = nullptr,
        .arg            = nullptr,
        .descriptors    = nullptr,
        .flags          = 0,
        .min_key_size   = 0,
        .val_handle     = nullptr,
        .cpfd           = nullptr,
    },
};

static const struct ble_gatt_svc_def gatt_services[] = {
    {
        .type            = BLE_GATT_SVC_TYPE_PRIMARY,
        .uuid            = &svc_uuid.u,
        .includes        = nullptr,
        .characteristics = gatt_characteristics,
    },
    {
        .type            = 0,
        .uuid            = nullptr,
        .includes        = nullptr,
        .characteristics = nullptr,
    },
};

// ===================== NimBLE 主机任务与同步 =====================

static void ble_on_sync(void) {
    ble_ready = true;
    ESP_LOGI(TAG, "NimBLE 主机栈已同步");
}

static void ble_on_reset(int reason) {
    ESP_LOGW(TAG, "NimBLE 主机栈重置 (reason=%d)", reason);
    ble_ready = false;
}

// NimBLE 事件循环 (在独立 FreeRTOS 任务中运行)
static void ble_host_task(void *param) {
    nimble_port_run();  // 阻塞, 处理所有 NimBLE 事件
}

// ===================== 温度读取任务 =====================

static void temp_task(void *param) {
    TickType_t last_wake = xTaskGetTickCount();

    while (true) {
        float temp = ds18b20_read_temp();

        if (temp > -100.0f) {
            current_temp = temp;
            char temp_str[10];
            snprintf(temp_str, sizeof(temp_str), "%.1f", current_temp);

            ESP_LOGI(TAG, "温度: %s °C", temp_str);

            // 如果有 BLE 设备连接, 推送通知
            if (device_connected && chr_val_handle != 0) {
                struct os_mbuf *om = ble_hs_mbuf_from_flat(temp_str, strlen(temp_str));
                if (om) {
                    ble_gattc_notify_custom(conn_handle, chr_val_handle, om);
                }
            }
        } else {
            ESP_LOGW(TAG, "DS18B20 读取失败! 请检查传感器接线");
        }

        vTaskDelayUntil(&last_wake, pdMS_TO_TICKS(TEMP_READ_INTERVAL_MS));
    }
}

// ===================== 应用入口 =====================

extern "C" void app_main(void) {
    // 初始化 NVS (NimBLE 存储配对信息需要)
    esp_err_t ret = nvs_flash_init();
    if (ret == ESP_ERR_NVS_NO_FREE_PAGES || ret == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        nvs_flash_erase();
        nvs_flash_init();
    }

    // 初始化 GPIO (OneWire)
    gpio_set_direction(ONE_WIRE_BUS, GPIO_MODE_INPUT);
    gpio_set_pull_mode(ONE_WIRE_BUS, GPIO_PULLUP_ONLY);

    ESP_LOGI(TAG, "╔══════════════════════════════════════╗");
    ESP_LOGI(TAG, "║  智能龟缸温度监控 - ESP32-C3 固件  ║");
    ESP_LOGI(TAG, "║  框架: ESP-IDF + NimBLE            ║");
    ESP_LOGI(TAG, "╚══════════════════════════════════════╝");

    // 初始化 NimBLE
    nimble_port_init();

    // 配置 NimBLE 主机栈回调
    ble_hs_cfg.sync_cb = ble_on_sync;
    ble_hs_cfg.reset_cb = ble_on_reset;

    // 配置 GAP (设备名称)
    ble_svc_gap_device_name_set(DEVICE_NAME);

    // 注册 GATT 服务
    ble_gatts_count_cfg(gatt_services);
    ble_gatts_add_svcs(gatt_services);

    // 启动 NimBLE 主机任务 (运行事件循环)
    nimble_port_freertos_init(ble_host_task);

    // 等待 NimBLE 主机栈同步完成
    ESP_LOGI(TAG, "等待 NimBLE 同步...");
    while (!ble_ready) {
        vTaskDelay(pdMS_TO_TICKS(10));
    }
    ESP_LOGI(TAG, "NimBLE 同步完成");

    // 设置广播数据, 包含设备名称
    memset(&adv_fields, 0, sizeof(adv_fields));
    adv_fields.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;
    adv_fields.name = (const uint8_t *)DEVICE_NAME;
    adv_fields.name_len = strlen(DEVICE_NAME);
    adv_fields.name_is_complete = 1;
    ble_gap_adv_set_fields(&adv_fields);

    // 配置并开始 BLE 广播
    adv_params = {
        .conn_mode      = BLE_GAP_CONN_MODE_UND,
        .disc_mode      = BLE_GAP_DISC_MODE_GEN,
        .itvl_min       = 0,
        .itvl_max       = 0,
        .channel_map    = 0,
        .filter_policy  = 0,
        .high_duty_cycle = 0,
    };
    ble_gap_adv_start(BLE_OWN_ADDR_PUBLIC, NULL, BLE_HS_FOREVER,
                      &adv_params, gap_event_cb, NULL);

    ESP_LOGI(TAG, "BLE 广播已启动");
    ESP_LOGI(TAG, "  设备名称: %s", DEVICE_NAME);
    ESP_LOGI(TAG, "  广播间隔: ~1 秒");

    // 复位 OneWire 总线, 检测传感器
    bool present = ow_reset();
    if (present) {
        ESP_LOGI(TAG, "DS18B20 传感器已检测到");
    } else {
        ESP_LOGW(TAG, "未检测到 DS18B20! 请检查接线");
    }

    // 创建温度读取任务 (栈 2KB, 优先级 1)
    xTaskCreate(temp_task, "temp", 2048, NULL, 1, NULL);

    ESP_LOGI(TAG, "系统初始化完成");
}
