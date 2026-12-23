set -eu
umask 077
ip link add wg0 type wireguard
ip address add 10.77.0.1/24 dev wg0
wg set wg0 listen-port 51828 private-key /keys/private
ip link set mtu 1380 up dev wg0
iptables -P FORWARD DROP
iptables -A INPUT -i wg0 -d 10.77.0.1 -p tcp -m multiport --dports 443,53 -j ACCEPT
iptables -A INPUT -i wg0 -d 10.77.0.1 -p udp --dport 53 -j ACCEPT
iptables -A INPUT -i wg0 -j DROP
iptables -A INPUT ! -i wg0 -d 10.77.0.1 -j DROP
dnsmasq --user=root --bind-interfaces --interface=wg0 --except-interface=lo --no-hosts --no-resolv --address=/sever.net/10.77.0.1
touch /tmp/up
trap 'exit 0' TERM INT
while :; do
  if ! curl --max-time 2 -fsS -H "Authorization: Bearer $GW_TOKEN" http://api:8080/internal/peers -o /tmp/next 2>/dev/null; then
    : >/tmp/next
  fi
  { printf '[Interface]\nListenPort = 51828\nPrivateKey = %s\n' "$(cat /keys/private)"; cat /tmp/next; } >/tmp/full
  wg syncconf wg0 /tmp/full || exit 1
  if [ -s /tmp/next ]; then
    wg show wg0 peers | curl --max-time 2 -fsS -H "Authorization: Bearer $GW_TOKEN" -H 'Content-Type: text/plain' --data-binary @- http://api:8080/internal/peers >/dev/null || true
  fi
  sleep 2
done
