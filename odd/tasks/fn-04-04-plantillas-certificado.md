# FN-04-04: plantillas de certificado generadas desde el evento

Objetivo, decisiones y riesgos: `PLAN-PLANTILLAS-CERTIFICADO.md` (fuente de
verdad del diseño). Rama `docs/certificate-templates-plan`, sobre la cadena F4.
Entrega `ask-on-risk`. Pruebas: `deno task check` y `deno task test:db`.

## Specs

- **S1. Salida 1** (decisión del usuario, 2026-12-04): "la plantilla de cada
  evento se genera desde los datos de su fila (título, descripción, duración,
  fecha y firmantes) mediante una acción del operador".
- **S2. Encabezado** (PT-A1): se conserva "Certificado de asistencia".
- **S3. Firmantes** (PT-A2): carga en producción por paso manual con SQL
  documentado; el esquema va en migración.
- **S4. Diseño**: PT-D1 a PT-D13 del plan.
- **S5. Contenido de la plantilla (PT-02, dominio).** Puerto
  `CertificateTemplateSources.find(eventCode)` devuelve
  `CertificateTemplateSource | null`: `eventCode`, `titleLine1`, `titleLine2`,
  `description`, `durationText`, `dateText` (todos `string | null`) y `signers`
  (lista ordenada de `{ name, role, signaturePath }`). El dominio
  (`domain/certificateTemplate.ts`, puro) lo convierte en
  `CertificateTemplateContent` recortando espacios: `titleLine1` obligatorio (1
  a 40 caracteres), `titleLine2` opcional (null o 1 a 40), `description`
  obligatoria (1 a 220), `durationText` (1 a 20) y `dateText` (1 a 40)
  obligatorios, 1 o 2 firmantes con `name` y `role` de 1 a 60 y `signaturePath`
  con la forma `firmas/<archivo>.png` (archivo `[A-Za-z0-9_-]+`). Si algo falla
  lanza `DomainError("TEMPLATE_CONTENT_INCOMPLETE")` con `fields`: los nombres
  de todos los campos inválidos, en este orden y escritos así: `title_line_1`,
  `title_line_2`, `description`, `duration`, `date`, `signers`,
  `signers[N].name`, `signers[N].role`, `signers[N].signature_path` (N desde 1).
  La respuesta HTTP de ese error es 422 con `{ error, fields }`.
- **S6. Caso de uso `generateCertificateTemplate` (PT-02).** Entrada
  `{ eventCode, mode: "preview" }` o
  `{ eventCode, mode: "publish", approvalPhrase, replace }`. Pasos: fuente
  inexistente → `EVENT_NOT_FOUND`; parseo de S5; lee cada firma con
  `FileReader.read(signaturePath)`;
  `CertificateTemplateBuilder.build({
  content, signatures })` (firmas en el
  orden de `content.signers`); consulta
  `FileReader.exists(certificateTemplatePath(eventCode))` y
  `Certificates.countIssued(eventCode)`.
  - `preview`: estampa con el `CertificateRenderer` existente el nombre
    `Nombre Apellido de Ejemplo`, el código `MUESTRA` y la URL de validación de
    ese código; devuelve
    `{ kind: "preview", pdf, templateExists,
    issuedCertificates, approvalPhrase }`.
    No escribe nada.
  - `publish`: la frase exacta es `PUBLICAR PLANTILLA <eventCode>`; si no
    coincide → `APPROVAL_REQUIRED` (403), sin construir ni escribir nada (la
    frase se valida antes que cualquier lectura). La existencia de la plantilla
    y el 409 se comprueban antes de leer firmas y construir (L4). Si la
    plantilla existe y `replace` no es `true` → `TEMPLATE_ALREADY_EXISTS` (409).
    Si no, sube la plantilla (sin estampar) a
    `certificateTemplatePath(eventCode)` con `application/pdf` y devuelve
    `{ kind: "published", templateExists,
    replaced, issuedCertificates }`.
  - Un fallo del constructor, de la lectura de firmas o de la subida se propaga
    como `TEMPLATE_GENERATION_FAILED` (502) con la etapa en `fields` (L5), salvo
    los `DomainError` del constructor (S9), que se propagan tal cual.
