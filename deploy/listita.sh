#!/usr/bin/env bash
# Maneja los ambientes de Listita (testing y produccion) en esta máquina.
#
#   ./listita.sh produccion up              levanta (o actualiza) el ambiente
#   ./listita.sh testing estado             contenedores y salud
#   ./listita.sh produccion logs [servicio] logs en vivo (db, api, scraper, web)
#   ./listita.sh produccion down            lo apaga (los datos quedan)
#   ./listita.sh produccion respaldo        guarda la base en respaldos/
#   ./listita.sh produccion importar ARCHIVO.db   carga una base SQLite existente
#   ./listita.sh testing copiar-de-produccion     testing queda con los datos de producción
set -euo pipefail

cd "$(dirname "$0")"

uso() {
  sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
}

[ $# -ge 2 ] || uso
ambiente=$1
accion=$2
shift 2

case "$ambiente" in
  testing | produccion) ;;
  *) echo "Ambiente desconocido: $ambiente (testing o produccion)"; exit 1 ;;
esac

if [ ! -f "$ambiente.env" ]; then
  echo "Falta $ambiente.env: copiá $ambiente.env.example y poné una contraseña propia."
  exit 1
fi
# Se leen las variables sin exportarlas: si quedaran en el entorno, docker compose
# las usaría por encima de --env-file y un ambiente pisaría al otro.
var() { grep "^$1=" "$2.env" | tail -1 | cut -d= -f2-; }
PUERTO_WEB=$(var PUERTO_WEB "$ambiente")
POSTGRES_USER=$(var POSTGRES_USER "$ambiente")
POSTGRES_DB=$(var POSTGRES_DB "$ambiente")

dc() {
  docker compose --env-file "$ambiente.env" -f docker-compose.yml "$@"
}

case "$accion" in
  up)
    mkdir -p importar
    # api y scraper usan la misma imagen: se construye una sola vez (desde api)
    # para que no choquen al construirla en paralelo.
    dc build api web
    dc up -d --no-build --remove-orphans
    dc ps
    echo "Listo: http://localhost:${PUERTO_WEB}/"
    ;;
  down) dc down ;;
  estado) dc ps ;;
  logs) dc logs -f --tail=100 "$@" ;;
  respaldo)
    mkdir -p respaldos
    archivo="respaldos/$ambiente-$(date +%Y%m%d-%H%M%S).sql.gz"
    dc exec -T db pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" | gzip > "$archivo"
    echo "Respaldo en $archivo"
    ;;
  importar)
    [ $# -eq 1 ] || { echo "Uso: $0 $ambiente importar ARCHIVO.db"; exit 1; }
    mkdir -p importar
    cp "$1" importar/base.db
    dc run --rm api precios-uy copiar-db sqlite:////importar/base.db --reemplazar
    rm -f importar/base.db
    ;;
  copiar-de-produccion)
    [ "$ambiente" = testing ] || { echo "Solo se copia de produccion a testing"; exit 1; }
    prod_user=$(var POSTGRES_USER produccion)
    prod_db=$(var POSTGRES_DB produccion)
    docker compose --env-file produccion.env -f docker-compose.yml exec -T db \
      pg_dump -U "$prod_user" -d "$prod_db" --clean --if-exists --no-owner \
      | dc exec -T db psql -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" > /dev/null
    echo "Testing tiene ahora los datos de producción"
    ;;
  *) uso ;;
esac
