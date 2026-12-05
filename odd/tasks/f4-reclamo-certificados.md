# F4: reclamo de certificados por evento (grupo `certificates`)

Objetivo: reemplazar `issue-certificate` por el grupo `certificates` sobre la
arquitectura de `CLAUDE.md`, con su primer llamador real: la página genérica de
reclamo por evento. Rama `refactor/certificates-group`. Entrega `ask-on-risk`.
Pruebas: `deno task check` y `deno task test:db` (Supabase local con Docker).
Plan maestro: F4 de `PLAN-FUNNEL.md` (FN-04-01, FN-04-02 y parte de FN-05-01).

## Specs

- **S1. Primer llamador** (decisión del usuario, 2026-12-04, texto literal de la
  opción elegida): "Página genérica nueva certificado.html?evento=<slug> (paso 2
  del funnel), con Turnstile y límite de solicitudes. Conserva el autoservicio
  actual: cualquier inscrita al evento lo reclama. regalos.html y
  certificados.js salen de public/."
  - El archivo se llama `public/reclamar-certificado.html?evento=<slug>`:
    `public/certificado.html` ya existe como referencia de diseño del PDF
    (FN-04-06) y el nombre sigue el patrón de `validar-certificado.html`.
  - `public/regalos.html` y `public/certificados.js` pasan a `legacy/regalos/`
    (fuera de `public/`, no se publican; base para F5).
- **S2. Contrato HTTP** del grupo `certificates`:
  - `POST /functions/v1/certificates/claims` (y `/certificates/claims` para el
    runtime local), JSON `{ "event_code", "correo", "challenge_token" }`
    (reescrito por L11: el nombre ya no viaja en la solicitud).
  - 200: `{ "status" }`, con `status` en `issued`, `already_issued`, `pending`,
    `issued_email_delayed` (reescrito por L11). La respuesta no lleva el código,
    la URL de validación ni la de descarga: `download-certificate` entrega el
    PDF con solo el código, así que cualquiera de los tres permitiría
    descargarlo a quien reclama en nombre de otra persona. El certificado llega
    únicamente por correo a la dirección inscrita.
  - Error: `{ "error": "<CÓDIGO>" }` con el estado del mapeo único de
    `_shared/http/errors.ts`; `RATE_LIMITED` lleva `retry-after`. Códigos
    nuevos: `NOT_REGISTERED` (403), `CERTIFICATE_NOT_OFFERED` (409),
    `REGISTRATION_NAME_INCOMPLETE` (409, L11), `CERTIFICATE_GENERATION_FAILED`
    (502).
  - CORS con `corsHeaders` y `PUBLIC_SITE_URL`, como `public-api`.
- **S3. Elegibilidad** (dominio): el evento existe, está activo y tiene
  `codigo_prefijo` (sin prefijo, `CERTIFICATE_NOT_OFFERED`); la persona tiene
  una inscripción para **ese** evento, buscada por (correo, evento), nunca solo
  por correo (`NOT_REGISTERED` si no; se acepta que revele la inscripción, L11).
  El nombre del certificado sale de la inscripción, nunca de quien reclama
  (L11): espacios normalizados, de 5 a 160 caracteres, con al menos un espacio
  (mismo `CHECK` que la tabla). Si el nombre inscrito no cumple la regla, la
  respuesta es `REGISTRATION_NAME_INCOMPLETE` y no se crea ni se renderiza
  nada; solo se evalúa cuando hay que renderizar, así que no bloquea el reenvío
  de un certificado ya emitido.
- **S4. Protección contra abuso**: Turnstile y límites por IP y por correo,
  igual que la inscripción (`registerPublicRegistration`), con políticas propias
  del reclamo cuyos contadores no se comparten con los de la inscripción.
- **S5. Máquina de estados** (se conserva la de `issue-certificate`):
  `rendering → uploaded → emailed`, `failed` reintentable; un `rendering` de
  hace más de 2 minutos se considera caído y se reintenta; un `rendering`
  reciente responde `pending` sin enviar nada; `uploaded`, `emailed` y
  `external` no se vuelven a renderizar: cada reclamo reenvía el correo de
  entrega con el nombre guardado en la fila (L11) y responde `already_issued`,
  o `issued_email_delayed` si el envío falla. Un `external` nunca se modifica. Inserción concurrente: el conflicto de unicidad (correo, evento)
  recupera la fila existente. El código es
  `<codigo_prefijo><8 hex en mayúsculas>`, con la aleatoriedad inyectada.
