# Resolución de las imágenes de lista y cuadrícula — 2026-11-06

Ambas vistas usan la misma fuente de miniatura. Dimensiones reales del archivo descargado, en píxeles. Seis URLs por supermercado, tomadas de las posiciones 1, 10, 25, 50, 100 y 150 de una muestra inicial ordenada por precio. Las resoluciones pueden variar en otros productos.

| Supermercado | Resoluciones medidas | Muestras válidas |
|---|---|---:|
| Mercadona | 300 × 300 (6/6) | 6/6 |
| Lidl | 384 × 288 (6/6) | 6/6 |
| BonpreuEsclat | 300 × 300 (6/6) | 6/6 |
| Carrefour | Sin medición: HTTP 403 | 0/6 |
| bonÀrea | 1000 × 1000 (6/6) | 6/6 |
| Consum | 300 × 300 (4/6) | 4/6 |
| Dia | 392 × 392 (6/6) | 6/6 |
| Sorli | 300 × 300 (6/6) | 6/6 |
| Eroski | 650 × 650 (6/6) | 6/6 |
| Caprabo | 650 × 650 (6/6) | 6/6 |
| Condis | 570 × 600 (6/6) | 6/6 |
| Ametller Origen | 1200 × 1200 (5/6); 3727 × 3727 (1/6) | 6/6 |
| Aldi | 400 × 262 (1/6); 400 × 400 (1/6); 400 × 403 (1/6); 400 × 671 (1/6); 400 × 1426 (1/6); 400 × 1819 (1/6) | 6/6 |
| BM | 300 × 300 (6/6) | 6/6 |
| El Jamón | 535 × 535 (6/6) | 6/6 |
| HiperDino | 650 × 650 (1/6); 692 × 692 (5/6) | 6/6 |
| Alcampo | 300 × 300 (6/6) | 6/6 |
| Plusfresc | 400 × 400 (6/6) | 6/6 |
| Gadis | 200 × 200 (6/6) | 6/6 |
| Froiz | 200 × 250 (6/6) | 6/6 |
| Ahorramás | 98 × 260 (1/6); 159 × 260 (1/6); 260 × 186 (1/6); 260 × 260 (3/6) | 6/6 |

Carrefour: las seis URLs usan la variante `hd_350x_`, pero respondieron HTTP 403. No se presenta el nombre de la variante como una resolución verificada. Consum: dos URLs devolvieron HTTP 404; las cuatro restantes miden 300 × 300. El Jamón: la descarga se verificó con curl y la confianza TLS del sistema, sin desactivar certificados.

Dia ya incluye la corrección local: solicitud `imwidth=384`, respuesta real de 392 × 392; la ficha y el zoom conservan los originales. No se han cambiado datos ni URLs de catálogo en Supabase ni código durante esta auditoría.
