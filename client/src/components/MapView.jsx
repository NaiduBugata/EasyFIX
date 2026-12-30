// Unified interactive map component (Leaflet + OpenStreetMap + Nominatim + OSRM + MarkerCluster + Street View).
import EasyFixMap from "./maps/EasyFixMap";
import { validCoord } from "./maps/mapConfig";

export default function MapView(input) {
  const points = (input.points || []).filter((p) => validCoord(p.location));
  const hasCenter = validCoord(input.center);
  // Overview maps pass only points: centre on the first one and draw no "Service" pin.
  const center = !hasCenter && !input.pick && points.length ? points[0].location : input.center;
  const centerLabel = !hasCenter && !input.pick && points.length ? null : input.centerLabel;

  return (
    <EasyFixMap
      {...input}
      points={points}
      center={center}
      centerLabel={centerLabel}
      height={input.height || 300}
      cluster={input.cluster ?? points.length > 1}
    />
  );
}
