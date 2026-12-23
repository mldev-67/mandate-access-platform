FROM alpine:3.22
RUN apk add --no-cache wireguard-tools iproute2 iptables dnsmasq curl tinyproxy
COPY infra/net.sh /net.sh
ENTRYPOINT ["sh","/net.sh"]
