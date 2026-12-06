# Plan: generación de plantillas de certificado desde el evento (FN-04-04)

Estado: **implementado y verificado localmente (2026-12-06); despliegue
pendiente.** Rama base: la cadena F4 (#38 a #44), porque reutiliza
`adapters/pdf/layout.ts` y el grupo `certificates`.

Reemplaza las secciones "El bloqueo real" y "Orden sugerido" de
`PLAN-CERTIFICADOS-MULTICURSO.md`: los pasos 3 a 7 de ese documento ya los
cumplió F4 (emisión por evento, prefijo y carpeta desde la fila, búsqueda por
correo y evento).

## Decisión vigente

Decisión del usuario del 2026-12-04 (`PLAN-FUNNEL.md`, F4): la plantilla de cada
evento se genera desde los datos de su fila (título, descripción, duración,
fecha y firmantes) mediante una acción del operador (salida 1 del subplan).
Motivo: los cursos y webinars se repiten cada año y diseñar la plantilla a mano
en cada edición no escala.

## Situación actual

- La emisión lee `plantillas/<event_code>.pdf` desde `NEXTCLOUD_ROOT_DIR`
  (`domain/certificate.ts:120`) y estampa solo el nombre, el QR y el código
  (`adapters/pdf/certificateRenderer.ts`). Sin plantilla, la emisión falla con
  `CERTIFICATE_GENERATION_FAILED`.
- El constructor que dibujaba la plantilla (`buildCertificateTemplate`) se
  eliminó con `issue-certificate` en `d87cc7e`. Nunca tuvo llamador; la
  plantilla actual (`templates/certificate-base.pdf`, raíz antigua) se generó
  por un medio que no quedó en el repositorio. Su código se recupera de la
  historia (`git show d87cc7e^:supabase/functions/issue-certificate/index.ts`,
  líneas 269-425) como referencia geométrica, no como plantilla de copia.
- Texto fijo en el constructor antiguo y en `public/certificado.html`:
  "Certificado de asistencia", "otorgado a", "Duración", "Fecha", "Escanea para
  validar", "Validación del certificado".
- Datos que ya están en `eccia_eventos`: `event_title_linea_1`,
  `event_title_linea_2`, `descripcion`, `duracion`, `fecha_texto`.
- Datos que faltan: los firmantes (nombre, cargo e imagen de la firma). Hoy
  están fijos en el código retirado: "Ing. Edison Mena, Gerente Técnico Ecuador"
  e "Ing. Marco Aucancela, Gerente Regional", con imágenes en
  `firmas/firma_mena.png` y `firmas/firma_aucancela.png` de Nextcloud.
- El grupo `operator` no existe todavía. Esta acción es su primer llamador.

## Decisiones de diseño (propuestas)

| ID     | Decisión                                                                                                                                                                                                                                                                                                                                                                         | Motivo                                                                                                                                                                       |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PT-D1  | Los firmantes son una tabla propia `eccia_firmantes` (nombre, cargo, ruta de la imagen relativa a `NEXTCLOUD_ROOT_DIR`) y el evento los referencia con `eccia_evento_firmantes` (FK al evento y al firmante, `orden` 1 o 2, único por evento y orden).                                                                                                                           | Los mismos firmantes se repiten en cada edición; un cambio de cargo se corrige una vez. Siete columnas sueltas en el evento (propuesta del subplan) duplican datos por fila. |
| PT-D2  | Las imágenes de firma se leen solo por WebDAV autenticado (puerto `FileStorage`) desde `firmas/` bajo `NEXTCLOUD_ROOT_DIR`; nunca por URL pública.                                                                                                                                                                                                                               | Son firmas manuscritas reales.                                                                                                                                               |
| PT-D3  | El logo se lee de `PUBLIC_SITE_URL` (activo público de la marca), como el correo de entrega.                                                                                                                                                                                                                                                                                     | Una sola fuente por ajuste.                                                                                                                                                  |
| PT-D4  | El dominio arma un `CertificateTemplateContent` a partir de la fila y sus firmantes, y falla con un error tipado que nombra cada dato faltante o fuera de rango (`TEMPLATE_CONTENT_INCOMPLETE`).                                                                                                                                                                                 | Parse, don't validate: el adaptador PDF recibe datos ya válidos.                                                                                                             |
| PT-D5  | Puerto nuevo `CertificateTemplateBuilder` en `adapters/pdf/`, que comparte `layout.ts` con el estampador. Una prueba de ida y vuelta (construir y luego estampar) fija que ambos usan la misma geometría.                                                                                                                                                                        | Plantilla y estampado no pueden divergir.                                                                                                                                    |
| PT-D6  | El adaptador mide el ancho real de cada texto con la fuente incrustada y falla con `TEMPLATE_TEXT_OVERFLOW` si no cabe, en vez de recortar.                                                                                                                                                                                                                                      | Un certificado con el título cortado es peor que un error visible en la vista previa.                                                                                        |
| PT-D7  | Fuentes estáticas por peso en `fonts.gstatic.com`: Space Grotesk Bold (con subset) e Inter Regular y SemiBold (sin subset).                                                                                                                                                                                                                                                      | `@pdf-lib/fontkit` pierde glifos al hacer subset de Inter (ver `CLAUDE.md`, "Certificate gotchas").                                                                          |
| PT-D8  | Ruta `POST /operator/certificate-templates` en el grupo `operator`, con cabecera `x-eccia-operator-secret` (secreto nuevo `OPERATOR_SECRET`, solo en `config.ts`). `mode: "preview"` (por defecto) devuelve el PDF de muestra con un nombre de ejemplo estampado, sin escribir nada. `mode: "publish"` exige la frase de aprobación exacta y sube `plantillas/<event_code>.pdf`. | Mismo gate que `send-workshop-reminder` (vista previa por defecto, frase exacta para escribir), más un secreto: la frase no es secreta.                                      |
| PT-D9  | `publish` rechaza reemplazar una plantilla existente salvo con `replace: true`, y la respuesta informa cuántos certificados del evento ya se emitieron.                                                                                                                                                                                                                          | Los PDF ya emitidos no cambian, pero los siguientes sí: el operador debe decidirlo sabiendo el impacto.                                                                      |
| PT-D10 | La única escritura es la subida del archivo; no hay estado en la base, así que no hace falta máquina de estados ni compensación.                                                                                                                                                                                                                                                 | Un solo sistema escrito.                                                                                                                                                     |
| PT-D11 | El renderizador PDF se carga con `import()` dinámico dentro del grupo `operator`, igual que en `certificates`.                                                                                                                                                                                                                                                                   | El grupo arranca liviano.                                                                                                                                                    |

## Decisiones del usuario (2026-12-05)

Aprobadas con la respuesta "si" a la recomendación de cada una.

- **PT-A1.** El encabezado del certificado de participación se conserva:
  "Certificado de asistencia" (texto vigente, ya presente en los PDF emitidos).
  El encabezado del certificado de curso queda para FN-04-05.
- **PT-A2.** Los firmantes se cargan en producción como paso manual del operador
  con SQL documentado, igual que las filas de eventos en F2: son datos de
  producción, no esquema.

## Riesgo principal

El constructor antiguo incrustaba dos fuentes Inter completas, el logo y dos
firmas; por eso se sacó de la emisión (HTTP 546, `WORKER_RESOURCE_LIMIT`). Una
construcción única por evento debería entrar en el presupuesto, pero no está
medido. Mitigación: la primera tarea mide la construcción con
`supabase functions serve`, y si producción devuelve 546 el mismo caso de uso se
ejecuta desde un script local de Deno (salida 2) como otro adaptador de entrada,
sin duplicar lógica.

## Resultado de PT-01 (2026-12-05)

Límites de Supabase Edge Functions (documentación oficial,
`supabase.com/docs/guides/functions/limits`): 2 s de CPU por worker, sin contar
la E/S asíncrona, y 256 MB de memoria.

Medición con Deno local (Windows), el constructor retirado sin cambios y las
versiones fijadas en `deps.ts` (pdf-lib 1.17.1, fontkit 1.1.1). La CPU incluye
la carga de módulos. Script fuera del repositorio; tres corridas por caso:

| Caso                                                                                  | CPU (ms)    | Memoria (MB) | PDF    |
| ------------------------------------------------------------------------------------- | ----------- | ------------ | ------ |
| Logo de la marca actual (2918 × 1460 px, 1,2 MB) y firmas de prueba de 1250 × 1250 px | 2422 a 3172 | 153 a 176    | 3,3 MB |
| Logo a 708 × 354 px y firmas a 640 × 213 px (300 ppp sobre el tamaño impreso)         | 1579 a 1765 | 117 a 120    | 641 KB |

Desglose con el logo grande: carga de módulos unos 450 ms, fuentes unos 190 ms,
incrustar el logo de 340 a 380 ms y guardar de 860 a 1100 ms (la compresión de
los píxeles del logo). El estampado de un reclamo con el adaptador actual cuesta
de 1000 a 1400 ms con cualquiera de las dos plantillas: pdf-lib no recomprime
los flujos existentes. El tamaño de la plantilla solo cambia el tamaño del PDF
entregado (3,3 MB frente a 650 KB).

Conclusión: la salida 1 entra en el límite solo con imágenes del tamaño de
impresión, y con poco margen (unos 250 ms; la medición local tiene una variación
de unos 400 ms). Se sigue con la salida 1 con estas medidas:

- **PT-D12.** El constructor rechaza imágenes que superen las dimensiones del
  tamaño impreso a 300 ppp, con `TEMPLATE_IMAGE_TOO_LARGE` y el nombre de la
  imagen, leyendo el encabezado PNG antes de incrustarla. Límites en `layout.ts`
  junto a la geometría.
- **PT-D13.** El logo de la plantilla debe ser una variante del tamaño de
  impresión. El logo publicado (`03 logo_encabezado_derecha.png`) no cumple
  PT-D12; PT-04 resuelve su origen según `AGENTS.md` (Brand Kit), sin redibujar
  ni inventar recursos.
- La vista previa en producción es la prueba real: si responde 546, no se
  escribió nada y el mismo caso de uso pasa a ejecutarse desde un script local
  (salida 2), como otro adaptador de entrada.

## Tareas

Orden por dependencia. Cada unidad lleva sus pruebas (RED observado antes de
implementar) y su documentación.

| ID    | Tarea                                                                                                                                                                                                                                                                                                                                                                                                                      | Estado |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| PT-01 | Medir la construcción de una plantilla con pdf-lib y las fuentes de PT-D7 (tiempo y memoria) en el runtime local de Edge Functions. Registrar el resultado aquí; si no entra, pasar a salida 2 antes de seguir.                                                                                                                                                                                                            | hecho  |
| PT-02 | Dominio `CertificateTemplateContent` (PT-D4) con límites de longitud; caso de uso `generateCertificateTemplate` (vista previa y publicación, PT-D9); puerto `CertificateTemplateBuilder`; adaptadores en memoria; ruta del grupo `operator` con secreto y frase (PT-D8); `loadOperatorConfig`. Pruebas: dominio, caso de uso, ruta (sin secreto 401, frase incorrecta 403, vista previa `application/pdf` sin escrituras). | hecho  |
| PT-03 | Migración de `eccia_firmantes` y `eccia_evento_firmantes` (RLS activo, sin `grant` a roles públicos); `database.types.ts`; adaptador Supabase que arma el contenido del evento con sus firmantes; pruebas de contrato en memoria y en el stack local.                                                                                                                                                                      | hecho  |
| PT-04 | Adaptador `adapters/pdf/certificateTemplateBuilder.ts` (PT-D5 a PT-D7) sobre `layout.ts`; prueba de ida y vuelta con pdf-lib real; prueba de desborde de texto. Ratchet: la geometría de plantilla y estampado sale solo de `layout.ts`.                                                                                                                                                                                   | hecho  |
| PT-05 | Configuración de despliegue, ratchet, secretos y runbooks; actualizar estado en planes sin desplegar ni aplicar migraciones.                                                                                                                                                                                                                                                                                               | hecho  |

## Pasos del usuario (después del merge)

1. Crear el secreto `OPERATOR_SECRET` en las Edge Functions.
2. Subir las imágenes de firma a `<NEXTCLOUD_ROOT_DIR>/firmas/`.
3. Aplicar la migración de PT-03 y cargar firmantes y su relación con cada
   evento (según PT-A2).
4. Generar la vista previa de Scan A, revisarla y publicarla; repetir por
   evento. La plantilla antigua `templates/certificate-base.pdf` deja de usarse.

## Fuera de alcance

- Encabezado y emisión del certificado de curso (FN-04-05).
- Sacar `public/certificado.html` de `public/` (FN-04-06). Mientras siga ahí, la
  referencia geométrica de `layout.ts` no cambia.
- Acción "duplicar edición" (FN-07-02): copiará también los vínculos de
  firmantes; se diseña en su propio plan.

## Bitácora

- 2026-12-05: plan creado a pedido del usuario ("si", a la propuesta de arrancar
  con FN-04-04).
- 2026-12-05: el usuario aprueba el plan y las recomendaciones de PT-A1 y PT-A2
  ("si"). Se inicia PT-01.
- 2026-12-05: PT-01 medido (sección "Resultado de PT-01"); la salida 1 entra con
  imágenes del tamaño de impresión. Se agregan PT-D12 y PT-D13.
