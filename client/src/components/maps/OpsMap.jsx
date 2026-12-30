// Reusable operations map built on EasyFixMap (Leaflet + OSM / Sentinel-2 / Street View + clustering).
import EasyFixMap from "./EasyFixMap";
import { MARKER } from "./mapConfig";

export { MARKER };

export default function OpsMap({
  points = [],
  legend = [],
  height = 500,
  selectedId,
  onSelect,
  renderSelected,
  emptyText = "No locations to show for the current filters.",
  label = "Operations map",
  ...rest
}) {
  return (
    <EasyFixMap
      points={points}
      legend={legend}
      height={height}
      selectedId={selectedId}
      onSelect={onSelect}
      renderSelected={renderSelected}
      {...rest}
      emptyText={emptyText}
      label={label}
      cluster
      showSearch={false}
    />
  );
}
