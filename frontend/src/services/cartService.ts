import { supabase } from "../lib/supabase";
import type { CartItem } from "../types";

const CART_SELECT = "*, products(*, shops(name))";

async function resolveAuthenticatedUser(expectedUserId: string): Promise<{ userId?: string; error?: string }> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    return { error: error?.message ?? "Votre session a expiré. Reconnectez-vous pour utiliser le panier." };
  }
  if (data.user.id !== expectedUserId) {
    return { error: "La session active ne correspond pas à ce compte. Rechargez la page puis réessayez." };
  }
  return { userId: data.user.id };
}

async function getOrCreateCart(userId: string): Promise<{ cartId?: string; error?: string }> {
  const session = await resolveAuthenticatedUser(userId);
  if (session.error || !session.userId) return { error: session.error };

  const { data: existing, error: readError } = await supabase
    .from("carts")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();

  if (readError) {
    console.error("getOrCreateCart:read:", readError.message);
    return { error: readError.message };
  }
  if (existing?.id) return { cartId: existing.id };

  const { data: created, error: createError } = await supabase
    .from("carts")
    .insert({ user_id: userId })
    .select("id")
    .single();

  if (createError) {
    // Une autre requête peut avoir créé le panier entre le SELECT et l’INSERT.
    // La contrainte unique carts.user_id protège alors contre le doublon.
    if (createError.code === "23505") {
      const { data: concurrent } = await supabase.from("carts").select("id").eq("user_id", userId).maybeSingle();
      if (concurrent?.id) return { cartId: concurrent.id };
    }
    console.error("getOrCreateCart:create:", createError.message);
    return { error: createError.message };
  }
  return created?.id ? { cartId: created.id } : { error: "Le panier n’a pas pu être créé." };
}

export async function getCart(userId: string): Promise<CartItem[]> {
  const session = await resolveAuthenticatedUser(userId);
  if (session.error || !session.userId) {
    console.error("getCart:session:", session.error);
    return [];
  }
  const { data: cart, error: cartError } = await supabase
    .from("carts")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();

  if (cartError) {
    console.error("getCart:cart:", cartError.message);
    return [];
  }
  if (!cart?.id) return [];

  const { data, error } = await supabase
    .from("cart_items")
    .select(CART_SELECT)
    .eq("cart_id", cart.id)
    .order("created_at", { ascending: true });

  if (error) {
    console.error("getCart:items:", error.message);
    return [];
  }
  return (data ?? []) as CartItem[];
}

/** Ajoute un produit au panier, ou incrémente la quantité s'il y est déjà. */
export async function addToCart(userId: string, productId: string): Promise<{ success: boolean; error?: string }> {
  const cart = await getOrCreateCart(userId);
  if (cart.error || !cart.cartId) return { success: false, error: cart.error ?? "Impossible de créer votre panier." };
  const cartId = cart.cartId;

  const { data: product, error: productError } = await supabase
    .from("products")
    .select("id, price, status, stock_quantity, reserved_quantity")
    .eq("id", productId)
    .eq("status", "approved")
    .maybeSingle();

  if (productError || !product) return { success: false, error: productError?.message ?? "Ce produit n’est plus disponible." };
  const availableStock = product.stock_quantity - product.reserved_quantity;
  if (availableStock <= 0) return { success: false, error: "Ce produit est temporairement en rupture de stock." };

  const { data: existing, error: existingError } = await supabase
    .from("cart_items")
    .select("id, quantity")
    .eq("cart_id", cartId)
    .eq("product_id", productId)
    .maybeSingle();

  if (existingError) return { success: false, error: existingError.message };

  if (existing) {
    if (existing.quantity >= availableStock) return { success: false, error: "La quantité maximale disponible est déjà dans votre panier." };
    const { error } = await supabase
      .from("cart_items")
      .update({ quantity: existing.quantity + 1, unit_price: product.price })
      .eq("id", existing.id);
    return error ? { success: false, error: error.message } : { success: true };
  }

  const { error } = await supabase
    .from("cart_items")
    .insert({ cart_id: cartId, product_id: productId, quantity: 1, unit_price: product.price });
  return error ? { success: false, error: error.message } : { success: true };
}

export async function updateCartQuantity(cartItemId: string, quantity: number): Promise<boolean> {
  if (quantity <= 0) return removeFromCart(cartItemId);
  const { error } = await supabase.from("cart_items").update({ quantity }).eq("id", cartItemId);
  return !error;
}

export async function removeFromCart(cartItemId: string): Promise<boolean> {
  const { error } = await supabase.from("cart_items").delete().eq("id", cartItemId);
  return !error;
}

export async function clearCart(userId: string): Promise<boolean> {
  const session = await resolveAuthenticatedUser(userId);
  if (session.error || !session.userId) {
    console.error("clearCart:session:", session.error);
    return false;
  }
  const { data: cart, error: cartError } = await supabase
    .from("carts")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  if (cartError || !cart?.id) return !cartError;

  const { error } = await supabase.from("cart_items").delete().eq("cart_id", cart.id);
  return !error;
}
