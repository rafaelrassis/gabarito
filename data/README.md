# data/

Geometrias oficiais. **Não versione shapefile grande aqui** — baixe no deploy ou
guarde em storage.

## ZMRC e mini anel viário (São Paulo)

Fonte: GeoSampa — camada "Restrição à circulação de veículos"
(subcamadas MIAN, ZMRC, ZMRF). Disponível desde março de 2018.

```bash
# 1. Baixe o shapefile no portal
#    https://geosampa.prefeitura.sp.gov.br
# 2. Reprojete de SIRGAS 2000 / UTM 23S para WGS84
ogr2ogr -f GeoJSON -t_srs EPSG:4326 data/zmrc.geojson ZMRC.shp
# 3. Anexe às restrições do seed
npm run db:geosampa -- data/zmrc.geojson ZMRC
```

A carga da camada ZMRC no GeoSampa é antiga (2018). Confira contra a página da
CET antes de subir a confiança acima de 60.
