import { validateL3Origin } from "./deliveryRequestGuards.ts";

const approvedShop = {
  status: "approved",
  name: "Boutique Exemple",
  address: "Cocody, Abidjan",
  shop_lat: 5.35,
  shop_lng: -4.01,
};
const matchingRequest = {
  pickup_address: "Cocody, Abidjan",
  pickup_latitude: 5.35,
  pickup_longitude: -4.01,
};

Deno.test("L3 accepte une boutique approuvée et son origine canonique", () => {
  const result = validateL3Origin(approvedShop, matchingRequest);
  if (!result.ok) {
    throw new Error(`origine L3 valide refusée: ${result.reason}`);
  }
  if (result.pickupLatitude !== approvedShop.shop_lat) {
    throw new Error("la latitude doit venir de la fiche boutique");
  }
  if (result.pickupLongitude !== approvedShop.shop_lng) {
    throw new Error("la longitude doit venir de la fiche boutique");
  }
});

Deno.test("L3 refuse une boutique non approuvée", () => {
  const result = validateL3Origin(
    { ...approvedShop, status: "suspended" },
    matchingRequest,
  );
  if (result.ok || result.reason !== "l3_origin_shop_unavailable") {
    throw new Error("une boutique suspendue doit être refusée");
  }
});

Deno.test("L3 refuse une origine client différente de la boutique", () => {
  const result = validateL3Origin(approvedShop, {
    ...matchingRequest,
    pickup_latitude: 5.36,
  });
  if (result.ok || result.reason !== "l3_pickup_origin_mismatch") {
    throw new Error("une origine modifiée par le client doit être refusée");
  }
});

Deno.test("L3 refuse des coordonnées boutique absentes ou placeholders", () => {
  const missing = validateL3Origin(
    { ...approvedShop, shop_lat: null },
    matchingRequest,
  );
  if (missing.ok || missing.reason !== "l3_origin_shop_coordinates_invalid") {
    throw new Error("les coordonnées manquantes doivent être refusées");
  }
  const placeholder = validateL3Origin({
    ...approvedShop,
    shop_lat: 0,
    shop_lng: 0,
  }, {
    pickup_address: "Cocody, Abidjan",
    pickup_latitude: 0,
    pickup_longitude: 0,
  });
  if (
    placeholder.ok ||
    placeholder.reason !== "l3_origin_shop_coordinates_invalid"
  ) {
    throw new Error("les coordonnées 0,0 doivent être refusées");
  }
});
