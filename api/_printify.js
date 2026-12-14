/*
==========================================
PLL PRINTIFY PRODUCTS (steps 1-3 after approval)
  create  - makes the real product in Printify: your print file on the chosen blank,
            print shop, color(s), sizes and price. Free (Printify charges only when an order comes in).
  status  - reads it back: mockups, enabled sizes, Shopify link once sent.
  publish - sends it to Shopify through Printify's own Shopify connection, then sets the
            Shopify product to DRAFT so customers cannot see it until Lonnie publishes it.
Nothing is ordered or charged here.
==========================================
*/

const API = "https://api.printify.com";

async function pf(path, token, method = "GET", payload) {
    const res = await fetch(API + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "User-Agent": "PLL-Merchandise-Director" },
        body: payload ? JSON.stringify(payload) : undefined
    });
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch (e) { /* */ }
    if (!res.ok) {
        // Show Printify's own reason (it often says only "Validation failed." in message, with the detail in errors).
        const detail = data && data.errors ? " " + JSON.stringify(data.errors).slice(0, 400) : "";
        throw new Error(`Printify ${res.status}: ${(data && data.message) || text.slice(0, 200)}${detail}`);
    }
    return data;
}

let shopCache = null;
async function shop(token) {
    if (shopCache) return shopCache;
    const shops = await pf("/v1/shops.json", token);
    const list = Array.isArray(shops) ? shops : (shops.data || []);
    if (!list.length) throw new Error("No Printify store found on this account.");
    shopCache = list.find(s => /shopify/i.test(s.sales_channel || "")) || list[0];
    return shopCache;
}

const SIZE_ORDER = ["XXS", "XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL"];
const sizeRank = s => { const i = SIZE_ORDER.indexOf(String(s).toUpperCase()); return i < 0 ? 99 : i; };

function summary(p, s) {
    const enabled = (p.variants || []).filter(v => v.is_enabled);
    const mockups = (p.images || []).map(i => ({ src: i.src, position: i.position, isDefault: !!i.is_default }));
    return {
        productId: p.id,
        shopId: s.id,
        shopName: s.title,
        title: p.title,
        printShopId: p.print_provider_id,
        blueprintId: p.blueprint_id,
        enabledVariants: enabled.length,
        sizes: [...new Set(enabled.map(v => String(v.title || "").split(" / ").pop()))],
        price: enabled.length ? Math.min(...enabled.map(v => v.price)) / 100 : null,
        cost: enabled.length ? Math.max(...enabled.map(v => v.cost || 0)) / 100 : null,
        mockups: mockups.sort((a, b) => (b.isDefault - a.isDefault)).slice(0, 8),
        visible: p.visible,
        locked: !!p.is_locked,
        external: p.external && p.external.id ? { id: String(p.external.id), handle: p.external.handle || null } : null,
        editUrl: `https://printify.com/app/editor/${p.id}`
    };
}

export async function create(body, token) {
    const blueprintId = Number(body.blueprintId), providerId = Number(body.providerId);
    if (!blueprintId || !providerId) throw new Error("Pick the Printify product and print shop first.");
    const designUrl = String(body.designUrl || "").trim();
    const designB64 = typeof body.designBase64 === "string" ? body.designBase64.replace(/^data:image\/\w+;base64,/, "") : "";
    if (!designB64 && !/^https:\/\//.test(designUrl)) throw new Error("Add a print file link (a PNG starting with https://, or one of this app's /print/ files).");
    const title = String(body.title || "").trim().slice(0, 200);
    if (!title) throw new Error("Give the product a title.");
    const price = Number(body.price);
    if (!(price > 0)) throw new Error("Set a price.");
    const colors = (Array.isArray(body.colors) && body.colors.length ? body.colors : ["Black"]).map(c => String(c).toLowerCase());
    const sizes = Array.isArray(body.sizes) && body.sizes.length ? body.sizes.map(s => String(s).toUpperCase()) : null;
    const extra = body.sizeUpcharge && typeof body.sizeUpcharge === "object" ? body.sizeUpcharge : {};

    const s = await shop(token);
    const v = await pf(`/v1/catalog/blueprints/${blueprintId}/print_providers/${providerId}/variants.json`, token);
    const all = v.variants || [];
    const chosen = all.filter(x => {
        const o = x.options || {};
        return colors.includes(String(o.color || "").toLowerCase()) && (!sizes || sizes.includes(String(o.size || "").toUpperCase()));
    }).sort((a, b) => sizeRank((a.options || {}).size) - sizeRank((b.options || {}).size));
    if (!chosen.length) {
        const have = [...new Set(all.map(x => (x.options || {}).color).filter(Boolean))].join(", ");
        throw new Error(`This print shop has none of those colors/sizes. Colors it offers: ${have || "none listed"}.`);
    }
    const position = body.position || ((chosen[0].placeholders || [])[0] || {}).position || "front";
    const upload = await pf("/v1/uploads/images.json", token, "POST", designB64 ? { file_name: String(body.designName || "pll-print.png").slice(0, 100), contents: designB64 } : { file_name: String(body.designName || "pll-print.png").slice(0, 100), url: designUrl });
    const place = body.placement || {};
    const product = await pf(`/v1/shops/${s.id}/products.json`, token, "POST", {
        title,
        description: String(body.description || "").slice(0, 5000),
        tags: Array.isArray(body.tags) && body.tags.length ? body.tags.slice(0, 13) : ["Prime Level Living", "PLL"],
        blueprint_id: blueprintId,
        print_provider_id: providerId,
        variants: chosen.map(x => {
            const up = Number(extra[String((x.options || {}).size || "").toUpperCase()]) || 0;
            return { id: x.id, price: Math.round((price + up) * 100), is_enabled: true };
        }),
        print_areas: [{
            variant_ids: chosen.map(x => x.id),
            placeholders: [{ position, images: [{ id: upload.id, x: Number(place.x) || 0.5, y: Number(place.y) || 0.45, scale: Number(place.scale) || 0.85, angle: 0 }] }]
        }]
    });
    return { ...summary(product, s), note: "Created in Printify as an unpublished product. Mockups can take a minute to appear; use status to refresh." };
}

export async function status(body, token) {
    if (!body.productId) throw new Error("Which Printify product?");
    const s = await shop(token);
    const p = await pf(`/v1/shops/${s.id}/products/${body.productId}.json`, token);
    const out = summary(p, s);
    if (out.external) out.shopify = await keepDraft(out.external.id);
    return out;
}

/* ---------- Shopify: keep the new listing hidden ---------- */
async function shopifyToken() {
    const domain = String(process.env.SHOPIFY_STORE_DOMAIN || "").trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
    const id = process.env.SHOPIFY_API_KEY, secret = process.env.SHOPIFY_API_SECRET;
    if (!domain || !id || !secret) throw new Error("Shopify keys are not set in Vercel.");
    const r = await fetch(`https://${domain}/admin/oauth/access_token`, {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret })
    });
    const d = await r.json();
    if (!r.ok || !d.access_token) throw new Error("Shopify sign-in failed.");
    return { domain, token: d.access_token, version: process.env.SHOPIFY_API_VERSION || "2026-07" };
}