- **S6. Almacenamiento** (raíz única, `PLAN-DOMINIO-ECCIA.md`): plantilla en
  `<NEXTCLOUD_ROOT_DIR>/plantillas/<event_code>.pdf`; PDF emitido en
  `<NEXTCLOUD_ROOT_DIR>/certificados/<event_code>/<año de emisión>/<código>.pdf`.
  `nextcloud_path` guarda la ruta completa relativa a la raíz WebDAV, así que
  `download-certificate` no cambia. Si falla el render o la subida, la fila
  queda `failed` con un mensaje fijo sin datos personales y la respuesta es
  `CERTIFICATE_GENERATION_FAILED`.
- **S7. Render**: solo estampa nombre, QR de la URL de validación y
  `Código: <código>` sobre la plantilla, con la geometría actual
  (`buildLayout()`, `htmlMm()`, `stampCertificate`). pdf-lib, fontkit y qrcode
  con versión exacta en `_shared/deps.ts`, cargados con `import()` dinámico solo
  en `certificates`. Se conservan las URL de fuentes estáticas.
- **S8. URL congeladas**: validación
  `<PUBLIC_SITE_URL>/validar-certificado.html?code=<código>`; descarga
  `<SUPABASE_URL>/functions/v1/download-certificate?code=<código>`.
- **S9. Correo de entrega**: operativo (se envía sin importar el
  consentimiento), plantilla única en `_shared/email/` con título, duración y
  fecha de la fila del evento, logo desde `PUBLIC_SITE_URL`, remitentes de la
  configuración, clave de idempotencia `certificate/<código>/<instante del
  intento en ms>` (cada reclamo es un envío distinto, L11). Si el envío falla
  después de subir el PDF, el certificado queda `uploaded` (válido y
  descargable), se anota el motivo en `certificate_error` y la respuesta es
  `issued_email_delayed`. Un reenvío que funciona pasa `uploaded` a `emailed`
  y limpia el motivo; un reenvío fallido de una fila `emailed` anota el motivo
  sin cambiar su estado (L15); una fila `external` nunca se toca. Un
  certificado `external` no tiene PDF: su correo lleva solo el botón de
  validación. Snapshot por evento.
- **S10. Página de reclamo**: lee `?evento=`, muestra el título del catálogo
  público; formulario con correo y Turnstile (sin nombre, L11); al emitir o
  reenviar indica que el certificado se envió al correo inscrito, sin enlaces;
  cada error se anuncia junto a su campo o en
  la región de estado; funciona con teclado; colores de los tokens de marca
  (`AGENTS.md`). Container/view separados, la vista sin `fetch`.
- **S11. Retiro**: se elimina `supabase/functions/issue-certificate/` y su
  entrada de `supabase/config.toml`; las aserciones PowerShell que la cubrían
  (`tests/certificate-generation.tests.ps1`,
  `tests/certificate-claim.tests.ps1`) se reemplazan por pruebas `deno test` de
  comportamiento en el mismo commit. Borrar la función ya desplegada en Supabase
  es un paso del usuario.

## Tareas

| ID | Specs       | Ruta                                      | Estado | Commit    |
| -- | ----------- | ----------------------------------------- | ------ | --------- |
| T1 | S2-S9, S11  | delegada (escritor backend, en paralelo)  | hecho  | `6dea33d` |
| T2 | S1, S2, S10 | delegada (escritor frontend, en paralelo) | hecho  | `96575f1` |
| T3 | S1-S11      | en línea: costura, `deno.json`, docs      | hecho  | `af88285` |
| T4 | S2, S3, S5, S9, S10 | en línea: una sola unidad de comportamiento (L11) | hecho | `1342b7b` + pruebas |

Disparador de la delegación: dos unidades independientes, con superficies
disjuntas y unidas solo por el contrato S2, de varios cientos de líneas cada
una, lanzadas juntas. Fuera de esta feature quedan FN-04-03 (`download` y
`validate` como adaptadores delgados), FN-04-04 (generación de plantillas,
decidida el 2026-12-04: salida 1, acción del operador; pendiente de
implementar), FN-04-05 (certificado de curso) y FN-04-06.

## Log

- L1 (2026-12-04, usuario): "ok, hazlo", en respuesta a la propuesta "actualizar
  los checkboxes de `PLAN-DOMINIO-ECCIA.md` a lo que ya está en el código y
  después migrar `issue-certificate`, que es lo que desbloquea NC-01 y DOM-01".
- L2 (2026-12-04, usuario): "docker si está disponible en el sistema". Estaba
  instalado con el motor detenido; se inició Docker Desktop.
