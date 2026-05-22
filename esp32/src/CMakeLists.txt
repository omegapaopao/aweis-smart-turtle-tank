# 主组件: 温度传感器固件
# 依赖 NimBLE (BLE 协议栈) 和 NVS Flash (存储 BLE 配对信息)
idf_component_register(
    SRCS "main.cpp"
    INCLUDE_DIRS "."
    REQUIRES bt nvs_flash
)
