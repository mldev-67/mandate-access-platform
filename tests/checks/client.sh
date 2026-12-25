#!/bin/sh
set -eu
ip link add wg0 type wireguard
ip address add "$(awk '/^Address/ {print $3}' /client.conf)" dev wg0
sed -e '/^Address/d' -e '/^DNS/d' -e 's/^Endpoint.*/Endpoint = vpn:51828/' /client.conf | wg setconf wg0 /dev/stdin
ip link set mtu 1380 up dev wg0
ip route add 10.77.0.1/32 dev wg0
echo '10.77.0.1 portal.sever.net login.sever.net office.sever.net' >> /etc/hosts
if [ "$#" -gt 0 ]; then exec "$@"; fi
printf '^(portal|login|office)[.]sever[.]test(:443)?$\n' >/tmp/allowed
printf 'Filter "/tmp/allowed"\nFilterDefaultDeny Yes\nFilterExtended Yes\nPort 8888\nTimeout 15\nConnectPort 443\n' >/tmp/test.conf
exec tinyproxy -d -c /tmp/test.conf