- **S7. Puertos tocados (PT-02).** `FileReader.exists(path): Promise<boolean>`
  (Nextcloud: `PROPFIND` con `Depth: 0`; 404 → `false`; 207 válido y no
  colección → `true`; otro estado →
  `FileStorageUnavailableError("read",
  status)`; reutiliza la validación de
  `propfind`). `FileStorage.uploadIfAbsent?` crea sin sobrescribir (`false` =
  existe); Nextcloud usa `If-None-Match: *` (412 = conflicto); si falta la
  capacidad, el caso de uso falla cerrado.
  `Certificates.countIssued(
  eventCode)`: filas del evento con estado
  `uploaded`, `emailed` o `external` (Supabase: `count: "exact", head: true`).
- **S8. Grupo `operator` (PT-02).** `operator/index.ts` exporta
  `createHandler(dependencies)` con la ruta
  `POST
  /operator/certificate-templates` (y `/functions/v1/operator/...`).
  Cuerpo JSON acotado con `readBoundedBody`: `event_code` (texto no vacío),
  `mode` (`"preview"` por defecto o `"publish"`), `approval_phrase` (texto,
  obligatorio en `publish`), `replace` (booleano opcional); cualquier otra forma
  → `INVALID_INPUT` (400). Antes de todo, la cabecera `x-eccia-operator-secret`
  se compara en tiempo constante con `OPERATOR_SECRET`: se generaliza la guarda
  de `http/webhook.ts` a una función de cabecera secreta que `withWebhookAuth`
  reutiliza (mismo comportamiento: 503 sin secreto configurado, 401 sin cabecera
  o distinta). `preview` responde 200 `application/pdf` con las cabeceras
  `x-template-exists`, `x-issued-certificates` y `x-approval-phrase`; `publish`
  responde 200 JSON
  `{ status: "published", event_code, replaced,
  issued_certificates }`. 404
  sin ruta, 405 con `allow: POST` en otros métodos. Sin cabeceras CORS (solo
  operador). Registra solo `status` y `method` con `x-request-id`, como
  `certificates`. El bloque `import.meta.main` se completa en PT-04, cuando
  existe el adaptador PDF.
- **S9. Errores nuevos.** `TEMPLATE_CONTENT_INCOMPLETE` 422, `APPROVAL_REQUIRED`
  403, `TEMPLATE_ALREADY_EXISTS` 409, `TEMPLATE_GENERATION_FAILED` 502; y para
  PT-04 `TEMPLATE_TEXT_OVERFLOW` 422 y `TEMPLATE_IMAGE_TOO_LARGE` 422, ambos con
  `fields`.
- **S10. Configuración.** `parseOperatorConfig` / `loadOperatorConfig` en
  `config.ts`: `supabaseUrl`, `supabaseServiceRoleKey` (ambas rutas de la clave
  secreta), `publicSiteUrl`, `storage` (Nextcloud) y `operatorSecret`
  (`OPERATOR_SECRET`, obligatorio). Ningún otro grupo gana secretos nuevos.
- **S11. Firmantes en la base (PT-03).** Migración nueva (forward-only, sin
  aplicar en remoto) que crea `public.eccia_firmantes` (`id uuid` clave con
  `gen_random_uuid()`, `nombre text`, `cargo text`, `firma_ruta text`,
  `creado_en timestamptz default now()`; todos `not null`; `check` de 1 a 60
  caracteres sin espacios en los extremos para nombre y cargo,
  `firma_ruta ~
  '^firmas/[A-Za-z0-9_-]+\.png$'`, `unique (firma_ruta)`) y
  `public.eccia_evento_firmantes` (`masterclass_codigo text` FK a
  `eccia_eventos` con `on delete cascade`, `firmante_id uuid` FK a
  `eccia_firmantes` con `on delete restrict`,
  `orden smallint check (orden in
  (1, 2))`; clave primaria
  `(masterclass_codigo, orden)`; `unique
  (masterclass_codigo, firmante_id)`).
  RLS activo en ambas, sin políticas y con `revoke all` a `anon` y
  `authenticated`: solo el rol de servicio las lee. Sin datos de producción en
  la migración (S3). `database.types.ts` regenerado desde el stack local.
  Adaptador `adapters/supabase/
  certificateTemplateSources.ts` que implementa
  `CertificateTemplateSources` con una sola consulta (fila del evento con
  `event_title_linea_1`, `event_title_linea_2`, `descripcion`, `duracion`,
  `fecha_texto` y sus firmantes por `orden`); evento inexistente → `null`; error
  de la consulta → `Error` sin datos. Suite de contrato del puerto que corre
  contra memoria y contra el stack local (evento sin firmantes, con uno, con dos
  en orden, evento inexistente), más la prueba de privilegios públicos que fija
  que `anon` y `authenticated` no leen ni escriben las tablas nuevas.

