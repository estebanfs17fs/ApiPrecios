# Despliegue: testing y producción en una máquina

Cada ambiente son cuatro contenedores separados, con la misma estructura en los dos:

| Contenedor | Qué es | ¿Se llega desde afuera? |
|---|---|---|
| `db` | Servidor de datos (PostgreSQL 16), con su propio volumen | No. Red interna sin salida a internet |
| `api` | Backend (FastAPI) | No. Solo lo ve el frontend |
| `scraper` | Backend que scrapea cada N horas (mismo código que la API) | No. Sale a internet a leer los supermercados |
| `web` | Frontend (nginx con la app) y única puerta de entrada | **Sí**: producción en el **80**, testing en el **8080** |

```
internet ──► router ──► :80   web(prod) ──► api(prod) ──► db(prod)
                        :8080 web(test) ──► api(test) ──► db(test)
                                             scraper ──┘   (cada ambiente con lo suyo)
```

Testing y producción no se ven entre sí: redes y volúmenes distintos, y contraseñas distintas.
El nginx del frontend bloquea `POST /api/scrapear` (desde internet nadie puede disparar un scraping) y limita a 10 pedidos por segundo por IP.

## Instalar

En la máquina, con Docker y el plugin `docker compose`:

```bash
cd deploy
cp produccion.env.example produccion.env   # y cambiar POSTGRES_PASSWORD
cp testing.env.example testing.env         # otra contraseña
./listita.sh produccion up
./listita.sh testing up
```

Para pasar los datos que ya se tienen en SQLite a producción, y de ahí a testing:

```bash
./listita.sh produccion importar ~/projects/listita/precios_uy.db
./listita.sh testing copiar-de-produccion
```

## Firewall

```bash
sudo ./firewall.sh          # aplica
sudo ./firewall.sh estado   # reglas y puertos escuchando
```

- Todo lo entrante bloqueado salvo 80 y 8080.
- Desde la red local se llega a todo (SSH, CasaOS, RustDesk directo); desde internet, solo los puertos de Listita.
- No limita las salidas, y reinicia Docker al final: no lo corras con una búsqueda de precios en curso.
- Docker normalmente publica puertos por fuera de ufw. El script agrega las reglas de "ufw-docker" para que ufw también controle a los contenedores. Desde la red local se llega a todo lo publicado; desde internet, solo a 80 y 8080.
- El archivo original queda en `/etc/ufw/after.rules.antes-de-listita`.

## Acceso desde afuera (router)

En el router, redirigí los puertos TCP **80** y **8080** a la IP local de esta máquina, y fijale esa IP en el DHCP del router para que no cambie. Ningún otro puerto.

- Si la IP pública cambia, conviene un DNS dinámico (muchos routers lo traen).
- Si el proveedor usa CGNAT (la IP WAN del router es 100.64.x.x o privada), la redirección no funciona desde afuera: ahí hay que usar un túnel (Cloudflare Tunnel o Tailscale).
- No hay HTTPS todavía: hace falta un dominio. Con dominio se agrega un certificado de Let's Encrypt delante del 80.

## Búsqueda diaria de precios

El contenedor `scraper` busca precios todos los días a la hora de `SCRAP_HORA` (producción 05:00, testing 06:30, hora de Uruguay). Cada búsqueda queda registrada con lo que pasó en cada supermercado.

## Vista de administrador

`http://<máquina>/#/admin` (o `:8080/#/admin` en testing). Pide la clave `ADMIN_TOKEN` del `.env` del ambiente; sin clave configurada, la vista queda apagada. Desde ahí:

- Estado: productos por supermercado, cuándo se actualizó cada uno, último error y próxima búsqueda. Botón para buscar precios ahora (todos o algunos).
- Búsquedas de precios: cada corrida con productos, cambios de precio, avisos y errores por supermercado.
- Aumentos por período: variación promedio y mediana por supermercado y categoría, y los productos que más subieron o bajaron entre dos fechas.
- Historial de un producto: gráfico del precio en cada supermercado y cada cambio.

## Operación

```bash
./listita.sh produccion estado
./listita.sh produccion logs api          # db, api, scraper o web
./listita.sh produccion respaldo          # deploy/respaldos/produccion-FECHA.sql.gz
./listita.sh produccion up                # después de un git pull, reconstruye y actualiza
./listita.sh testing down                 # apaga; los datos quedan en el volumen
```
