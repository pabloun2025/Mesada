#!/usr/bin/env bash
# Operaciones de Mesada en el servidor compartido. Lo lanza .github/workflows/operar.yml (o a mano en /home/ubuntu/mesada).
#   ./deploy/operar.sh estado              → estado sin secretos (sí/no de cada clave, conexión de WhatsApp)
#   ./deploy/operar.sh preparar-whatsapp   → crea UNA VEZ la instancia «mesada» en la Evolution de consulares
#   ./deploy/operar.sh copia-r2-probar     → sube un fichero de prueba cifrado, lo baja, lo descifra y lo borra (sin datos)
#   ./deploy/operar.sh copia-r2 listar|ultima|descargar NOMBRE.gpg → copias externas cifradas (docs/despliegue.md §0.b)
#   ./deploy/operar.sh disco               → qué ocupa el disco (solo tamaños: Docker, carpetas de proyectos, copias, registros)
#   ./deploy/operar.sh limpiar-docker      → borra caché de construcción e imágenes sin usar (no toca contenedores, volúmenes ni datos)
#   ./deploy/operar.sh ampliar-disco       → tras agrandar el volumen en la consola de Oracle: usa el espacio nuevo (sin parar nada)
#   ./deploy/operar.sh activar-envios      → NOTIFY_REAL_SEND=true (correo y WhatsApp reales)
#   ./deploy/operar.sh desactivar-envios   → vuelve al modo simulado
#   ./deploy/operar.sh enlace-recuperacion USUARIO → SOLO A MANO por SSH: imprime un enlace de un solo uso (30 min)
#       para que un adulto sin correo recupere el acceso. No está en el workflow para que el enlace no quede en registros.
#   ./deploy/operar.sh admin-quitar-2fa USUARIO → SOLO A MANO por SSH: borra la verificación en dos pasos de un
#       administrador que perdió el móvil y los códigos. La vuelve a activar al entrar en Administración.
#   ./deploy/operar.sh admin-dar USUARIO         → SOLO A MANO por SSH: da acceso a la administración a un adulto.
# Nunca imprime claves ni el QR (el repositorio es público y los registros de Actions también).
# El QR se muestra dentro de la app, a los adultos de la familia administradora (Avisos → Línea de WhatsApp).
set -euo pipefail
cd /home/ubuntu/mesada
ENV_FILE=.env.production
COMPOSE=(docker compose --env-file "$ENV_FILE" -f docker-compose.oracle.yml)
getv() { sed -nE "s/^$1=['\"]?([^'\"]*)['\"]?$/\1/p" "$ENV_FILE" | head -1; }
setv() {
  python3 - "$ENV_FILE" "$1" "$2" <<'PY'
import sys; from pathlib import Path
p, k, v = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
lines = [l for l in p.read_text().splitlines() if not l.startswith(k + '=')]
lines.append(f"{k}='{v}'"); p.write_text('\n'.join(lines) + '\n'); p.chmod(0o600)
PY
}
yesno() { [ -n "$1" ] && echo sí || echo no; }
reload_app() { "${COMPOSE[@]}" up -d --no-deps --force-recreate app >/dev/null; }
# Llamada a Evolution desde un contenedor efímero en la red compartida. La clave va por entorno (-e K), no en la línea de órdenes.
evo() {
  local key="$1"; shift
  K="$key" docker run --rm --network citas-prod_interna -e K postgres:16.9-alpine \
    sh -c "wget -qO- -T 15 --header \"apikey: \$K\" --header 'content-type: application/json' $*" 2>/dev/null || true
}