- **S12. Corrección de concurrencia (revisión nativa).** Hallazgo confirmado:
  "Publishing with replace=false does not protect against concurrent
  replacement." Autorización: "Corregir preservando la rama original
  (recomendado)". Creación atómica sin sobrescribir, conflicto
  `TEMPLATE_ALREADY_EXISTS` y prueba de dos publicaciones intercaladas. Único
  hallazgo `R3-publish-no-clobber-race`, revisión `review-2c8f3dc53fc3682a`;
  plan aceptado: máximo 200 líneas diff.

## Tasks

| ID    | Specs   | Ruta                            | Estado | Evidencia                                   |
| ----- | ------- | ------------------------------- | ------ | ------------------------------------------- |
| T1    | S12     | delegada (contexto)             | hecho  | 1d25966; revisión aprobada                  |
| PT-01 | S1      | inline                          | hecho  | plan, "Resultado de PT-01"                  |
| PT-02 | S4-S10  | delegada (respaldo de contexto) | hecho  | ver L4                                      |
| PT-03 | S3, S11 | delegada (respaldo de contexto) | hecho  | ver L6                                      |
| PT-04 | S2, S4  | delegada (respaldo de contexto) | hecho  | 9bf7b3e, 1c01d37; L12-L14                   |
| PT-05 | S3, S4  | delegada (respaldo de contexto) | hecho  | c04e03e; 438 pruebas; revisión aprobada L17 |

## Log

- L20 (2026-12-06): continuación de publicación en
  `fix/certificate-template-no-clobber`, sin modificar la rama original
  `docs/certificate-templates-plan` ni forzar el remoto. Corrección 1d25966: 199
  líneas diff, revisión review-2c8f3dc53fc3682a aprobada y acusada.
  Reaplicaciones: ad11273 → bc68d71; 0dfc160 → 2872d62; 9bf7b3e → 40c77d7;
  1c01d37 → 5e42415; c04e03e → 3e07d2a. Checks del padre: 427 tras corregir, 428
  tras PT-03 y 440 pruebas/126 pasos tras integrar runtime; todos salida 0. PDF:
  6 pruebas; configuración de despliegue: 4 pruebas, ambas salida 0. Revisiones
  aprobadas y acusadas: PT-03 review-8fb33937585c5fbc; runtime
  review-58698f7e3db65bb4; configuración review-8c7f7ee58eb87ac7. Resto:
  evaluación nativa sin revisión debida. Avisos no bloqueantes quedan como
  trabajo separado; ninguno autoriza reabrir los candidatos aprobados. Remoto
  `origin/docs/certificate-templates-plan` avanzado hasta 3e07d2a; este cierre
  documental se publica a continuación. Sin despliegue, SQL remoto ni cambios de
  producción. El riesgo concurrente aceptado en L5 queda sustituido por la
  creación atómica de L19.

- L19 (T1/S12, antes S11): RED: 2 éxitos vs. 1 esperado; GREEN app 14/14,
  adapter 23/23; writer y padre: check 427/427 (126 pasos). Commit 1d25966,
  revisión review-2c8f3dc53fc3682a aprobada y acusada. Verificación
  independiente estática favorable; ejecución no disponible: preparador no
  admite worktree. Upload normal vs. 802b9c7: igual, salida 0.
