@echo off
start "cloud-writer" /min node "c:\Users\LVJIANHAO\turtle-tank-monitor\cloud-function\cloud-writer.js"
cd /d "c:\Users\LVJIANHAO\turtle-tank-monitor\pc-bridge"
py -3.12 bridge.py
