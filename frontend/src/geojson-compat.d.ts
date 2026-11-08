import type { Geometry as GeoJSONGeometry } from "geojson";

declare global {
  namespace GeoJSON {
    type Geometry = GeoJSONGeometry;
  }
}

export {};