async function shopifyGql(query, variables) {
    const { domain, token, version } = await shopifyToken();
    const r = await fetch(`https://${domain}/admin/api/${version}/graphql.json`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
        body: JSON.stringify({ query, variables })
    });
    const d = await r.json();
    if (d.errors) throw new Error("Shopify: " + JSON.stringify(d.errors).slice(0, 200));
    return { data: d.data, domain };
}

// Keep a product Printify sent to Shopify as a hidden DRAFT. It is tagged pll-md-draft the first time;
// after that it is left alone, so if Lonnie makes it ACTIVE himself later, status checks never undo that.
async function keepDraft(shopifyId, force = false) {
    const gid = `gid://shopify/Product/${shopifyId}`;
    try {
        const { data, domain } = await shopifyGql(`query($id: ID!) { product(id: $id) { id status title handle tags } }`, { id: gid });
        const p = data && data.product;
        if (!p) return { found: false, note: "Not in Shopify yet. Printify can take a minute; check again." };
        const marked = (p.tags || []).includes("pll-md-draft");
        const admin = `https://${domain}/admin/products/${shopifyId}`;
        if (p.status === "DRAFT" && marked) return { found: true, status: p.status, adminUrl: admin };
        if (marked && !force) return { found: true, status: p.status, adminUrl: admin };
        const u = await shopifyGql(`mutation($input: ProductInput!) { productUpdate(input: $input) { product { id status } userErrors { message } } }`,
            { input: { id: gid, status: "DRAFT", tags: [...new Set([...(p.tags || []), "pll-md-draft"])] } });
        const err = u.data && u.data.productUpdate && u.data.productUpdate.userErrors;
        if (err && err.length) return { found: true, status: p.status, adminUrl: admin, warning: "Could not set it to draft: " + err[0].message };
        return { found: true, status: "DRAFT", adminUrl: admin, setToDraft: p.status !== "DRAFT" };
    } catch (e) {
        return { found: null, warning: e.message };
    }
}

export async function publish(body, token) {
    if (!body.productId) throw new Error("Which Printify product?");
    if (body.confirm !== true) throw new Error("Sending to Shopify needs Lonnie's OK (confirm: true).");
    const s = await shop(token);
    await pf(`/v1/shops/${s.id}/products/${body.productId}/publish.json`, token, "POST", {
        title: true, description: true, images: true, variants: true, tags: true, keyFeatures: true, shipping_template: true
    });
    // Printify creates the Shopify listing within seconds to a minute; wait briefly and hide it as a draft.
    let out = null;
    for (let i = 0; i < 8; i++) {
        await new Promise(r => setTimeout(r, 4000));
        const p = await pf(`/v1/shops/${s.id}/products/${body.productId}.json`, token);
        out = summary(p, s);
        if (out.external) { out.shopify = await keepDraft(out.external.id, true); break; }
    }
    if (!out.external) out.note = "Sent to Printify for publishing. The Shopify listing is not there yet; check status in a minute and it will be set to a hidden draft then.";
    return out;
}