- L18 (2026-12-06, usuario): "ok, entonces haz la revisión y luego pasa al
  push". Luego autorizó "Corregir preservando la rama original (recomendado)" y
  confirmó "ya te dije que si". T1 (PC-01) / S12 / delegada por contexto / hecho
  / 1d25966. Rama original intacta; corrección en
  `fix/certificate-template-no-clobber`.

- L17 (2026-12-06): PT-05 hecho en `c04e03e` (234 líneas diff), aislado de
  PT-04. Check completo del writer y del padre: 438 pruebas/126 pasos, salida 0;
  verificador independiente y recheck del único defecto del runbook aprobados
  (L16). Revisión nativa solo del rango
  1c01d375f9691fa122564c2ad420d6860c0e60c2..c04e03e: `review-b4aaabfd85f13662`,
  consentimiento explícito del usuario, lentes risk, readability y reliability;
  aprobada y acusada, autoridad consumida. Preparación: primer intento rechazó
  ref abreviada sin mutación; corregida a SHA completa. Luego
  managed_assets_outdated resuelto por continuación sync --agent pi ofrecida por
  el proveedor (job-5 salida 0), sin cambiar el repo. No hallazgos devueltos por
  el coordinador. Cierre local FN-04-04 completo. Pendiente operativo, fuera de
  esta entrega: publicar logo antes de arrancar operador, configurar secretos,
  aplicar migración/cargar firmantes, imágenes privadas, despliegue y preview
  real para probar recursos Edge; fallback 546 local sigue planificado, no
  implementado. No push, deploy, SQL remoto ni cambios al Brand Kit realizados.
  Este documento cierra en commit separado solo de evidencia, sin cambiar el
  candidato nativo aprobado.

- L16 (2026-12-06, usuario): "si" a continuación solo formato, un ciclo. Writer
  `mxc3e4xh-7-pl8r`: formato corregido, check salida 0 (438 pruebas, 126 pasos),
  diff check 0. Padre job-4 repite check/diff con salida 0. Verificador
  `mxc3h2fa-8-m6ly`: 4 arquitectura pasan y 6 de 7 controles adicionales pasan;
  detectó curl sin fallo HTTP en preview. Corrección única del padre:
  `--fail-with-body` y diagnóstico seguro, salida no cero implica detenerse/no
  aprobar PDF/eliminar descarga fallida. Recheck acotado `mxc3pw3q-9-9mpz`: 1
  prueba estructural pasa, bloqueo liberado. No se ejecutó HTTP remoto ni SQL.
  Límite de entrega PT-05: configuración y runbooks en commit separado de PT-04;
  revisión nativa solo de este rango (item 5).

- L15 (2026-12-06): PT-05 writer `mxc300ak-6-atpl` terminó parcial:
  configuración operator, workflow, ratchet y runbooks/planes implementados. RED
  focalizado salida 1 (3 pasan/1 falla), GREEN salida 0 (4 pasan).
  `git diff --check` salida 0. `deno task check` falla formato: primer intento 5
  archivos, segundo 4 (`README.md`, `EMAIL_OPERATIONS.md`, `PLAN-FUNNEL.md`,
  `PLAN-PLANTILLAS-CERTIFICADO.md`); lint/typecheck/suite no llegaron a
  ejecutarse. Agotados dos ciclos del worker; no hijos activos. Se pide
  continuación acotada solo de formato en esos cuatro paths, mismo rol writer,
  máximo un ciclo, `deno task check` y `git diff --check`, luego verificación
  independiente de configuración de entrega (item 5). No desplegar ni aplicar
  migraciones.

- L14 (2026-12-06): segundo límite PT-04: `1c01d37` contiene únicamente
  integración runtime, secreto y guarda WebDAV con sus pruebas (249 líneas
  diff). ASSESS 9bf7b3e..1c01d37: native medium, reviewDue false (under_budget);
  escalado item 2 exige verificador ya satisfecho por la revisión independiente
  y el probe real del padre. No se inició revisión nativa al no estar debida.
  PT-04 hecho; PT-05 comienza delegado por respaldo de contexto. Mantener
  separado su commit de configuración/operación; nada de despliegue remoto.

