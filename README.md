# WeatherFree

A free weather site for Canada, built only on open data with no API keys. It is a static site with plain HTML, CSS and JavaScript modules, and needs no build step.

## Run locally

ES modules don't load from `file://`, so serve the folder:

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

You can deploy it to any static host (GitHub Pages, Netlify, Apache, nginx and so on).

## Data sources

| Feature | Source |
| --- | --- |
| Current conditions, 7-day text forecast, 24 h hourly, sunrise/sunset, normals | Environment Canada city pages (`api.weather.gc.ca/collections/citypageweather-realtime`) |
| Weather alerts | Environment Canada (`weather-alerts`) |
| AQHI observations and forecast | Environment Canada (`aqhi-observations-realtime`, `aqhi-forecasts-realtime`) |
| Radar (rain/snow), GOES satellite, HRDPS temperature/precip, lightning, alert map | Environment Canada MSC GeoMet WMS (`geo.weather.gc.ca/geomet`) |
| Hours 25–48, 14-day trend, UV, cloud cover | Open-Meteo forecast API |
| Model comparison (GEM, ECMWF IFS, ECMWF AIFS, GFS, ICON) | Open-Meteo |
| Pollutants (PM2.5, PM10, O₃, NO₂, SO₂, US AQI) | Open-Meteo air quality (CAMS) |
| Place search | Open-Meteo geocoding |
| Basemap | OpenStreetMap |

Outside Canada, or more than 80 km from an Environment Canada forecast site, the site falls back to Open-Meteo for current conditions and the 7-day forecast.

## Files

- `index.html`: page layout
- `css/styles.css`: styles, including light and dark mode
- `js/api.js`: all API calls
- `js/app.js`: rendering, search, units, recent locations
- `js/map.js`: Leaflet map with animated GeoMet layers
- `js/icons.js`: SVG weather icons
- `data/ec-sites.json`: index of about 840 Environment Canada forecast sites (id, name, lat, lon), used to find the nearest one

To refresh the site index (sites change rarely):

```sh
curl -s "https://api.weather.gc.ca/collections/citypageweather-realtime/items?f=json&limit=1000" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); json.dump([[f['id'],f['properties']['name']['en'],round(f['geometry']['coordinates'][1],3),round(f['geometry']['coordinates'][0],3)] for f in d['features']], open('data/ec-sites.json','w'), separators=(',',':'), ensure_ascii=False)"
```

## Notes

- Open-Meteo is free for non-commercial use. Commercial use needs a paid plan.
- The OpenStreetMap tile servers are fine for light use. For real traffic, switch to a tile provider (MapTiler, Stadia and others have free tiers).
- Attribution to Environment and Climate Change Canada and Open-Meteo is required and is in the footer.
