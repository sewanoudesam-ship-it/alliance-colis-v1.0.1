import type { GeocodedAddress } from "../../services/orderService";

const GENERIC_FEATURE_TYPES = new Set([
  "district",
  "city",
  "county",
  "state",
  "country",
  "postalCode",
  "administrativeArea",
  "administrative_area",
]);

/** Low-confidence and explicitly generic places must never be accepted as an address. */
export function isSelectableAddress(result: Pick<GeocodedAddress, "match_confidence" | "feature_type" | "match_reason">): boolean {
  if (result.match_confidence === "low") return false;
  const featureType = result.feature_type?.trim();
  const reason = result.match_reason?.toLocaleLowerCase("fr-FR") ?? "";
  return !(
    (featureType !== undefined && GENERIC_FEATURE_TYPES.has(featureType))
    || reason.includes("trop général")
    || reason.includes("trop general")
    || reason.includes("generic")
  );
}