- L3 (2026-12-04): `PLAN-DOMINIO-ECCIA.md` actualizado en `68b7ba3`.
- L4 (2026-12-04): datos en vivo (solo lectura): la tabla de certificados ya
  tiene FK al evento y único (correo, evento); seis eventos tienen
  `codigo_prefijo`. Supuestos abiertos, sin implementar: no se exige que el
  evento ya haya ocurrido para reclamar (el comportamiento actual tampoco lo
  hace); la plantilla de cada evento debe existir en la ruta de S6 antes de
  desplegar (NC-02, aprobación del usuario).
- L5 (2026-12-04, usuario): "En realidad te lo comenté alguna vez... sería
  preferible tener un dominio general tipo: inscripcion.littusgroup.com que
  sería una landing con información y eventos y las demás podrían ser derivadas
  tipo: inscripcion.littusgroup.com/evento, inscripcion.littusgroup.com/regalos,
  inscripcion.littusgroup.com/curso, inscripcion.littusgroup.com/verificacion o
  es muy complicado? o tal vez no lo estoy pensando bien"; luego "solo eccia,
  pero la cuestión es que los cursos y webinars se van a repetir cada año,
  rediseñar y publicar cada vez no parece tan escalable"; luego "entiendo,
  entonces no es necesario inscripcion.littusgroup.com/ut-2 sino un enlace
  genérico inscripcion.littusgroup.com/evento, literalmente evento"; y "ok,
  confío en tu" como aprobación de agregar F7 (catálogo,
  `/evento/?evento=<slug>`, duplicar edición) y de generar las plantillas desde
  los datos del evento (FN-04-04). Registrado en `PLAN-FUNNEL.md`. No cambia el
  alcance de esta feature.
