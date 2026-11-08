import { ensurePaidDeliveryFulfillment } from "./paidDeliveryFulfillment.ts";

const deliveryId = "f3a76f8f-61c0-4ba2-9c65-1bc70f983c25";

Deno.test("la reprise renvoie l’ID de la delivery déjà créée ou créée atomiquement", async () => {
  let called = false;
  const result = await ensurePaidDeliveryFulfillment(() => {
    called = true;
    return Promise.resolve({ data: deliveryId, error: null });
  });
  if (!called || !result.ok || result.deliveryId !== deliveryId) {
    throw new Error("la reprise doit renvoyer l’ID validé par le RPC");
  }
});

Deno.test("la reprise échoue fermée si le RPC renvoie une erreur", async () => {
  const result = await ensurePaidDeliveryFulfillment(() =>
    Promise.resolve({
      data: null,
      error: new Error("rpc failed"),
    })
  );
  if (result.ok) throw new Error("une erreur RPC ne doit pas être masquée");
});

Deno.test("la reprise refuse une réponse sans UUID", async () => {
  const result = await ensurePaidDeliveryFulfillment(() =>
    Promise.resolve({
      data: "not-a-uuid",
      error: null,
    })
  );
  if (result.ok) throw new Error("une réponse non conforme doit être refusée");
});
