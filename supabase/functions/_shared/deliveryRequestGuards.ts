export type L3OriginShop = {
  status?: unknown;
  name?: unknown;
  address?: unknown;
  shop_lat?: unknown;
  shop_lng?: unknown;
};

export type L3OriginRequest = {
  pickup_address?: unknown;
  pickup_latitude?: unknown;
  pickup_longitude?: unknown;
};

export type ValidatedL3Origin = {
  ok: true;
  pickupAddress: string;
  pickupLatitude: number;
  pickupLongitude: number;
};

export type InvalidL3Origin = {
  ok: false;
  reason:
    | "l3_origin_shop_unavailable"
    | "l3_origin_shop_coordinates_invalid"
    | "l3_pickup_origin_mismatch";
};

const COORDINATE_TOLERANCE_DEGREES = 0.00001;

function coordinate(
  value: unknown,
  minimum: number,
  maximum: number,
): number | null {
  if (
    value === null || value === undefined ||
    (typeof value === "string" && !value.trim())
  ) {
    return null;
  }
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= minimum && parsed <= maximum
    ? parsed
    : null;
}

export function validateL3Origin(
  shop: L3OriginShop | null | undefined,
  request: L3OriginRequest,
): ValidatedL3Origin | InvalidL3Origin {
  if (!shop || shop.status !== "approved") {
    return { ok: false, reason: "l3_origin_shop_unavailable" };
  }

  const pickupAddress = typeof shop.address === "string" && shop.address.trim()
    ? shop.address.trim()
    : typeof shop.name === "string"
    ? shop.name.trim()
    : "";
  const shopLatitude = coordinate(shop.shop_lat, -90, 90);
  const shopLongitude = coordinate(shop.shop_lng, -180, 180);
  if (
    !pickupAddress || shopLatitude === null || shopLongitude === null ||
    (shopLatitude === 0 && shopLongitude === 0)
  ) {
    return { ok: false, reason: "l3_origin_shop_coordinates_invalid" };
  }

  const requestAddress = typeof request.pickup_address === "string"
    ? request.pickup_address.trim()
    : "";
  const requestLatitude = coordinate(request.pickup_latitude, -90, 90);
  const requestLongitude = coordinate(request.pickup_longitude, -180, 180);
  if (
    requestAddress !== pickupAddress || requestLatitude === null ||
    requestLongitude === null ||
    Math.abs(requestLatitude - shopLatitude) > COORDINATE_TOLERANCE_DEGREES ||
    Math.abs(requestLongitude - shopLongitude) > COORDINATE_TOLERANCE_DEGREES
  ) {
    return { ok: false, reason: "l3_pickup_origin_mismatch" };
  }

  return {
    ok: true,
    pickupAddress,
    pickupLatitude: shopLatitude,
    pickupLongitude: shopLongitude,
  };
}