/* ---------- add sizes to a product that already exists (and is in Shopify) ----------
   Turns on in-stock sizes the product does not have yet (same color(s), same print),
   at the given price or the product's current price. If the product is already in
   Shopify, re-sends it through Printify and keeps the Shopify listing a hidden DRAFT. */
export async function addSizes(body, token) {
    if (!body.productId) throw new Error("Which Printify product?");
    if (body.confirm !== true) throw new Error("Changing a product that is in Shopify needs Lonnie's OK (confirm: true).");
    const s = await shop(token);
    const p = await pf(`/v1/shops/${s.id}/products/${body.productId}.json`, token);
    if (p.is_locked) throw new Error("Printify is still publishing this product. Try again in a minute.");
    const enabled = (p.variants || []).filter(v => v.is_enabled);
    if (!enabled.length) throw new Error("This product has no sizes turned on.");
    const cat = await pf(`/v1/catalog/blueprints/${p.blueprint_id}/print_providers/${p.print_provider_id}/variants.json`, token);
    const inStock = new Map((cat.variants || []).map(v => [v.id, v.options || {}]));
    const optOf = id => inStock.get(id) || {};
    const colors = new Set(enabled.map(v => String(optOf(v.id).color || "").toLowerCase()).filter(Boolean));
    const haveIds = new Set(enabled.map(v => v.id));
    const wanted = Array.isArray(body.sizes) && body.sizes.length ? new Set(body.sizes.map(x => String(x).toUpperCase())) : null;
    const add = [...inStock.entries()].filter(([id, o]) =>
        !haveIds.has(id) && colors.has(String(o.color || "").toLowerCase()) && (!wanted || wanted.has(String(o.size || "").toUpperCase())));
    if (!add.length) return { ...summary(p, s), added: [], note: "No new in-stock sizes to add for this color." };
    const price = Number(body.price) > 0 ? Math.round(Number(body.price) * 100) : Math.min(...enabled.map(v => v.price));
    const addIds = add.map(([id]) => id);

    // Keep every existing variant as it is, turn the new ones on.
    const variants = (p.variants || []).map(v => ({ id: v.id, price: addIds.includes(v.id) ? price : v.price, is_enabled: !!v.is_enabled || addIds.includes(v.id) }));
    for (const id of addIds) if (!variants.some(v => v.id === id)) variants.push({ id, price, is_enabled: true });
    // Print areas may only list sizes the product has.
    const known = new Set(variants.map(v => v.id));
    // Same print on the new sizes: add them to the print area that holds the current sizes.
    // Only print areas that actually carry a print are sent back (empty ones fail Printify's checks).
    const areas = (p.print_areas || []).map(a => ({
        variant_ids: [...a.variant_ids],
        placeholders: (a.placeholders || []).map(ph => ({ position: ph.position, images: (ph.images || []).map(im => ({ id: im.id, x: im.x, y: im.y, scale: im.scale, angle: im.angle || 0 })) }))
            .filter(ph => ph.images.length)
    })).filter(a => a.placeholders.length);
    if (!areas.length) throw new Error("Could not read this product's print placement from Printify.");
    const main = areas.find(a => a.variant_ids.some(id => haveIds.has(id))) || areas[0];
    const inAnyArea = new Set(areas.flatMap(a => a.variant_ids));
    for (const id of addIds) {
        if (inAnyArea.has(id)) { for (const a of areas) if (a !== main) a.variant_ids = a.variant_ids.filter(x => x !== id); }
        if (!main.variant_ids.includes(id)) main.variant_ids.push(id);
    }
    for (const a of areas) a.variant_ids = a.variant_ids.filter(id => known.has(id));
    const updated = await pf(`/v1/shops/${s.id}/products/${p.id}.json`, token, "PUT", { variants, print_areas: areas });
    const added = add.map(([, o]) => `${o.color} / ${o.size}`);
    let out = { ...summary(updated, s), added };

    if (p.external && p.external.id) {
        await pf(`/v1/shops/${s.id}/products/${p.id}/publish.json`, token, "POST", {
            title: true, description: true, images: true, variants: true, tags: true, keyFeatures: true, shipping_template: true
        });
        // Wait for Shopify to show the new sizes, then make sure the listing is still a hidden draft.
        const want = out.enabledVariants;
        let seen = 0;
        for (let i = 0; i < 10; i++) {
            await new Promise(r => setTimeout(r, 4000));
            try {
                const { data } = await shopifyGql(`query($id: ID!) { product(id: $id) { variantsCount { count } } }`, { id: `gid://shopify/Product/${p.external.id}` });
                seen = (data && data.product && data.product.variantsCount && data.product.variantsCount.count) || 0;
            } catch (e) { /* keep waiting */ }
            if (seen >= want) break;
        }
        out.shopify = await keepDraft(p.external.id, true);
        out.shopify.variantsInShopify = seen;
        if (seen < want) out.note = "Printify is still updating Shopify. Check status in a minute; the listing stays a draft.";
    }
    return out;
}
