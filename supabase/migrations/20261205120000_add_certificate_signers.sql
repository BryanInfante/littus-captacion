-- Signers printed on a certificate template. A signer is reusable across
-- events; the link table fixes who signs each event and in which position
-- (1 = left, 2 = right). Production rows are loaded by a documented manual
-- step, never by a migration.
create table public.eccia_firmantes (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  cargo text not null,
  firma_ruta text not null,
  creado_en timestamptz not null default now(),
  constraint eccia_firmantes_nombre_check check (
    nombre = btrim(nombre) and char_length(nombre) between 1 and 60
  ),
  constraint eccia_firmantes_cargo_check check (
    cargo = btrim(cargo) and char_length(cargo) between 1 and 60
  ),
  constraint eccia_firmantes_firma_ruta_check check (
    firma_ruta ~ '^firmas/[A-Za-z0-9_-]+\.png$'
  ),
  constraint eccia_firmantes_firma_ruta_key unique (firma_ruta)
);

create table public.eccia_evento_firmantes (
  masterclass_codigo text not null
    references public.eccia_eventos (masterclass_codigo) on delete cascade,
  firmante_id uuid not null
    references public.eccia_firmantes (id) on delete restrict,
  orden smallint not null,
  constraint eccia_evento_firmantes_pkey primary key (masterclass_codigo, orden),
  constraint eccia_evento_firmantes_orden_check check (orden in (1, 2)),
  constraint eccia_evento_firmantes_firmante_key
    unique (masterclass_codigo, firmante_id)
);

-- Only the service role reads these tables: no policies, no public grants.
alter table public.eccia_firmantes enable row level security;
alter table public.eccia_evento_firmantes enable row level security;

revoke all on table public.eccia_firmantes from public, anon, authenticated;
revoke all on table public.eccia_evento_firmantes
  from public, anon, authenticated;
