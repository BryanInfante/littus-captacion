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
- **S4. Diseño**: PT-D1 a PT-D11 del plan.

## Tasks

| ID    | Specs  | Ruta   | Estado    | Evidencia                  |
| ----- | ------ | ------ | --------- | -------------------------- |
| PT-01 | S1     | inline | hecho     | plan, "Resultado de PT-01" |
| PT-02 | S1, S4 | inline | pendiente |                            |
| PT-03 | S3, S4 | inline | pendiente |                            |
| PT-04 | S2, S4 | inline | pendiente |                            |
| PT-05 | S3, S4 | inline | pendiente |                            |

## Log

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
