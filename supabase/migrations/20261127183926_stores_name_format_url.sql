-- Store directory: optional details for chains with several formats (Carrefour).
alter table public.stores
  add column name text,
  add column format text check (format ~ '^[a-z0-9_]+$'),
  add column address_extra text,
  add column hours_text jsonb,
  add column store_url text;

comment on column public.stores.format is 'Chain banner or format, e.g. hipermercado, market, express.';
comment on column public.stores.hours_text is 'Opening hours as published: {weekdays, holidays}.';
comment on column public.store_hours.closes is '24:00 means midnight; a value lower than opens means after midnight.';
