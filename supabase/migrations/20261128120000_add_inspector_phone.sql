-- Inspector mobile phone, stored normalized as E.164 ("+" and 8 to 15 digits,
-- the first one 1-9). Nullable because profiles created before this migration
-- have none; the public API requires it for every new profile.
alter table public.eccia_fichas_inspector
  add column celular text;

alter table public.eccia_fichas_inspector
  add constraint eccia_fichas_inspector_celular_check check (
    celular is null or celular ~ '^\+[1-9][0-9]{7,14}$'
  );
