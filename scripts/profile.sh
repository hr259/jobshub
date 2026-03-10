#!/bin/bash

# ============================================
# Performance Profiling Scripts using Clinic.js
# ============================================

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${GREEN}=== Bulk Email Sender - Performance Profiling ===${NC}"

# Check if clinic is installed
if ! command -v clinic &> /dev/null; then
    echo -e "${YELLOW}Clinic.js not found. Installing...${NC}"
    npm install -g clinic
fi

# Create profiling directory
mkdir -p profiling

# ============================================
# Doctor - Collect metrics
# ============================================
profile_doctor() {
    echo -e "\n${GREEN}Running Clinic Doctor...${NC}"
    echo "This analyzes overall performance and identifies issues."
    
    clinic doctor --on-port 'sleep 30' -- node dist/main-v2.js &
    APP_PID=$!
    
    # Wait for app to start
    sleep 5
    
    # Generate load
    echo "Generating load..."
    npx autocannon -c 100 -d 20 http://localhost:3000/health
    
    wait $APP_PID
    
    echo -e "${GREEN}Doctor report generated!${NC}"
}

# ============================================
# Flame - CPU profiling
# ============================================
profile_flame() {
    echo -e "\n${GREEN}Running Clinic Flame...${NC}"
    echo "This creates a flamegraph of CPU usage."
    
    clinic flame -- node dist/main-v2.js &
    APP_PID=$!
    
    sleep 5
    
    # Generate CPU-intensive load
    echo "Generating CPU load..."
    for i in {1..100}; do
        curl -s http://localhost:3000/api/stats/dashboard > /dev/null &
    done
    
    sleep 20
    kill $APP_PID
    
    echo -e "${GREEN}Flame report generated!${NC}"
}

# ============================================
# Load Testing with Autocannon
# ============================================
load_test() {
    echo -e "\n${GREEN}Running Load Tests...${NC}"
    
    # Start app
    npm run build
    node dist/main-v2.js &
    APP_PID=$!
    
    sleep 3
    
    echo -e "\n${YELLOW}Test 1: Health endpoint (10s)${NC}"
    npx autocannon -c 100 -d 10 http://localhost:3000/health
    
    kill $APP_PID
}

# Main
case ${1:-menu} in
    doctor) profile_doctor ;;
    flame) profile_flame ;;
    load) load_test ;;
    *) echo "Usage: $0 {doctor|flame|load}" ;;
esac