- L13 (2026-12-06): límite de entrega PT-04: `9bf7b3e` contiene únicamente
  builder, geometría y pruebas/asset asociados (597 líneas; unidad cohesionada
  algo mayor que 400). ASSESS del rango 0dfc160..9bf7b3e: medium, reviewDue
  false. La integración runtime/secretos/guarda WebDAV va en un segundo commit
  de riesgo independiente; no se revisa ni entrega el acumulado de la rama F4.

- L12 (2026-12-06, usuario): "si" al probe corregido. `job-3` salida 0, 0.32s:
  preload temporal fija solo hostname 127.0.0.1 y port 0, conservando el
  entrypoint real y su handler. Sin `OPERATOR_SECRET`: HTTP 503 exacto
  `{"error":"SERVICE_UNAVAILABLE"}`, x-request-id presente, sin CORS, sin
  parsear el cuerpo JSON inválido. Proceso cerrado y preload eliminado. La
  prueba dinámica S8 pendiente queda satisfecha; se normaliza PT-04 para
  commits/revisión de riesgo antes de continuar PT-05.

- L11 (2026-12-06, usuario): "si" al nuevo probe local del padre, puerto
  efímero, límite 60s y limpieza. `job-2` salida 1 a los 56s. El proceso Deno
  falló con `NotCapable: Requires net access to "0.0.0.0:8000"` porque el
  `Deno.serve` explícito usa su dirección predeterminada, no la de los flags
  `deno serve --host 127.0.0.1 --port 56474`. El arnés esperó readiness hasta
  55s pese a ese error (bug del probe), cerró el hijo y no envió petición HTTP.
  Fallo de preparación del probe, no evidencia de un defecto de la aplicación.
  No se amplió permiso de red ni se reintentó. S8 dinámico aún no probado.
  Próxima decisión propuesta: autorizar un probe corregido que limite de forma
  explícita Deno.serve a loopback/puerto efímero mediante preload de prueba, sin
  modificar fuentes de producto, límite 60s y cierre garantizado.

- L10 (2026-12-06): continuación autorizada ejecutada. Writer `mxc1ft08-4-r3j2`
  corrigió geometría, reserva vertical, lectura segura de firmas y arranque sin
  secreto. 54 pruebas focalizadas pasan; suite completa repetida por el padre
  (`job-1`): salida 0, 438 pruebas y 126 pasos. Fuentes reales Space
  Grotesk/Inter: PDF estampado de 363288 bytes y cinco comprobaciones de acentos
  con pdftotext pasan. Diferencial contra 0dfc160: solo cambia la lectura de
  firmas solicitada, resto preservado. Lock limpio. Re-verificador
  `mxc230qb-5-iiwu` libera tres bloqueos y confirma config/handler 503 sin
  encontrar nuevos defectos; falta prueba dinámica de arranque. El probe de
  proceso del writer agotó timeout 30s: fallo, no repetido ni migrado a
  background. S8 sigue sin prueba completa. Se pide autorización específica para
  un nuevo probe local finito, ejecutado por el padre con puerto efímero, límite
  60s y limpieza del proceso, sin cambios de fuente. Sin commits, despliegue ni
  datos de producción; PT-05 pendiente.

- L9 (2026-12-06, usuario): "si" a la continuación acotada descrita en L8: padre
  retira solo el drift de `deno.lock`, worker corrige los cuatro bloqueos con
  máximo dos ciclos de corrección y luego pruebas y verificación independiente,
  incluyendo fuentes reales. Sin hijos activos al autorizar. Limpieza
  completada: JSON previo comparado con HEAD, solo se habían agregado Sharp y
  sus dependencias; `git diff --exit-code -- deno.lock` salida 0.

- L8 (2026-12-06): PT-04 parcial, sin commit. Writer `mxc0j70z-2-fqsj` terminó:
  RED por módulo ausente; 21 pruebas focalizadas y `deno task check` 431 pasan,
  tras correcciones de fixtures, formato y lint. Verificación independiente
  `mxc11t0b-3-57nc`: FAIL S4/S8, PASS S2/S9. Bloqueos: una línea de título deja
  el nombre debajo del subrayado; descripción válida puede superponerse a las
  firmas; el adaptador WebDAV rechaza rutas `firmas/<archivo>.png`; falta de
  secreto impide iniciar el runtime en vez de responder 503. Fuentes reales y
  límite de CPU Edge no probados. El writer agregó involuntariamente Sharp al
  lock (189 inserciones/1 eliminación), fuera de superficies permitidas: no se
  entregará esa dependencia. Sin hijos activos. Se pide continuación humana
  acotada: padre elimina solo el drift probado de `deno.lock`; writer corrige
  esos cuatro hallazgos, máximo dos ciclos; luego suite y verificación
  independiente. Sin despliegue ni cambios de producción.

