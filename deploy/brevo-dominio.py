#!/usr/bin/env python3
"""Prepara el envío de correo con Brevo desde un dominio que está en Cloudflare (D82).
comprobar: muestra el estado en Brevo y los registros DNS que pide; no cambia nada.
crear: añade el dominio en Brevo si falta, crea en Cloudflare solo los registros que no existen (sin tocar ni borrar
los demás), pide a Brevo que lo autentique y añade el remitente si falta.
Uso: comprobar|crear DOMINIO REMITENTE NOMBRE. Nunca imprime claves.
"""
import json, os, sys, time, urllib.request, urllib.error

ACCION, DOMINIO, REMITENTE, NOMBRE = sys.argv[1:5]
BREVO = os.environ.get("BREVO_API_KEY", "")
CF = os.environ.get("CLOUDFLARE_API_TOKEN", "")
if not BREVO:
    raise SystemExit("Falta el secreto BREVO_API_KEY en el repositorio de Mesada.")
if not CF:
    raise SystemExit("Falta el secreto CLOUDFLARE_API_TOKEN en el repositorio de Mesada.")

def call(base, headers, m, ruta, cuerpo=None):
    req = urllib.request.Request(base + ruta, method=m, data=json.dumps(cuerpo).encode() if cuerpo is not None else None,
                                 headers=headers | {"content-type": "application/json", "accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return (json.loads(raw) if raw else {}) | {"http": r.status}
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return json.loads(raw) | {"http": e.code}
        except Exception:
            return {"http": e.code}

brevo = lambda m, r, c=None: call("https://api.brevo.com/v3", {"api-key": BREVO}, m, r, c)
cf = lambda m, r, c=None: call("https://api.cloudflare.com/client/v4", {"authorization": "Bearer " + CF}, m, r, c)

cuenta = brevo("GET", "/account")
if cuenta["http"] != 200:
    raise SystemExit(f"Brevo rechaza la clave (HTTP {cuenta['http']}). Revisa que sea una clave API (xkeysib-…).")
print("Brevo: cuenta correcta, plan", [p.get("type") for p in cuenta.get("plan") or []])

zonas = cf("GET", f"/zones?name={DOMINIO}").get("result") or []
if not zonas:
    raise SystemExit(f"El token de Cloudflare no ve la zona {DOMINIO}.")
zona = zonas[0]["id"]

dom = brevo("GET", f"/senders/domains/{DOMINIO}")
if dom["http"] == 404:
    if ACCION == "comprobar":
        raise SystemExit(f"{DOMINIO} todavía no está en Brevo. Lanza el flujo con «crear».")
    alta = brevo("POST", "/senders/domains", {"name": DOMINIO})
    print("Alta del dominio en Brevo: HTTP", alta["http"], alta.get("message", ""))
    dom = brevo("GET", f"/senders/domains/{DOMINIO}")
if dom["http"] != 200:
    raise SystemExit(f"Brevo no devuelve el dominio (HTTP {dom['http']}): {dom.get('message', '')}")

def nombre(host):
    host = (host or "@").strip().rstrip(".")
    if host in ("@", "", DOMINIO):
        return DOMINIO
    return host if host.endswith("." + DOMINIO) else f"{host}.{DOMINIO}"

registros = [r for r in (dom.get("dns_records") or {}).values() if isinstance(r, dict) and r.get("type") and r.get("value")]
print("Brevo pide", len(registros), "registros DNS.")
for r in registros:
    tipo, valor, host = r["type"].upper(), r["value"].strip().strip('"'), nombre(r.get("host_name"))
    actuales = cf("GET", f"/zones/{zona}/dns_records?type={tipo}&name={host}").get("result") or []
    iguales = [x for x in actuales if x["content"].strip('"').rstrip(".") == valor.rstrip(".")]
    estado = "ya existe" if iguales else "falta"
    if not iguales and ACCION == "crear":
        if tipo == "TXT" and host.startswith("_dmarc.") and actuales:
            estado = "ya hay otro DMARC; no se toca"
        elif tipo == "CNAME" and actuales:
            estado = "ya hay otro CNAME con ese nombre; no se toca"
        else:
            c = cf("POST", f"/zones/{zona}/dns_records", {"type": tipo, "name": host, "content": valor, "ttl": 1, "proxied": False,
                                                           "comment": "Brevo (Mesada D82)"})
            estado = "creado" if c.get("success") else f"error {c.get('errors')}"
    print(f"  {tipo:5} {host:40} {estado} (en Brevo: {'ok' if r.get('status') else 'pendiente'})")

if ACCION == "crear":
    for intento in range(6):
        a = brevo("PUT", f"/senders/domains/{DOMINIO}/authenticate")
        dom = brevo("GET", f"/senders/domains/{DOMINIO}")
        if dom.get("authenticated"):
            break
        print("  Brevo aún no ve los registros; espero 20 s…", a.get("message", ""))
        time.sleep(20)
print("Dominio autenticado en Brevo:", bool(dom.get("authenticated")), "· verificado:", bool(dom.get("verified")))

remitentes = brevo("GET", "/senders").get("senders") or []
existe = [s for s in remitentes if s.get("email", "").lower() == REMITENTE.lower()]
if not existe and ACCION == "crear":
    s = brevo("POST", "/senders", {"name": NOMBRE, "email": REMITENTE})
    print("Remitente", REMITENTE, ": HTTP", s["http"], s.get("message", ""))
    existe = [x for x in brevo("GET", "/senders").get("senders") or [] if x.get("email", "").lower() == REMITENTE.lower()]
print("Remitente", REMITENTE, ":", "activo" if existe and existe[0].get("active") else ("existe, inactivo" if existe else "no existe"))
if ACCION == "crear" and not dom.get("authenticated"):
    raise SystemExit("El dominio aún no está autenticado. Vuelve a lanzar el flujo en unos minutos.")
