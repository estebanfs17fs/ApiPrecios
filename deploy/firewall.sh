#!/usr/bin/env bash
# Firewall de la máquina (ufw): desde afuera solo entran los puertos de Listita.
#
#   sudo ./firewall.sh          aplica las reglas
#   sudo ./firewall.sh estado   muestra reglas y qué está escuchando
#
# - Entrante: todo bloqueado salvo PUERTOS_WEB (producción 80, testing 8080).
# - Desde la red local se llega a todo (SSH, paneles, etc.); desde internet, solo PUERTOS_WEB.
# - Las salidas no se tocan: RustDesk, actualizaciones y el scraper siguen funcionando.
# - Reinicia Docker al final: no lo corras mientras haya una búsqueda de precios en curso.
# - Docker publica puertos saltándose ufw. Se agregan las reglas de "ufw-docker" para
#   que ufw también mande sobre los contenedores: aunque alguien publique otro puerto
#   por error, desde internet no se llega.
set -euo pipefail

PUERTOS_WEB="${PUERTOS_WEB:-80 8080}"
MARCA="# BEGIN LISTITA UFW+DOCKER"

if [ "$(id -u)" -ne 0 ]; then
  echo "Correlo con sudo: sudo $0 $*"
  exit 1
fi

escuchando() {
  echo
  echo "Puertos escuchando en todas las interfaces (ufw decide cuáles llegan desde afuera):"
  ss -Htlnp '( sport > 0 )' | awk '$4 !~ /^(127\.|\[::1\])/ {print "  " $4 "  " $6}'
}

if [ "${1:-}" = estado ]; then
  ufw status verbose
  escuchando
  exit 0
fi

if ! command -v ufw > /dev/null; then
  apt-get update -qq && apt-get install -y -qq ufw
fi

# red local, p. ej. 192.168.1.0/24, para permitir SSH solo desde ahí
interfaz=$(ip route show default | awk '{print $5; exit}')
red_local=$(ip -o -4 route show dev "$interfaz" scope link | awk '{print $1; exit}')

echo "Interfaz: $interfaz  Red local: ${red_local:-desconocida}"

ufw --force reset > /dev/null
ufw default deny incoming
ufw default allow outgoing
ufw default deny routed

for puerto in $PUERTOS_WEB; do
  ufw allow "$puerto/tcp" comment "Listita"
done

# Desde la red de tu casa se sigue llegando a todo (SSH, CasaOS, RustDesk directo...);
# el bloqueo es para lo que viene de internet.
if [ -n "$red_local" ]; then
  ufw allow from "$red_local" comment "Red local"
fi
# Tailscale: tus equipos conectados a tu red privada de Tailscale llegan como desde casa
ufw allow in on tailscale0 comment "Tailscale"

# --- ufw manda también sobre Docker ---------------------------------------------
reglas=/etc/ufw/after.rules
if ! grep -q "$MARCA" "$reglas"; then
  cp "$reglas" "$reglas.antes-de-listita"
  cat >> "$reglas" << 'EOF'

# BEGIN LISTITA UFW+DOCKER
# Lo publicado por Docker pasa por ufw-user-forward ("ufw route allow ...").
# Desde la red local se llega a todo; desde internet, solo a lo permitido.
*filter
:ufw-user-forward - [0:0]
:ufw-docker-logging-deny - [0:0]
:DOCKER-USER - [0:0]
-A DOCKER-USER -j ufw-user-forward

-A DOCKER-USER -j RETURN -s 10.0.0.0/8
-A DOCKER-USER -j RETURN -s 172.16.0.0/12
-A DOCKER-USER -j RETURN -s 192.168.0.0/16

-A DOCKER-USER -p udp -m udp --sport 53 --dport 1024:65535 -j RETURN

-A DOCKER-USER -j ufw-docker-logging-deny -p tcp -m tcp --tcp-flags FIN,SYN,RST,ACK SYN -d 192.168.0.0/16
-A DOCKER-USER -j ufw-docker-logging-deny -p tcp -m tcp --tcp-flags FIN,SYN,RST,ACK SYN -d 10.0.0.0/8
-A DOCKER-USER -j ufw-docker-logging-deny -p tcp -m tcp --tcp-flags FIN,SYN,RST,ACK SYN -d 172.16.0.0/12
-A DOCKER-USER -j ufw-docker-logging-deny -p udp -m udp --dport 0:32767 -d 192.168.0.0/16
-A DOCKER-USER -j ufw-docker-logging-deny -p udp -m udp --dport 0:32767 -d 10.0.0.0/8
-A DOCKER-USER -j ufw-docker-logging-deny -p udp -m udp --dport 0:32767 -d 172.16.0.0/12

-A DOCKER-USER -j RETURN

-A ufw-docker-logging-deny -m limit --limit 3/min --limit-burst 10 -j LOG --log-prefix "[UFW DOCKER BLOCK] "
-A ufw-docker-logging-deny -j DROP

COMMIT
# END LISTITA UFW+DOCKER
EOF
fi

# El contenedor web escucha en el 80 adentro (producción y testing): ese es el
# puerto que ve la regla de reenvío después de que Docker traduce 80/8080 -> 80.
ufw route allow proto tcp from any to any port 80 comment "Listita contenedores web"

ufw --force enable
ufw reload > /dev/null
# Docker vuelve a armar su cadena al reiniciar; así la regla DOCKER-USER queda primera
if systemctl is-active --quiet docker; then
  systemctl restart docker
fi

ufw status verbose
escuchando
echo
echo "Desde internet entran solo: $PUERTOS_WEB. Desde la red local, todo."
echo "Falta redirigir esos puertos en el router hacia esta máquina."
