-- Ejecutar cada 15 minutos, desfasado respecto a los otros cron del proyecto.
select cron.schedule(
  'remove-lidl-without-plus',
  '7-59/15 * * * *',
  'select private.remove_lidl_without_plus()'
);
