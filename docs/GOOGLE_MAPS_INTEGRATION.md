# Google Maps Integration

Maps are drawn with Leaflet 1.9.4 (client/src/components/GoogleMap.jsx, used through MapView.jsx) using Google's official Map Tiles API 2D roadmap tiles. The Maps JavaScript API is not used.

- client/.env or .env.local: `VITE_MAP_PROVIDER=google` and `VITE_GOOGLE_MAPS_API_KEY` (browser key: Map Tiles API only, restricted to the site's address). Tile sessions are created, reused and renewed automatically; the Google Maps logo and Google's viewport attribution are shown on every map.
- server/.env: `GOOGLE_MAPS_SERVER_API_KEY` (server key: Places API (New), Geocoding API, Routes API). It stays on the server and is used by /api/maps (address search, place details, reverse geocoding, road route), which needs sign-in and is rate limited.
- Without the browser key, or if Google rejects it, maps fall back to the coordinate grid (or `VITE_TILE_URL` / `VITE_TILE_ATTRIBUTION` for another authorised tile provider). Without the server key, address search and route are unavailable and addresses are entered manually.
- Workers without GPS can go online for locality-based dispatch; no position is stored or shown for them. Customers see the professional's position only while the professional is on their job with live GPS.

tests/test_maps.py simulates Google's responses. Live Google behaviour has not been verified because no keys were supplied.