case "${1:-estado}" in
  estado)
    echo "Envíos reales (NOTIFY_REAL_SEND): $(getv NOTIFY_REAL_SEND)"
    echo "Correo: proveedor=$(getv EMAIL_PROVIDER) $(getv EMAIL_PROVIDER_NAME) · clave de Resend: $(yesno "$(getv RESEND_API_KEY)") · clave de Brevo: $(yesno "$(getv BREVO_API_KEY)") · remitente=$(getv MAIL_FROM)"
    tok=$(getv EVOLUTION_INSTANCE_TOKEN)
    echo "WhatsApp: instancia=$(getv EVOLUTION_INSTANCE) · token: $(yesno "$tok")"
    if [ -n "$tok" ]; then
      st=$(evo "$tok" "http://evolution-api:8080/instance/connectionState/$(getv EVOLUTION_INSTANCE)" | sed -nE 's/.*"state":"([a-z]+)".*/\1/p')
      echo "WhatsApp conexión: ${st:-sin respuesta (¿el token de instancia no vale para esta ruta?)}"
    fi
    echo "--- Copia externa cifrada en R2 (solo sí/no, nunca valores) ---"
    echo "endpoint: $(yesno "$(getv R2_ENDPOINT)") · bucket: $(yesno "$(getv R2_BUCKET)") · clave de acceso: $(yesno "$(getv R2_ACCESS_KEY_ID)") · clave secreta: $(yesno "$(getv R2_SECRET_ACCESS_KEY)") · contraseña de cifrado: $(yesno "$(getv BACKUP_PASSPHRASE)")"
    "${COMPOSE[@]}" logs --no-color --tail=400 backup 2>/dev/null | grep -E 'R2 (OK|ERROR)|copia externa' | tail -4 || true
    # Diagnóstico sin datos personales: ni direcciones ni nombres.
    echo "--- Cuentas de adulto con correo (necesario para recuperar la contraseña) ---"
    "${COMPOSE[@]}" exec -T db psql -U mesada -d mesada -tAc "SELECT 'con correo: ' || count(*) FILTER (WHERE email IS NOT NULL) || ' · sin correo: ' || count(*) FILTER (WHERE email IS NULL) FROM users WHERE role = 'adult' AND active" || true
    echo "--- Peticiones de recuperación (24 h) ---"
    "${COMPOSE[@]}" exec -T db psql -U mesada -d mesada -tAc "SELECT count(*) FROM password_resets WHERE created_at > now() - interval '24 hours'" || true
    echo "--- Últimos 10 envíos externos (evento · canal · estado · error) ---"
    "${COMPOSE[@]}" exec -T db psql -U mesada -d mesada -tAc "SELECT to_char(created_at AT TIME ZONE 'Europe/Madrid','DD/MM HH24:MI') || ' · ' || event || ' · ' || channel || ' · ' || status || ' · ' || coalesce(provider,'-') || ' · ' || coalesce(left(last_error,120),'') FROM notification_outbox ORDER BY created_at DESC LIMIT 10" || true
    "${COMPOSE[@]}" ps --format '{{.Service}}: {{.Status}}'
    ;;
  preparar-whatsapp)
    instance=$(getv EVOLUTION_INSTANCE); instance=${instance:-mesada}
    global=$(sed -nE "s/^EVOLUTION_API_KEY=['\"]?([^'\"]*)['\"]?$/\1/p" /home/ubuntu/consulares/.env.production | head -1)
    [ -n "$global" ] || { echo "No se encontró la clave de Evolution de consulares."; exit 1; }
    tok=$(getv EVOLUTION_INSTANCE_TOKEN); [ -n "$tok" ] || tok=$(openssl rand -hex 24)
    if evo "$global" "'http://evolution-api:8080/instance/fetchInstances?instanceName=$instance'" | grep -q "\"$instance\""; then
      echo "La instancia «$instance» ya existía: no se modifica."
    else
      body="{\"instanceName\":\"$instance\",\"token\":\"$tok\",\"integration\":\"WHATSAPP-BAILEYS\",\"qrcode\":false,\"groupsIgnore\":true,\"alwaysOnline\":false,\"readMessages\":false,\"readStatus\":false,\"syncFullHistory\":false}"
      out=$(evo "$global" "--post-data '$body' http://evolution-api:8080/instance/create")
      echo "$out" | grep -q "\"$instance\"" || { echo "Evolution no confirmó la creación."; exit 1; }
      echo "Instancia «$instance» creada (solo envío, sin webhook ni historial)."
    fi
    setv EVOLUTION_INSTANCE "$instance"
    setv EVOLUTION_INSTANCE_TOKEN "$tok"
    reload_app
    echo "Listo: vincula el móvil en la app → Avisos → Línea de WhatsApp."
    ;;
  copia-r2)
    shift
    "${COMPOSE[@]}" exec -T backup sh /r2.sh "${@:-listar}"
    ;;
  disco)
    set +e +o pipefail  # informe de solo lectura: un permiso denegado en una carpeta no debe cortarlo
    # Solo tamaños y nombres de carpetas de primer nivel: ningún dato de usuarios.
    echo "--- Disco del servidor ---"; df -h / | tail -1 | awk '{print "total " $2 " · usado " $3 " (" $5 ") · libre " $4}'
    echo "--- Docker (imágenes, contenedores, volúmenes, caché de construcción) ---"; docker system df
    echo "--- Carpetas en /home/ubuntu ---"; du -sh /home/ubuntu/*/ 2>/dev/null | sort -rh | head -15
    echo "--- Copias de seguridad por proyecto ---"
    for d in /home/ubuntu/*/backups; do if [ -d "$d" ]; then echo "$(du -sh "$d" 2>/dev/null | cut -f1)  $d ($(find "$d" -type f 2>/dev/null | wc -l) ficheros)"; fi; done
    echo "--- Registros ---"
    sudo -n journalctl --disk-usage 2>/dev/null || echo "journal: sin permiso para medirlo"
    sudo -n sh -c 'du -sh /var/lib/docker/containers 2>/dev/null' | sed 's/^/registros de contenedores: /' || echo "registros de contenedores: sin permiso para medirlo"
    sudo -n sh -c 'du -sh /var/lib/docker/volumes 2>/dev/null' | sed 's/^/volúmenes de Docker: /' || true
    ;;
  limpiar-docker)
    # Seguro para los otros proyectos: no borra contenedores (ni parados), volúmenes ni datos; solo caché e imágenes huérfanas.
    antes=$(df -k / | awk 'NR==2{print $4}')
    docker builder prune -f --keep-storage 3gb | tail -1
    docker image prune -f | tail -1
    despues=$(df -k / | awk 'NR==2{print $4}')
    echo "Liberado: $(( (despues - antes) / 1024 )) MB"
    df -h / | tail -1 | awk '{print "Ahora: usado " $3 " (" $5 ") · libre " $4}'
    ;;
  ampliar-disco)
    # Tras subir el tamaño del volumen de arranque en la consola de Oracle. Idempotente: si no hay espacio nuevo, no cambia nada.
    src=$(findmnt -no SOURCE /); fstype=$(findmnt -no FSTYPE /)
    disk="/dev/$(lsblk -no PKNAME "$src")"; part=$(echo "$src" | grep -oE '[0-9]+$')
    echo "Antes:"; df -h / | tail -1 | awk '{print "  total " $2 " · usado " $3 " (" $5 ") · libre " $4}'
    # Que el sistema vea el tamaño nuevo del volumen (lo que Oracle llama «rescan»).
    sudo -n dd iflag=direct if=/dev/oracleoci/oraclevda of=/dev/null count=1 2>/dev/null || true
    sudo -n sh -c "echo 1 > /sys/class/block/$(basename "$disk")/device/rescan" 2>/dev/null || true
    sleep 3
    lsblk -o NAME,SIZE,TYPE,MOUNTPOINT "$disk"
    sudo -n growpart "$disk" "$part" || echo "(growpart: no hay espacio nuevo en el volumen o la partición ya ocupa todo)"
    case "$fstype" in
      ext4) sudo -n resize2fs "$src" ;;
      xfs) sudo -n xfs_growfs / ;;
      *) echo "Sistema de archivos $fstype: amplíalo a mano"; exit 1 ;;
    esac
    echo "Después:"; df -h / | tail -1 | awk '{print "  total " $2 " · usado " $3 " (" $5 ") · libre " $4}'
    ;;
  copia-r2-probar)
    "${COMPOSE[@]}" exec -T backup sh /r2.sh probar
    ;;
  activar-envios)
    setv NOTIFY_REAL_SEND true
    reload_app
    echo "Envíos reales ACTIVADOS."
    [ -n "$(getv RESEND_API_KEY)$(getv BREVO_API_KEY)" ] || echo "AVISO: no hay clave de correo; el correo seguirá simulado."
    [ -n "$(getv EVOLUTION_INSTANCE_TOKEN)" ] || echo "AVISO: falta preparar WhatsApp; seguirá simulado."
    ;;
  desactivar-envios)
    setv NOTIFY_REAL_SEND false
    reload_app
    echo "Envíos reales desactivados (modo simulado)."
    ;;
  enlace-recuperacion)
    [ -t 1 ] || { echo "Ejecútelo a mano en una terminal (no desde GitHub Actions)."; exit 1; }
    user="${2:-}"; [[ "$user" =~ ^[A-Za-z0-9._-]{3,32}$ ]] || { echo "Uso: $0 enlace-recuperacion USUARIO"; exit 1; }
    token=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')
    hash=$(printf '%s' "$token" | sha256sum | cut -d' ' -f1)
    n=$("${COMPOSE[@]}" exec -T db psql -U mesada -d mesada -v ON_ERROR_STOP=1 -tAc \
      "WITH u AS (SELECT id FROM users WHERE lower(username) = lower('$user') AND role = 'adult' AND active)
       INSERT INTO password_resets(user_id, token_hash, expires_at) SELECT id, '$hash', now() + interval '30 minutes' FROM u RETURNING 1" | wc -l)
    [ "$n" -ge 1 ] || { echo "No hay ningún adulto activo con ese usuario."; exit 1; }
    echo "Abre este enlace en los próximos 30 minutos (un solo uso):"
    echo "$(getv APP_BASE_URL)/restablecer?token=$token"
    ;;
  admin-quitar-2fa|admin-dar)
    [ -t 1 ] || { echo "Ejecútelo a mano en una terminal (no desde GitHub Actions)."; exit 1; }
    user="${2:-}"; [[ "$user" =~ ^[A-Za-z0-9._-]{3,32}$ ]] || { echo "Uso: $0 $1 USUARIO"; exit 1; }
    if [ "$1" = admin-dar ]; then
      sql="UPDATE users SET is_superadmin = true WHERE lower(username) = lower('$user') AND role = 'adult' AND active RETURNING 1"
    else
      sql="WITH u AS (UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_enabled_at = NULL, totp_last_counter = NULL
                      WHERE lower(username) = lower('$user') AND is_superadmin RETURNING id),
                d AS (DELETE FROM admin_recovery_codes WHERE user_id IN (SELECT id FROM u)),
                t AS (DELETE FROM admin_trusted_devices WHERE user_id IN (SELECT id FROM u)),
                s AS (UPDATE sessions SET admin_verified_at = NULL WHERE user_id IN (SELECT id FROM u))
           INSERT INTO admin_audit(actor_id, action, user_id, data) SELECT NULL, 'admin.2fa_reset_ssh', id, '{}' FROM u RETURNING 1"
    fi
    n=$("${COMPOSE[@]}" exec -T db psql -U mesada -d mesada -v ON_ERROR_STOP=1 -tAc "$sql" | grep -c 1 || true)
    [ "$n" -ge 1 ] && echo "Hecho." || { echo "No hay ningún administrador/adulto activo con ese usuario."; exit 1; }
    ;;
  *) echo "Acción desconocida: $1"; exit 1 ;;
esac