- L7 (2026-12-06, usuario): "esta es la ruta de littus brand kit
  \"C:\Users\bryan\dev\littus-brand-kit\""; variable `LITTUS_BRAND_KIT`
  persistida a nivel usuario y verificada. El kit declara `logo-light.png`, pero
  `brands/eccia/assets/` solo contiene `.gitkeep`. El usuario responde "si" a
  "¿Autorizás que, para estos certificados, use el logo existente del proyecto,
  genere una copia al tamaño de impresión y conserve la tipografía del plan
  aprobado como excepción a la marca?". PT-04 retoma por writer: disparador de
  respaldo de contexto emitido por el runtime. No modificar el Brand Kit ni
  producción. PT-05 sigue a PT-04.

- L1 (2026-12-05, usuario): "si" a "¿Querés que arranque con el plan de
  FN-04-04, la generación de plantillas desde los datos del evento?".
- L2 (2026-12-05, usuario): "si" a "¿Aprobás el plan con esas dos
  recomendaciones para que lo commitee y arranque con PT-01?".
- L3 (2026-12-05): PT-01. Límite oficial 2 s de CPU y 256 MB. Constructor
  retirado: 2422 a 3172 ms con el logo publicado (2918 × 1460 px); 1579 a 1765
  ms con imágenes a 300 ppp del tamaño impreso. Estampado por reclamo: 1000 a
  1400 ms con cualquier plantilla. Sigue la salida 1 con PT-D12 (límite de
  dimensiones de imagen) y PT-D13 (logo del tamaño de impresión desde el Brand
  Kit). Siguiente: PT-02.
- L4 (2026-12-05): PT-02 implementado por un writer delegado. RED observado por
  archivo de prueba (módulos ausentes); `deno task check` 425 pruebas en verde,
  `deno task test:db` 24 en verde (incluye `countIssued` en memoria y Supabase);
  el padre repitió `deno task check` (salida 0) y revisó la guarda generalizada.
  Desvíos aceptados: el 409 se comprueba antes de construir; la guarda de
  secreto corre antes del enrutamiento (401/503 también en rutas desconocidas);
  `operator` queda en `NOT_DEPLOYED` de `deploy_workflow_test.ts` hasta PT-05.
- L5 (2026-12-05): `802b9c7` evaluado `high` (guarda de secreto compartida con
  los webhooks): revisión nativa concedida por el usuario, aprobada y acusada
  (`review-bbc4738de1216b6a`). Avisos atendidos: `sources.find` y `countIssued`
  ya no escapan como 500; todo fallo de dependencia es
  `TEMPLATE_GENERATION_FAILED` (502) con `fields` = la etapa (`event`,
  `existing_template`, `issued_certificates`, `signatures`, `build`, `preview`,
  `upload`), sin la causa. RED observado (un `Error` plano escapaba de
  `sources.find`); `deno task check` 426 en verde. Riesgo aceptado: dos
  publicaciones simultáneas sin `replace` pueden pisarse (comprobar y luego
  subir); solo lo alcanza quien tiene el secreto del operador.
- L6 (2026-12-05): PT-03 implementado por un writer delegado. Migración
  `20261205120000_add_certificate_signers.sql` aplicada solo al stack local;
  `database.types.ts` regenerado (solo las dos tablas nuevas); adaptador
  Supabase de `CertificateTemplateSources` con una consulta embebida; suites de
  contrato (memoria y local), de invariantes del esquema y de privilegios
  públicos. RED observado (módulo y tablas ausentes). `deno task check` 426,
  `deno task test:db` 27 (repetido por el padre), `check_migrations.py` 31
  migraciones válidas.
