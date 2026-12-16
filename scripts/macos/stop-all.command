#!/bin/bash
# Stops the exhibition processes started by start-station.command on this iMac.
pkill -f "src/station/server.js" 2>/dev/null
pkill -f "src/coordinator/server.js" 2>/dev/null
pkill -f "MediaLabKiosk-" 2>/dev/null
pkill -f "start-station.command" 2>/dev/null
pkill caffeinate 2>/dev/null
echo "stopped"
