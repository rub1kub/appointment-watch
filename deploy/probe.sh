#!/bin/sh
# Public pages only. No account data, browser profile or login.
set -eu
for url in https://lk.rzd-medicine.ru/ https://sdk-infoclinica.rzd-medicine.ru/logged-in https://esia.gosuslugi.ru/; do
  curl -sS --max-time 15 --connect-timeout 6 --proto '=https' --output /dev/null \
    --write-out "$url HTTP=%{http_code} TLS=%{ssl_verify_result} seconds=%{time_total}" "$url" || printf ' Connection failed'
  printf '\n'
done
