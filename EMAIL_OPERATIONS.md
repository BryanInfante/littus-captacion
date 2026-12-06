# Operación de correos ECCIA

Esta guía separa la infraestructura técnica de la operación cotidiana. El
objetivo es que las campañas se editen y programen desde Resend sin modificar el
código de la landing.

## Arquitectura elegida

- **Supabase** conserva las inscripciones y el consentimiento.
- **Resend Contacts + Segments** administrará la audiencia promocional.
- **Resend Broadcasts** permitirá editar, probar y programar campañas.
- `emails/eccia-base.html` es la plantilla maestra de respaldo.
- La Edge Function `sync-resend-contact` sincroniza únicamente los contactos
  cuyo campo `marketing_consent` sea verdadero.
- La Edge Function `send-registration-confirmation` envía una confirmación
  individual mediante `POST /emails` a cada persona inscrita, sin depender del
  consentimiento promocional.

No se debe colocar `RESEND_API_KEY` en `public/app.js`, GitHub Pages ni ningún
archivo público. Esa credencial deberá guardarse como secreto de una Edge
Function.

## Qué puedes editar en la plantilla

Busca y reemplaza estos marcadores antes de importar o enviar una campaña:

| Marcador        | Uso                                           |
| --------------- | --------------------------------------------- |
| `{{SUBJECT}}`   | Asunto interno del documento                  |
| `{{PREHEADER}}` | Texto corto que aparece junto al asunto       |
| `{{LOGO_URL}}`  | URL HTTPS pública del logo ECCIA              |
| `{{EYEBROW}}`   | Categoría corta, por ejemplo “Taller técnico” |
| `{{TITLE}}`     | Título principal                              |
| `{{BODY_HTML}}` | Contenido central                             |
| `{{CTA_URL}}`   | Enlace completo del botón                     |
| `{{CTA_LABEL}}` | Texto del botón                               |

No reemplaces `{{{contact.first_name|profesional}}}` ni
`{{{RESEND_UNSUBSCRIBE_URL}}}`: Resend utiliza esos campos para personalizar el
saludo y gestionar las bajas.

## Configuración activa en Resend

- Cuenta de Resend creada.
- Dominio `mail.littusgroup.com` verificado.
- API key guardada como secreto `RESEND_API_KEY` en Supabase.
- Segmento `ECCIA · Talleres y actividades` creado.
- Topic `Talleres y actividades ECCIA` creado.
- Remitente: `ECCIA <gestioneccia@mail.littusgroup.com>`.
- Reply-To: `formanager@littusgroup.com`.
- Broadcast `PLANTILLA MAESTRA · ECCIA` creado y validado mediante Test email.
- Enlace de cancelación de suscripción verificado.

La sincronización automática usa el segmento:
`109cb30f-74b0-47d3-810b-aa7b18994166`.

El Broadcast maestro debe permanecer como borrador. Para cada campaña se crea
una copia y se edita esa copia.

## Lista de control

Nunca envíes una campaña sin comprobar:

- que el segmento contiene solo personas con consentimiento;
- que el asunto y el preheader describen el contenido;
- que todos los enlaces funcionan;
- que el botón lleva al destino correcto;
- que el correo incluye la opción de cancelar la suscripción;
- que se envió una prueba a escritorio y móvil;
- que el remitente y el dominio están verificados;
- que no se incluyeron destinatarios mediante copia visible.

## Regla operativa

Los mensajes necesarios para participar en un taller —confirmación, acceso,
recordatorio y certificado— son comunicaciones operativas. Las invitaciones a
otros talleres o promociones solo se envían a quienes marcaron el consentimiento
opcional.

La confirmación usa una clave de idempotencia vinculada al identificador de la
inscripción y registra en Supabase el ID de Resend, la fecha de envío y el
último error. No usa Contacts, Segments, Topics ni enlaces de baja promocional.

## Accesos al aula virtual (`send-course-access`)

Correo **operativo**: entrega las credenciales de `cursos.littusgroup.com` a los
inscritos de un curso. Va a todos sin mirar `marketing_consent`, uno por uno con
`POST /emails` e `Idempotency-Key`, nunca por Broadcasts.

A diferencia de las funciones de un solo uso del lanzamiento UT1, esta es
permanente y sirve para cualquier curso: el curso, el nombre y las credenciales
viajan en el payload.

Plantilla editable: `emails/eccia-end-vtptmt-acceso.html`. La copia que se envía
vive en `supabase/functions/send-course-access/template.ts` porque una Edge
Function no puede leer el repositorio en tiempo de ejecución; si cambias una,
cambia la otra.

Las contraseñas **no se guardan en la base ni en el repositorio**. Solo existen
en el payload del envío. El `preview` usa credenciales de muestra y ninguna
respuesta de la función devuelve una contraseña.

Orden obligatorio:

