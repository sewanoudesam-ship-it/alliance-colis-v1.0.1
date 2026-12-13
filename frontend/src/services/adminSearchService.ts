import { supabase } from "../lib/supabase";

export type AdminSearchKind = "user" | "order" | "delivery" | "shop" | "product" | "digital_product" | "payment" | "wallet" | "incident" | "kyc";

export type AdminSearchResult = {
  kind: AdminSearchKind;
  label: string;
  identifier: string;
  status: string | null;
  secondary: string | null;
  tab: string;
  orderId?: string;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_PER_KIND = 5;

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function shortId(value: unknown) {
  const id = text(value);
  return id ? id.slice(0, 8).toUpperCase() : "—";
}

function add(results: AdminSearchResult[], row: Record<string, unknown>, kind: AdminSearchKind, label: string, status: unknown, secondary: unknown, tab: string, orderId?: unknown) {
  const id = text(row.id);
  if (!id) return;
  results.push({ kind, label, identifier: shortId(id), status: text(status), secondary: text(secondary), tab, orderId: text(orderId) ?? undefined });
}

export async function searchAdminResources(rawQuery: string): Promise<AdminSearchResult[]> {
  const query = rawQuery.trim();
  if (query.length < 2) return [];
  const referenceQuery = query.replace(/^#\s*/, "").toUpperCase();
  if (/^AC-[0-9A-F]{5}$/.test(referenceQuery)) {
    const { data, error } = await supabase.from("orders")
      .select("id,public_reference,status,total_amount,customer_phone")
      .eq("public_reference", referenceQuery)
      .limit(MAX_PER_KIND);
    if (error) throw new Error(error.message);
    return (data ?? []).flatMap((row) => {
      const orderId = text(row.id);
      if (!orderId) return [];
      return [{
        kind: "order" as const,
        label: `Commande #${text(row.public_reference) ?? referenceQuery}`,
        identifier: shortId(orderId),
        status: text(row.status),
        secondary: text(row.customer_phone) ?? (row.total_amount == null ? null : `${row.total_amount} FCFA`),
        tab: "orders",
        orderId,
      }];
    });
  }
  const isUuid = UUID_RE.test(query);
  const like = `%${query.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
  const results: AdminSearchResult[] = [];

  const tasks: Array<Promise<void>> = [
    (async () => {
      const request = isUuid
        ? supabase.from("profiles").select("id,full_name,email,phone,roles,is_active,verified").eq("id", query).limit(MAX_PER_KIND)
        : supabase.from("profiles").select("id,full_name,email,phone,roles,is_active,verified").or(`full_name.ilike.${like},email.ilike.${like},phone.ilike.${like}`).limit(MAX_PER_KIND);
      const { data } = await request;
      (data ?? []).forEach((row) => add(results, row as Record<string, unknown>, "user", String(row.full_name || "Utilisateur"), row.is_active ? "actif" : "désactivé", String(row.email || row.phone || ""), "users"));
    })(),
    (async () => {
      const request = isUuid
        ? supabase.from("orders").select("id,public_reference,status,total_amount,customer_phone,created_at").eq("id", query).limit(MAX_PER_KIND)
        : supabase.from("orders").select("id,public_reference,status,total_amount,customer_phone,created_at").or(`customer_phone.ilike.${like},delivery_address.ilike.${like}`).order("created_at", { ascending: false }).limit(MAX_PER_KIND);
      const { data } = await request;
      (data ?? []).forEach((row) => add(results, row as Record<string, unknown>, "order", `Commande #${text(row.public_reference) ?? shortId(row.id)}`, row.status, row.customer_phone || row.total_amount, "orders", row.id));
    })(),
    (async () => {
      const request = isUuid
        ? supabase.from("deliveries").select("id,status,delivery_mode,delivery_address,order_id").eq("id", query).limit(MAX_PER_KIND)
        : supabase.from("deliveries").select("id,status,delivery_mode,delivery_address,order_id").or(`delivery_address.ilike.${like},delivery_mode.ilike.${like}`).order("created_at", { ascending: false }).limit(MAX_PER_KIND);
      const { data } = await request;
      (data ?? []).forEach((row) => add(results, row as Record<string, unknown>, "delivery", `Livraison #${shortId(row.id)}`, row.status, row.delivery_address, "deliveries", row.order_id));
    })(),
    (async () => {
      const request = isUuid
        ? supabase.from("shops").select("id,name,status,phone,owner_id").eq("id", query).limit(MAX_PER_KIND)
        : supabase.from("shops").select("id,name,status,phone,owner_id").or(`name.ilike.${like},phone.ilike.${like},address.ilike.${like}`).order("created_at", { ascending: false }).limit(MAX_PER_KIND);
      const { data } = await request;
      (data ?? []).forEach((row) => add(results, row as Record<string, unknown>, "shop", String(row.name || `Boutique #${shortId(row.id)}`), row.status, row.phone || row.owner_id, "shops"));
    })(),
    (async () => {
      const request = isUuid
        ? supabase.from("products").select("id,name,status,price,shop_id").eq("id", query).limit(MAX_PER_KIND)
        : supabase.from("products").select("id,name,status,price,shop_id").or(`name.ilike.${like},category.ilike.${like}`).order("created_at", { ascending: false }).limit(MAX_PER_KIND);
      const { data } = await request;
      (data ?? []).forEach((row) => add(results, row as Record<string, unknown>, "product", String(row.name || `Produit #${shortId(row.id)}`), row.status, row.price, "products"));
    })(),
    (async () => {
      const request = isUuid
        ? supabase.from("digital_products").select("id,name,status,price,owner_id").eq("id", query).limit(MAX_PER_KIND)
        : supabase.from("digital_products").select("id,name,status,price,owner_id").ilike("name", like).order("created_at", { ascending: false }).limit(MAX_PER_KIND);
      const { data } = await request;
      (data ?? []).forEach((row) => add(results, row as Record<string, unknown>, "digital_product", String(row.name || `Produit digital #${shortId(row.id)}`), row.status, row.price, "digital_products"));
    })(),
    (async () => {
      const request = isUuid
        ? supabase.from("payments").select("id,status,amount,transaction_reference,order_id").eq("id", query).limit(MAX_PER_KIND)
        : supabase.from("payments").select("id,status,amount,transaction_reference,order_id").or(`transaction_reference.ilike.${like},provider.ilike.${like}`).order("created_at", { ascending: false }).limit(MAX_PER_KIND);
      const { data } = await request;
      (data ?? []).forEach((row) => add(results, row as Record<string, unknown>, "payment", `Paiement #${shortId(row.id)}`, row.status, row.transaction_reference || row.amount, "finance", row.order_id));
    })(),
    (async () => {
      if (!isUuid) return;
      const { data } = await supabase.from("wallets").select("id,wallet_type,balance,user_id").eq("id", query).limit(MAX_PER_KIND);
      (data ?? []).forEach((row) => add(results, row as Record<string, unknown>, "wallet", `Portefeuille #${shortId(row.id)}`, row.wallet_type, row.user_id, "finance"));
    })(),
    (async () => {
      const request = isUuid
        ? supabase.from("delivery_incidents").select("id,code,severity,status,delivery_id").eq("id", query).limit(MAX_PER_KIND)
        : supabase.from("delivery_incidents").select("id,code,severity,status,delivery_id").or(`code.ilike.${like},severity.ilike.${like},status.ilike.${like}`).order("created_at", { ascending: false }).limit(MAX_PER_KIND);
      const { data } = await request;
      (data ?? []).forEach((row) => add(results, row as Record<string, unknown>, "incident", `Incident ${String(row.code || `#${shortId(row.id)}`)}`, row.status, row.severity, "incidents"));
    })(),
    (async () => {
      const request = isUuid
        ? supabase.from("kyc_cases").select("id,status,requested_role,user_id,signup_phone").eq("id", query).limit(MAX_PER_KIND)
        : supabase.from("kyc_cases").select("id,status,requested_role,user_id,signup_phone").or(`signup_phone.ilike.${like},requested_role.ilike.${like}`).order("created_at", { ascending: false }).limit(MAX_PER_KIND);
      const { data } = await request;
      (data ?? []).forEach((row) => add(results, row as Record<string, unknown>, "kyc", `Dossier KYC #${shortId(row.id)}`, row.status, row.signup_phone || row.requested_role, "kyc"));
    })(),
  ];

  await Promise.all(tasks);
  return results.slice(0, 40);
}
