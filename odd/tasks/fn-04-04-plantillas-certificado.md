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

| ID    | Specs   | Ruta                            | Estado    | Evidencia                  |
| ----- | ------- | ------------------------------- | --------- | -------------------------- |
| T1    | S12     | delegada (contexto)             | hecho     | 1d25966; revisión aprobada |
| PT-01 | S1      | inline                          | hecho     | plan, "Resultado de PT-01" |
| PT-02 | S4-S10  | delegada (respaldo de contexto) | hecho     | ver L4                     |
| PT-03 | S3, S11 | delegada (respaldo de contexto) | hecho     | ver L6                     |
| PT-04 | S2, S4  | inline                          | pendiente |                            |
| PT-05 | S3, S4  | inline                          | pendiente |                            |

## Log

- L6 (T1/S12, antes S11): RED: 2 éxitos vs. 1 esperado; GREEN app 14/14, adapter
  23/23; writer y padre: check 427/427 (126 pasos). Commit 1d25966, revisión
  review-2c8f3dc53fc3682a aprobada y acusada. Verificación independiente
  estática favorable; ejecución no disponible: preparador no admite worktree.
  Upload normal vs. 802b9c7: igual, salida 0.
- L5 (2026-12-06, usuario): "ok, entonces haz la revisión y luego pasa al push".
  Luego autorizó "Corregir preservando la rama original (recomendado)". T1
  (PC-01) / S11 / delegada por contexto / en curso / commit pendiente. Rama
  original intacta; corrección en `fix/certificate-template-no-clobber`.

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