1. `mode: "preview"` — no envía nada. Devuelve cuántos inscritos hay y a quiénes
   les falta credencial.
2. `mode: "test"` + `test_email` — manda **una** copia con credenciales de
   muestra, para revisar diseño, asunto y remitente.
3. `mode: "send"` + `approval_phrase` — envía de verdad. Si a alguien de la
   lista le falta usuario o contraseña, **no envía nada a nadie** y
   devuelve 409.

```bash
curl -X POST "$SUPABASE_URL/functions/v1/send-course-access" \
  -H 'Content-Type: application/json' \
  --data @payload.json
```

El `payload.json` lleva credenciales reales: mantenlo fuera del repositorio y
bórralo después del envío.

## Funciones temporales desplegadas (pendientes de borrar)

Para el lanzamiento del curso **UT Nivel I** (asunto "Lanzamiento curso de
Ultrasonido Nivel I") se desplegaron dos Edge Functions de un solo uso vía el
MCP de Supabase. El MCP puede desplegar funciones pero **no borrarlas**, así que
quedaron en el proyecto remoto y **ya fueron deshabilitadas** (redeplegadas como
stubs que devuelven `410 Gone`; ya no leen `RESEND_API_KEY` ni envían nada).

| Función              | Uso original                                                                                          | Estado              |
| -------------------- | ----------------------------------------------------------------------------------------------------- | ------------------- |
| `send-ut1-test`      | Envío de una copia de prueba del correo al dueño del proyecto.                                        | Deshabilitada (410) |
| `send-ut1-broadcast` | Creó y envió el broadcast a `segment_id` del segmento de consentimiento vía la Resend Broadcasts API. | Deshabilitada (410) |

El envío promocional real se hace con la **Resend Broadcasts API**
(`POST /broadcasts` con `segment_id`, luego `POST /broadcasts/{id}/send`), nunca
con el endpoint crudo `/emails`: solo los Broadcasts resuelven
`{{{RESEND_UNSUBSCRIBE_URL}}}` y `{{{contact.first_name}}}`, y `segment_id`
garantiza alcanzar solo a contactos con consentimiento. La plantilla usada vive
en `emails/eccia-ut1-lanzamiento.html`.

Bórralas de forma permanente con el CLI de Supabase. El `--project-ref` es
`qfbhyzynpyqqcpuuibod` (el proyecto **viejo**, anterior al wipe del 2026-07-25),
porque es ahí donde siguen desplegadas — no en `dkvuihkwuuocjjsscuso`. Ver
`RECOVERY.md`.

```bash
supabase functions delete send-ut1-test --project-ref qfbhyzynpyqqcpuuibod
supabase functions delete send-ut1-broadcast --project-ref qfbhyzynpyqqcpuuibod
```

## Plantillas de certificado: operación del operador

Este procedimiento describe una acción local pendiente de autorización de
despliegue. No ejecutes despliegues ni apliques migraciones como parte de esta
guía de cambios. En producción, el esquema de firmantes debe aplicarse primero
mediante el proceso de migración aprobado; la migración
`20261205120000_add_certificate_signers.sql` crea las tablas sin datos de
producción. Configura también `OPERATOR_SECRET` de forma segura antes de iniciar
`operator`, según
[el procedimiento de rotación en README](README.md#secreto-del-operador-de-plantillas-de-certificados).
Nunca pongas el secreto en el body.

Antes de iniciar `operator`, publica el asset estático
`public/brand/assets/logo-certificate.png` en
`PUBLIC_SITE_URL/brand/assets/logo-certificate.png`. El proceso obtiene el logo
al arrancar y falla si el recurso no está disponible. Las firmas, en cambio, son
privadas: sube cada PNG a WebDAV bajo `<NEXTCLOUD_ROOT_DIR>/firmas/` y guarda
solo su ruta relativa `firmas/<archivo>.png` en la base. No hagas públicas ni
registres las firmas.

### Cargar firmantes con SQL manual

Usa el editor SQL autenticado como administrador y sustituye cada marcador por
datos reales aprobados fuera de este repositorio. No guardes información real de
firmantes en migraciones, documentación, fixtures o historial. Ejecuta una
inserción por firmante; `orden` admite `1` o `2`, y cada evento tiene como
máximo dos posiciones:

```sql
begin;

with nuevo_firmante as (
  insert into public.eccia_firmantes (nombre, cargo, firma_ruta)
  values ('<nombre real>', '<cargo real>', 'firmas/<archivo>.png')
  returning id
)
insert into public.eccia_evento_firmantes (masterclass_codigo, firmante_id, orden)
select '<codigo_evento>', id, 1
from nuevo_firmante;

-- Repite el bloque con los datos de un segundo firmante y orden = 2, si aplica.
commit;
```

El esquema real exige nombre y cargo recortados de 1–60 caracteres, una ruta
única que cumpla `firmas/[A-Za-z0-9_-]+.png`, referencia a un evento existente y
un orden único `1` o `2`. Las imágenes deben respetar los límites derivados del
tamaño impreso a 300 ppp: logo máximo 80 × 30 mm (aprox. 945 × 354 px) y cada
firma máximo 72 × 18 mm (aprox. 850 × 213 px). El constructor rechaza imágenes
mayores; no reduzcas artificialmente errores cambiando código o quitando la
comprobación.

### Previsualizar y publicar

Envía la petición desde un entorno operador seguro, con el header secreto y
`Content-Type: application/json`; no uses una página web ni publiques el header
en un ticket. `mode` omitido equivale a `preview`. Usa el host de Supabase
configurado para el proyecto aprobado y el `event_code` exacto:

```bash
curl --fail-with-body -X POST "$SUPABASE_URL/functions/v1/operator/certificate-templates" \
  -H 'Content-Type: application/json' \
  -H "x-eccia-operator-secret: $OPERATOR_SECRET" \
  --data '{"event_code":"<codigo_evento>"}' \
  --output preview.pdf \
  --dump-header preview-headers.txt
```

Si curl devuelve un código de salida distinto de cero, detente: no abras ni
apruebes `preview.pdf` como certificado. Con `--fail-with-body`, una respuesta
HTTP de error devuelve salida no cero y puede dejar el diagnóstico JSON en ese
archivo; revisa el estado en `preview-headers.txt` y el diagnóstico en un
entorno seguro, corrige la causa y elimina esa descarga fallida antes de repetir
preview.

Mantén PDF y headers fuera del repositorio y elimina las copias de trabajo según
la política local. La previsualización estampa `Nombre Apellido de Ejemplo` y el
código `MUESTRA`, no escribe plantilla, y responde `application/pdf`; los
headers `x-template-exists`, `x-issued-certificates` y `x-approval-phrase`
muestran el estado, el número de certificados ya emitidos y la frase exacta para
una eventual publicación. Revisa el PDF completo y confirma que título,
descripción, duración, fecha, logo y firmas correspondan al evento. La preview
en producción también es la prueba real de Edge Functions: un HTTP 546 significa
que no se publicó nada. El fallback local para ese límite está planificado, no
implementado.

Solo después de una revisión humana explícita, publica con `mode: "publish"` y
la frase exacta `PUBLICAR PLANTILLA <event_code>` (reemplaza el marcador con el
código del evento):

```json
{
  "event_code": "<codigo_evento>",
  "mode": "publish",
  "approval_phrase": "PUBLICAR PLANTILLA <codigo_evento>"
}
```

Si ya existe la plantilla, la publicación se rechaza con
`409 TEMPLATE_ALREADY_EXISTS`. Reemplazarla requiere que el operador decida
expresamente `"replace": true`; antes de hacerlo, considera
`x-issued-certificates`: los certificados ya emitidos no cambian, pero las
emisiones futuras usarán la plantilla nueva. La respuesta JSON informa
`replaced` y `issued_certificates`. La frase se compara exactamente; no la
recortes ni cambies mayúsculas.

### Respuestas y diagnóstico

| HTTP | Error                                                                               | Acción segura                                                                                                       |
| ---- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 400  | `INVALID_INPUT`                                                                     | Verifica JSON, `event_code`, `mode` y tipos de campos; no reintentes con datos secretos en el body.                 |
| 401  | `UNAUTHORIZED`                                                                      | Comprueba el header y el secreto vigente por el canal seguro; no lo imprimas.                                       |
| 403  | `APPROVAL_REQUIRED`                                                                 | No intentes publicar con otra frase: usa preview y confirma el código exacto.                                       |
| 404  | `EVENT_NOT_FOUND`                                                                   | Confirma el código de evento y sus datos en la fuente aprobada.                                                     |
| 409  | `TEMPLATE_ALREADY_EXISTS`                                                           | Revisa preview y conteo; solo continúa con decisión explícita de reemplazo.                                         |
| 422  | `TEMPLATE_CONTENT_INCOMPLETE`, `TEMPLATE_TEXT_OVERFLOW`, `TEMPLATE_IMAGE_TOO_LARGE` | Corrige los datos, textos o dimensiones indicados en `fields`; no omitas validaciones.                              |
| 502  | `TEMPLATE_GENERATION_FAILED`                                                        | `fields` identifica la etapa sin exponer causas ni rutas; inspecciona logs autorizados y los recursos de esa etapa. |
| 503  | `SERVICE_UNAVAILABLE`                                                               | El secreto no está configurado; pide al responsable que lo provisione.                                              |
| 405  | `METHOD_NOT_ALLOWED`                                                                | Usa `POST`; la respuesta indica `allow: POST`.                                                                      |

Las respuestas llevan `x-request-id`; los logs del operador contienen solo
status y método. No compartas el secreto, firmas, preview PDF ni errores
internos en logs externos.