- L6 (2026-12-04): T2 entregada por el escritor: 97 pruebas de frontend en
  verde. El padre consolidó los helpers DOM duplicados en
  `public/js/core/dom.js` y reutilizó `waitMessage` (regla "extender, no
  copiar"); `deno check
  public/js/` limpio. Pendiente de costura:
  `public_settings_test.ts` (entrada vieja de `public/certificados.js`),
  documentación de las suites PowerShell eliminadas, enlace muerto a
  `regalos.html` en `emails/eccia-ut1-lanzamiento.html` (correo ya enviado; se
  deja), y la cobertura que daba la suite borrada sobre
  `public/descargas/*.pdf`.
- L7 (2026-12-04): costura. `deno task check` 371 pruebas y `deno task test:db`
  24 en verde sobre el árbol unido; `6dea33d` pasa `check` solo en un worktree
  aislado; suites `landing` y `certificate-generation` OK con la decodificación
  UTF-8 del README.
- L8 (2026-12-04): verificador independiente (ítems de riesgo 2 y 3): S1-S11
  PASS, sin bloqueantes. Diferencial contra `afb68f5`: 32 respuestas de
  `public-api` idénticas y HMAC de límites sin alcance idénticos byte a byte.
  Sin ejercitar: Nextcloud, Resend y Turnstile reales, render con la plantilla
  de producción y la página en un navegador. Hallazgos no bloqueantes para
  decisión de producto: el 403 `NOT_REGISTERED` revela si un correo está
  inscrito (lo exige S3; acotado por los límites) y cualquiera que conozca el
  correo de una inscrita puede reclamar a su nombre (el PDF llega al correo de
  la inscrita).
- L9 (2026-12-04): revisión nativa del commit de documentación aprobada y
  acusada (`review-a173c09792a5fe30`). Disposición de sus avisos: R2-001
  corregido (FN-07-02 depende de FN-04-04); R2-002 corregido (dominio pendiente
  de decisión); R3-001 sin brecha real: la suite borrada verificaba enlaces de
  `regalos.html` a `public/descargas/*.pdf` y la migración ya aplicada de
  certificados; esos enlaces salieron con la página y la tabla está cubierta por
  `tests/db/`; R3-002: T1 está en `6dea33d`, por lo que ningún código lee ya
  esas dos variables (verificado por el verificador y la búsqueda del
  repositorio).
- L10 (2026-12-05): el usuario resolvió el dominio: "si ya está eccia, déjalo
  con eccia". Queda `eccia.littusgroup.com`; se descarta
  `inscripcion.littusgroup.com`. Registrado en `PLAN-FUNNEL.md` (F7).
- L11 (2026-12-05, usuario): "si, tomo tu recomendación", en respuesta a la
  propuesta de aceptar el hallazgo 1 de L8 (el 403 `NOT_REGISTERED` revela la
  inscripción) y, para el hallazgo 2, tomar el nombre de la inscripción y no
  devolver `certificate_url` en la respuesta, solo por correo. Al revisar el
  código: `download-certificate` entrega el PDF con solo el código
  (`download-certificate/index.ts:41-56`), así que la respuesta pasa a llevar
  solo `status`. Pregunta siguiente, respuesta del usuario: "Reenviar siempre
  (Recommended)": cada reclamo de un certificado ya emitido reenvía el correo
  a la dirección inscrita; los límites por correo (5 por hora) e IP acotan el
  abuso. Specs reescritas: S2, S3, S5, S9 y S10. Tarea nueva T4. Riesgo: ítem
  2 (protección del reclamo) e ítem 3 (contrato HTTP de `certificates`, aún no
  desplegado ni consumido fuera de esta rama).
- L12 (2026-12-05): T4 en línea. RED observado antes de implementar: 30
  pruebas del backend y 20 del frontend fallando. GREEN: `deno task check` con
  372 pruebas y 0 fallas; suites `certificate-generation` y `landing` OK (la
  segunda con la decodificación UTF-8 del README). Sin ejecutar: `deno task
  test:db`; T4 no cambia el puerto `Certificates`, su adaptador Supabase ni
  ninguna migración. `parseCertificateName` pasa a ser
  `printedNameFromRegistration` (sin el nombre de la solicitud no tenía otro
  llamador). Un `already_issued` que sale de perder una carrera de reinicio no
  envía nada: el ganador entrega el correo. Riesgo: ítems 2 y 3; corresponde
  verificador independiente.
- L13 (2026-12-05): verificador independiente sobre `1342b7b`: S1-S11 PASS,
  sin bloqueantes; sus sondas pasan a `tests/http/certificates_test.ts` (cada
  estado de fila devuelve solo `status` y un nombre enviado no llega al render,
  a la fila ni al correo; un nombre inscrito incompleto bloquea solo lo que se
  renderizaría). Revisión nativa de `1342b7b` concedida por el usuario,
  aprobada y acusada (`review-f4d5992f2d75dcf6`, cuatro lentes); el rango
  acumulado de la rama excedía el presupuesto de contexto y no creó
  autoridad. Avisos no bloqueantes, como trabajo posterior: un reenvío
  fallido de una fila `emailed` o `external` no deja rastro (sin
  `certificate_error` ni log) y el comentario del `catch` de `deliver` no
  aplica a `external` (R2-001, R4); la clave por intento ya no deduplica
  reintentos de red (R4, consecuencia aceptada de L11); cada reenvío
  sobrescribe el id y la fecha del primer envío (R4). `markEmailed` sobre
  una fila `emailed` funciona en Supabase: `update` filtra solo por `id` y
  ninguna migración restringe la transición (lectura de código; `test:db` sin
  ejecutar).
- L14 (2026-12-05, usuario): "hazlos" (push y PR) y estrategia "Feature
  Branch Chain (Recommended)". Rastreador #38 en borrador
  (`feat/certificates-claim`, desde `main` con un commit vacío). Hijos: #39
  `68b7ba3`, `afb68f5`, `c990cb2` (345 líneas); #40 `c88352c` (2048); #41
  `e9025a5` (1129); #42 `d87cc7e` (1604); #43 `3e5bc23`, `d9a6407`, `824bb81`
  (2678); #44 `56e2425`, `1342b7b`, `1bf525d` y este registro (1379). Todos
  menos #39 piden `size:exception`: ningún corte cohesivo baja de 400. Cada
  corte pasó `deno task check` por separado. Usuario: "solo evalúa commits
  peligrosos, no todo".
- L15 (2026-12-05, usuario): "si es de riesgo, si... revísalo, sino no y
  continúa con los pendientes". `d87cc7e` evaluado `high` (retira una función
  desplegada, endpoint anónimo, workflow de despliegue): revisión nativa
  concedida, aprobada y acusada (`review-a6662c275c0c8e59`). Avisos: R1-001 la
  función `issue-certificate` desplegada sigue viva sin Turnstile ni límites
  hasta que el usuario la borre con la CLI (paso del usuario, prioritario);
  R1-002 la IP sale del primer valor de `x-forwarded-for` (lógica compartida
  con la inscripción, preexistente; pendiente); R2-001 comentario de
  `config.toml` corregido; R3-001 y R3-002 no aplican al árbol final (el
  llamador llega en #43 y `public/certificados.js` ya no se publica).
  Pendientes de la revisión de `1342b7b`: un reenvío fallido de una fila
  `emailed` ahora anota `certificate_error` y un envío exitoso lo limpia
  (memoria y Supabase); comentario del `catch` corregido. Aceptados sin
  cambio: la clave por intento (consecuencia de L11) y que cada reenvío
  registre el último envío. `deno task test:db` 24 en verde con la regla nueva
  del contrato. `PLAN-FUNNEL.md`: FN-04-01, FN-04-02 y FN-05-01 actualizados.
