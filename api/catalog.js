/*
==========================================
PLL PRODUCT CATALOG SEARCH
Searches the blank-product catalogs of Printify and Printful by keyword.
Read-only: nothing is created, listed or charged from here.

GET /api/catalog?q=hoodie&source=both          -> matching products from both
GET /api/catalog?source=printify&id=77          -> details for one Printify product
GET /api/catalog?source=printful&id=146         -> details for one Printful product
GET /api/catalog?status=1                       -> which catalogs are set up

Keys (Vercel environment variables, never in the browser):
  PRINTIFY_TOKEN  - Printify personal access token
  PRINTFUL_TOKEN  - Printful private token
==========================================
*/

import * as Printify from "./_printify.js";

const DAY = 24 * 60 * 60 * 1000;
const cache = {}; // kept while the server stays warm

async function cached(key, ms, load) {
    const hit = cache[key];
    if (hit && Date.now() - hit.at < ms) return hit.value;
    const value = await load();
    cache[key] = { at: Date.now(), value };
    return value;
}

async function getJson(url, token) {
    const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}`, "User-Agent": "PLL-Merchandise-Director" }
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) { /* not JSON */ }
    if (!res.ok) {
        const msg = (data && (data.error && (data.error.message || data.error) || data.message || data.result)) || text.slice(0, 200);
        const err = new Error(`${res.status}: ${typeof msg === "string" ? msg : JSON.stringify(msg)}`);
        err.status = res.status;
        throw err;
    }
    return data;
}

const strip = (html) => String(html || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

/* ---------- keyword matching ---------- */

// Words that mean the same thing when shopping for blanks.
const SYNONYMS = {
    hat: ["hat", "cap", "beanie", "snapback", "trucker", "bucket", "visor", "headwear"],
    cap: ["cap", "hat", "snapback", "trucker", "dad hat"],
    beanie: ["beanie", "knit", "toque"],
    hoodie: ["hoodie", "hooded", "hoody"],
    sweatshirt: ["sweatshirt", "crewneck", "pullover"],
    tee: ["tee", "t-shirt", "tshirt", "shirt"],
    "t-shirt": ["t-shirt", "tee", "tshirt", "shirt"],
    tshirt: ["t-shirt", "tee", "tshirt", "shirt"],
    shirt: ["shirt", "tee", "t-shirt", "polo", "jersey"],
    tank: ["tank", "sleeveless", "muscle"],
    joggers: ["jogger", "sweatpants", "pants"],
    sweatpants: ["sweatpants", "jogger", "pants"],
    shorts: ["shorts", "short"],
    leggings: ["legging", "leggings", "tights", "yoga"],
    mug: ["mug", "cup"],
    cup: ["cup", "mug", "tumbler"],
    bottle: ["bottle", "water bottle", "tumbler", "flask", "shaker"],
    tumbler: ["tumbler", "bottle", "cup"],
    shaker: ["shaker", "bottle"],
    bag: ["bag", "tote", "backpack", "duffle", "duffel", "drawstring", "gym bag"],
    towel: ["towel"],
    socks: ["sock", "socks"],
    sticker: ["sticker", "decal"],
    poster: ["poster", "print", "canvas"],
    phone: ["phone case", "iphone", "samsung", "case"],
    jacket: ["jacket", "windbreaker", "bomber"],
    mat: ["mat", "yoga mat"]
};

function wordForms(word) {
    const w = word.toLowerCase();
    const singular = w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
    const forms = new Set([w, singular]);
    for (const k of [w, singular]) (SYNONYMS[k] || []).forEach(s => forms.add(s));
    return [...forms];
}

const COLOR_WORDS = new Set(["black", "white", "navy", "grey", "gray", "red", "blue", "green", "orange", "yellow", "pink", "purple", "brown", "tan", "beige", "cream", "maroon", "olive", "charcoal", "heather", "sand", "natural", "royal", "gold", "teal"]);

// Matches at the start of a word: "shirt" finds "T-Shirt" but not "Sweatshirt".
const patterns = {};
function has(text, form) {
    const re = patterns[form] || (patterns[form] = new RegExp("(^|[^a-z0-9])" + form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    return re.test(text);
}

// Every word you type must match (or one of its same-meaning words). Title matches rank highest.
function scoreItem(item, words) {
    const title = item.name.toLowerCase();
    const rest = `${item.brand} ${item.model} ${item.type} ${item.category} ${item.description}`.toLowerCase();
    const colors = Array.isArray(item.colors) ? item.colors.join(" ").toLowerCase() : null;
    let score = 0;
    for (const forms of words) {
        // Color words: check the product's colors when the catalog lists them; otherwise colors are shown in Details.
        if (COLOR_WORDS.has(forms[0])) {
            if (colors === null) continue;
            if (!colors.includes(forms[0]) && !(forms[0] === "gray" && colors.includes("grey")) && !(forms[0] === "grey" && colors.includes("gray"))) return 0;
            score += 2;
            continue;
        }
        let best = 0;
        for (const f of forms) {
            if (has(title, f)) best = Math.max(best, f === forms[0] ? 10 : 7);
            else if (has(rest, f)) best = Math.max(best, f === forms[0] ? 3 : 2);
        }
        if (!best) return 0;
        score += best;
    }
    return score;
}

/* ---------- Printify ---------- */

async function printifyList(token) {
    return cached("printify:list", DAY, async () => {
        const list = await getJson("https://api.printify.com/v1/catalog/blueprints.json", token);
        return (Array.isArray(list) ? list : (list.data || [])).map(b => ({
            source: "printify",
            id: b.id,
            name: b.title || "",
            brand: b.brand || "",
            model: b.model || "",
            type: "",
            category: "",
            description: strip(b.description).slice(0, 400),
            image: Array.isArray(b.images) && b.images[0] ? b.images[0] : "",
            colors: null
        }));
    });
}

// For each color: which sizes can be ordered now, which are out of stock, and which this shop never makes.
const SIZE_ORDER = ["XXS", "XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL"];
function sizesForColors(variants) {
    const rank = s => { const i = SIZE_ORDER.indexOf(String(s).toUpperCase()); return i < 0 ? 99 : i; };
    const allSizes = [...new Set(variants.map(x => x.options && x.options.size).filter(Boolean))].sort((a, b) => rank(a) - rank(b));
    const out = {};
    for (const x of variants) {
        const o = x.options || {};
        if (!o.color) continue;
        const c = out[o.color] || (out[o.color] = { available: [], outOfStock: [], notOffered: [] });
        if (o.size) (x.is_available === false ? c.outOfStock : c.available).push(o.size);
    }
    for (const c of Object.values(out)) {
        c.available.sort((a, b) => rank(a) - rank(b));
        c.outOfStock.sort((a, b) => rank(a) - rank(b));
        c.notOffered = allSizes.filter(z => !c.available.includes(z) && !c.outOfStock.includes(z));
    }
    return out;
}

async function printifyDetails(token, id) {
    return cached(`printify:${id}`, 60 * 60 * 1000, async () => { // stock changes, so refresh hourly
        const base = `https://api.printify.com/v1/catalog/blueprints/${encodeURIComponent(id)}`;
        const [bp, providers] = await Promise.all([
            getJson(`${base}.json`, token),
            getJson(`${base}/print_providers.json`, token)
        ]);
        const provList = Array.isArray(providers) ? providers : (providers.data || []);
        // Colors and sizes for up to 6 print shops (each shop stocks its own).
        const shops = await Promise.all(provList.slice(0, 6).map(async p => {
            let colors = [], sizes = [], variantCount = 0, sizesByColor = null;
            try {
                // Two lists from Printify: what can be ordered now, and the full list with out-of-stock sizes.
                // Anything only on the full list is out of stock (Printify does not reliably flag it).
                const [now, full] = await Promise.all([
                    getJson(`${base}/print_providers/${p.id}/variants.json`, token),
                    getJson(`${base}/print_providers/${p.id}/variants.json?show-out-of-stock=1`, token).catch(() => null)
                ]);
                const variants = (now.variants || []).filter(x => x.is_available !== false);
                const orderable = new Set(variants.map(x => x.id));
                const every = ((full && full.variants) || now.variants || []).map(x => ({ ...x, is_available: orderable.has(x.id) }));
                for (const x of variants) if (!every.some(y => y.id === x.id)) every.push({ ...x, is_available: true });
                variantCount = variants.length;
                colors = [...new Set(variants.map(x => x.options && x.options.color).filter(Boolean))];
                sizes = [...new Set(variants.map(x => x.options && x.options.size).filter(Boolean))];
                sizesByColor = sizesForColors(every);
            } catch (e) { /* skip this shop's variants */ }
            let loc = p.location || {};
            if (!loc.country) {
                try {
                    const full = await cached(`printify:shop:${p.id}`, DAY * 7, () => getJson(`https://api.printify.com/v1/catalog/print_providers/${p.id}.json`, token));
                    loc = (full && full.location) || {};
                } catch (e) { /* location is optional */ }
            }
            return {
                id: p.id,
                name: p.title,
                location: [loc.city, loc.region, loc.country].filter(Boolean).join(", "),
                country: loc.country || "",
                colors, sizes, variantCount, sizesByColor
            };
        }));
        return {
            source: "printify",
            id: bp.id,
            name: bp.title,
            brand: bp.brand,
            model: bp.model,
            description: strip(bp.description),
            images: bp.images || [],
            printShops: shops,
            moreShops: Math.max(0, provList.length - shops.length),
            cost: null,
            costNote: "Printify shows the exact cost only on a draft product. Making an unpublished draft (free, nothing listed) comes in the next step."
        };
    });
}

/* ---------- Printful ---------- */

async function printfulList(token) {
    return cached("printful:list", DAY, async () => {
        const out = [];
        let offset = 0;
        for (let page = 0; page < 20; page++) {
            const r = await getJson(`https://api.printful.com/v2/catalog-products?limit=100&offset=${offset}`, token);
            const data = r.data || [];
            out.push(...data);
            const total = r.paging && r.paging.total;
            offset += data.length;
            if (!data.length || (total && offset >= total)) break;
        }
        return out.filter(p => !p.is_discontinued).map(p => ({
            source: "printful",
            id: p.id,
            name: p.name || p.title || "",
            brand: p.brand || "",
            model: p.model || "",
            type: p.type || "",
            category: "",
            description: strip(p.description).slice(0, 400),
            image: p.image || "",
            colors: Array.isArray(p.colors) ? p.colors.map(c => c.name || c).filter(Boolean) : null,
            sizes: Array.isArray(p.sizes) ? p.sizes : null
        }));
    });
}

function lowestPrice(prices) {
    // Prices come back per variant and print method; take the lowest base price.
    let low = null;
    const seen = (v) => {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0 && (low === null || n < low)) low = n;
    };
    const variants = (prices && prices.variants) || [];
    for (const v of variants) {
        for (const t of (v.techniques || [])) seen(t.discounted_price ?? t.price);
        if (v.price) seen(v.price);
    }
    return low;
}

async function printfulDetails(token, id) {
    return cached(`printful:${id}`, DAY, async () => {
        const base = `https://api.printful.com/v2/catalog-products/${encodeURIComponent(id)}`;
        const [p, pr] = await Promise.all([
            getJson(base, token),
            getJson(`${base}/prices?currency=USD`, token).catch(() => null)
        ]);
        const d = p.data || p;
        const prices = pr && (pr.data || pr);
        const low = lowestPrice(prices);
        return {
            source: "printful",
            id: d.id,
            name: d.name,
            brand: d.brand,
            model: d.model,
            description: strip(d.description),
            images: [d.image].filter(Boolean),
            colors: (d.colors || []).map(c => c.name || c),
            sizes: d.sizes || [],
            techniques: (d.techniques || []).map(t => t.display_name || t.key).filter(Boolean),
            placements: (d.placements || []).map(x => x.placement || x).filter(v => typeof v === "string"),
            cost: low,
            costNote: low ? "Lowest base cost (blank plus one print), before shipping." : "Price not available for this product."
        };
    });
}

/* ---------- handler ---------- */

export default async function handler(req, res) {
    if (req.method === "POST") return actions(req, res);
    if (req.method !== "GET") return res.status(405).json({ success: false, message: "Method not allowed." });

    const tokens = {
        printify: (process.env.PRINTIFY_TOKEN || "").trim(),
        printful: (process.env.PRINTFUL_TOKEN || "").trim()
    };
    const q = req.query || {};

    if (q.status) {
        return res.status(200).json({ success: true, printify: !!tokens.printify, printful: !!tokens.printful });
    }

    // Details for one product
    if (q.id) {
        const source = q.source;
        if (!["printify", "printful"].includes(source)) return res.status(400).json({ success: false, message: "source must be printify or printful." });
        if (!tokens[source]) return res.status(400).json({ success: false, message: `${source === "printify" ? "PRINTIFY_TOKEN" : "PRINTFUL_TOKEN"} is not set in Vercel yet.` });
        try {
            const item = source === "printify" ? await printifyDetails(tokens.printify, q.id) : await printfulDetails(tokens.printful, q.id);
            res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=86400");
            return res.status(200).json({ success: true, item });
        } catch (e) {
            console.error("catalog details", source, e.message);
            return res.status(502).json({ success: false, message: `${source} said: ${e.message}` });
        }
    }

    // Keyword search
    const query = String(q.q || "").trim();
    if (!query) return res.status(400).json({ success: false, message: "Type something to search for, like hoodie or hat." });
    const wanted = q.source === "printify" || q.source === "printful" ? [q.source] : ["printify", "printful"];
    const words = query.toLowerCase().split(/[\s,]+/).filter(w => w.length > 1).map(wordForms);
    const limit = Math.min(Number(q.limit) || 40, 100);
    const offset = Math.max(Number(q.offset) || 0, 0);

    const notes = [];
    const results = [];
    await Promise.all(wanted.map(async source => {
        if (!tokens[source]) {
            notes.push(`${source === "printify" ? "Printify" : "Printful"} is not connected yet (add ${source === "printify" ? "PRINTIFY_TOKEN" : "PRINTFUL_TOKEN"} in Vercel).`);
            return;
        }
        try {
            const list = source === "printify" ? await printifyList(tokens.printify) : await printfulList(tokens.printful);
            for (const item of list) {
                const score = scoreItem(item, words);
                if (score) results.push({ ...item, score });
            }
        } catch (e) {
            console.error("catalog search", source, e.message);
            notes.push(`${source === "printify" ? "Printify" : "Printful"} could not be searched: ${e.message}`);
        }
    }));

    // Nothing matched every word: show the closest matches (at least half the words) instead.
    let loose = false;
    if (!results.length && words.length > 1) {
        loose = true;
        await Promise.all(wanted.filter(s => tokens[s]).map(async source => {
            try {
                const list = source === "printify" ? await printifyList(tokens.printify) : await printfulList(tokens.printful);
                for (const item of list) {
                    let hits = 0, score = 0;
                    for (const w of words) { const s1 = scoreItem(item, [w]); if (s1) { hits++; score += s1; } }
                    if (hits >= Math.ceil(words.length / 2)) results.push({ ...item, score: score + hits * 20 });
                }
            } catch (e) { /* already reported above */ }
        }));
        if (results.length) notes.push(`No product matched every word, so these are the closest matches.`);
    }

    results.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    const counts = {
        printify: results.filter(r => r.source === "printify").length,
        printful: results.filter(r => r.source === "printful").length
    };
    res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=86400");
    return res.status(200).json({
        success: true,
        query,
        counts,
        total: results.length,
        offset,
        loose,
        results: results.slice(offset, offset + limit).map(({ description, score, ...r }) => ({ ...r, summary: description.slice(0, 160) })),
        notes
    });
}


/* ---------- actions that cost money or create something (POST) ----------
   describe : Claude reads a reference photo and turns it into search words   (about 0.2 cents)
   rank     : Claude puts the results that look most like the photo first     (about 2 cents)
   cost     : exact Printify cost, read from an unpublished draft in Printify (free, never published)
   Each needs the PLLCA connector key (the same key the Merchandise Director already stores), so nobody
   else who finds the page can spend money or create drafts. */

const okKeys = new Map();
async function keyAccepted(key) {
    if (!key) return false;
    const hit = okKeys.get(key);
    if (hit && Date.now() - hit < 10 * 60 * 1000) return true;
    try {
        const r = await fetch("https://pll-creative-agent.vercel.app/api/mcp?key=" + encodeURIComponent(key), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
        });
        if (r.ok) { okKeys.set(key, Date.now()); return true; }
    } catch (e) { /* treat as not accepted */ }
    return false;
}

const HAIKU = "claude-haiku-4-5-20251001";
async function claude(content, maxTokens = 600) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set in Vercel.");
    const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: HAIKU, max_tokens: maxTokens, messages: [{ role: "user", content }] })
    });
    const d = await r.json();
    if (!r.ok) throw new Error((d.error && d.error.message) || `Claude error ${r.status}`);
    const text = (d.content || []).map(c => c.text || "").join("");
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error("Claude did not answer in the expected format.");
    return JSON.parse(m[0]);
}

function imageBlock(image, mime) {
    const data = String(image || "").replace(/^data:[^,]+,/, "");
    if (!data) throw new Error("No photo was sent.");
    if (data.length > 4_000_000) throw new Error("The photo is too large. Try a smaller one.");
    return { type: "image", source: { type: "base64", media_type: /^image\/(png|jpeg|gif|webp)$/.test(mime) ? mime : "image/jpeg", data } };
}

async function describe(body) {
    const out = await claude([
        imageBlock(body.image, body.mime),
        { type: "text", text: `This is a reference photo for finding a similar BLANK product in print-on-demand catalogs (Printify, Printful) to put our own logo on. Ignore any printed logos, text or graphics; describe the blank item itself.
Answer with JSON only:
{"product":"the product type in 1-3 plain catalog words, e.g. pullover hoodie, dad hat, tank top, water bottle, mug",
 "color":"main color in one common word, or empty",
 "details":["3 to 6 short style details, e.g. heavyweight, kangaroo pocket, cropped, curved brim"],
 "summary":"one short sentence describing the item"}` }
    ]);
    return {
        product: String(out.product || "").trim(),
        color: String(out.color || "").trim(),
        details: Array.isArray(out.details) ? out.details.slice(0, 6).map(String) : [],
        summary: String(out.summary || "").trim()
    };
}

async function rank(body) {
    const items = (Array.isArray(body.candidates) ? body.candidates : []).filter(c => c && c.image && /^https:\/\//.test(c.image)).slice(0, 12);
    if (!items.length) throw new Error("There are no results with pictures to compare.");
    const content = [imageBlock(body.image, body.mime), { type: "text", text: "Reference photo above. Candidates follow, each labeled with its number." }];
    // Download each catalog picture here and send it to Claude directly
    // (Printify and Printful block Claude from fetching their picture links itself).
    const pics = await Promise.all(items.map(async c => {
        try {
            const r = await fetch(c.image, { headers: { "User-Agent": "PLL-Merchandise-Director" } });
            if (!r.ok) return null;
            let type = (r.headers.get("content-type") || "").split(";")[0].trim();
            const buf = Buffer.from(await r.arrayBuffer());
            if (buf.length > 3_500_000) return null;
            if (!/^image\/(png|jpeg|gif|webp)$/.test(type)) {
                type = buf[0] === 0x89 ? "image/png" : buf[0] === 0xff ? "image/jpeg" : buf.slice(8, 12).toString() === "WEBP" ? "image/webp" : "";
                if (!type) return null;
            }
            return { type: "base64", media_type: type, data: buf.toString("base64") };
        } catch (e) { return null; }
    }));
    const usable = items.map((c, i) => ({ c, pic: pics[i] })).filter(x => x.pic);
    if (!usable.length) throw new Error("Could not load the catalog pictures to compare.");
    items.length = 0;
    usable.forEach(({ c, pic }, i) => {
        items.push(c);
        content.push({ type: "text", text: `Candidate ${i + 1}: ${String(c.name || "").slice(0, 80)}` });
        content.push({ type: "image", source: pic });
    });
    content.push({ type: "text", text: `Rank the candidates by how closely the blank garment or item matches the reference photo's product type, cut and style (ignore printed logos and the color of the catalog photo). Answer with JSON only: {"order":[candidate numbers, best first],"why":"one short sentence about the best match"}` });
    const out = await claude(content, 300);
    const order = (out.order || []).map(n => items[Number(n) - 1]).filter(Boolean);
    for (const c of items) if (!order.includes(c)) order.push(c);
    return { order: order.map(c => ({ source: c.source, id: c.id })), why: String(out.why || "") };
}

// A tiny plain image, used only so Printify accepts the hidden cost-check draft.
const PLACEHOLDER_PNG = "iVBORw0KGgoAAAANSUhEUgAAAZAAAAGQCAIAAAAP3aGbAAAD40lEQVR42u3UMQ0AAAzDsPLHVlBFsWOSDSFHUoAnIgFgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWIBhSQAYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhAVwaQTR7iw5NHoQAAAAASUVORK5CYII=";

async function printifySend(path, token, method, payload) {
    const res = await fetch("https://api.printify.com" + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "User-Agent": "PLL-Merchandise-Director" },
        body: payload ? JSON.stringify(payload) : undefined
    });
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch (e) { /* */ }
    if (!res.ok) throw new Error(`Printify ${res.status}: ${(data && (data.message || JSON.stringify(data.errors || data))) || text.slice(0, 200)}`);
    return data;
}

async function printifyShop(token) {
    return cached("printify:shop", DAY, async () => {
        const shops = await getJson("https://api.printify.com/v1/shops.json", token);
        const list = Array.isArray(shops) ? shops : (shops.data || []);
        if (!list.length) throw new Error("No Printify store found on this account.");
        return list.find(s => /shopify/i.test(s.sales_channel || "")) || list[0];
    });
}

function costSummary(product, details) {
    const enabled = (product.variants || []).filter(v => v.is_enabled !== false && Number.isFinite(Number(v.cost)));
    const byId = new Map((details || []).map(v => [v.id, v]));
    const rows = enabled.map(v => {
        const opt = (byId.get(v.id) || {}).options || {};
        return { id: v.id, title: v.title, size: opt.size || "", color: opt.color || "", cost: Number(v.cost) / 100 };
    });
    const sizes = new Map();
    for (const r of rows) {
        const k = r.size || r.title;
        const prev = sizes.get(k);
        sizes.set(k, prev ? { min: Math.min(prev.min, r.cost), max: Math.max(prev.max, r.cost) } : { min: r.cost, max: r.cost });
    }
    const costs = rows.map(r => r.cost);
    return {
        min: costs.length ? Math.min(...costs) : null,
        max: costs.length ? Math.max(...costs) : null,
        bySize: [...sizes.entries()].map(([size, v]) => ({ size, min: v.min, max: v.max })),
        variantsChecked: rows.length
    };
}

async function exactCost(body, token) {
    const blueprintId = Number(body.blueprintId), providerId = Number(body.providerId);
    if (!blueprintId || !providerId) throw new Error("Pick a Printify product and print shop first.");
    const shop = await printifyShop(token);
    const title = `PLL cost check · ${blueprintId} · ${providerId} (do not publish)`;
    const v = await getJson(`https://api.printify.com/v1/catalog/blueprints/${blueprintId}/print_providers/${providerId}/variants.json`, token);
    const variants = v.variants || [];
    if (!variants.length) throw new Error("This print shop lists no sizes or colors for this product.");

    // Reuse an earlier cost-check draft for the same product and shop if there is one.
    let product = null;
    for (let page = 1; page <= 10 && !product; page++) {
        const list = await getJson(`https://api.printify.com/v1/shops/${shop.id}/products.json?limit=50&page=${page}`, token);
        const data = list.data || [];
        product = data.find(p => p.title === title) || null;
        if (!list.next_page_url || !data.length) break;
    }

    if (!product) {
        // Printify allows up to 100 sizes/colors per product. Cost depends mainly on size,
        // so check every size in up to a few colors (black and white first).
        const colors = [...new Set(variants.map(x => (x.options || {}).color).filter(Boolean))];
        const pickColors = [...colors.filter(c => /^(black|white)$/i.test(c)), ...colors.filter(c => !/^(black|white)$/i.test(c))];
        let chosen = [];
        for (const c of (pickColors.length ? pickColors : [null])) {
            const add = variants.filter(x => !c || (x.options || {}).color === c);
            if (chosen.length && chosen.length + add.length > 100) break;
            chosen = chosen.concat(add).slice(0, 100);
            if (chosen.length >= 60) break;
        }
        const position = ((variants[0].placeholders || [])[0] || {}).position || "front";
        const upload = await printifySend("/v1/uploads/images.json", token, "POST", { file_name: "pll-cost-check.png", contents: PLACEHOLDER_PNG });
        product = await printifySend(`/v1/shops/${shop.id}/products.json`, token, "POST", {
            title,
            description: "Made by the PLL Merchandise Director only to read Printify's exact cost. Not published to any store.",
            blueprint_id: blueprintId,
            print_provider_id: providerId,
            variants: chosen.map(x => ({ id: x.id, price: 9999, is_enabled: true })),
            print_areas: [{ variant_ids: chosen.map(x => x.id), placeholders: [{ position, images: [{ id: upload.id, x: 0.5, y: 0.5, scale: 0.2, angle: 0 }] }] }]
        });
    } else {
        product = await getJson(`https://api.printify.com/v1/shops/${shop.id}/products/${product.id}.json`, token);
    }
    return { productId: product.id, shop: shop.title, ...costSummary(product, variants), note: "Cost of the blank plus one front print, before shipping. Read from an unpublished draft in Printify." };
}

async function actions(req, res) {
    const body = req.body || {};
    const key = String(req.headers["x-pllca-key"] || body.key || "").trim();
    if (!(await keyAccepted(key))) {
        return res.status(401).json({ success: false, message: "Connect the shared product list (your PLLCA key) at the top of the page first. Photo search and exact cost need it." });
    }
    try {
        if (body.action === "describe") return res.status(200).json({ success: true, ...(await describe(body)) });
        if (body.action === "evaluate") return res.status(200).json({ success: true, ...(await evaluate(body)) });
        if (body.action === "rank") return res.status(200).json({ success: true, ...(await rank(body)) });
        if (["printify_create", "printify_status", "printify_publish", "printify_add_sizes"].includes(body.action)) {
            const token = (process.env.PRINTIFY_TOKEN || "").trim();
            if (!token) return res.status(400).json({ success: false, message: "PRINTIFY_TOKEN is not set in Vercel." });
            const fn = { printify_create: Printify.create, printify_status: Printify.status, printify_publish: Printify.publish, printify_add_sizes: Printify.addSizes }[body.action];
            return res.status(200).json({ success: true, printify: await fn(body, token) });
        }
        if (body.action === "cost") {
            const token = (process.env.PRINTIFY_TOKEN || "").trim();
            if (!token) return res.status(400).json({ success: false, message: "PRINTIFY_TOKEN is not set in Vercel." });
            return res.status(200).json({ success: true, ...(await exactCost(body, token)) });
        }
        return res.status(400).json({ success: false, message: "Unknown action." });
    } catch (e) {
        console.error("catalog action", body.action, e.message);
        return res.status(502).json({ success: false, message: e.message });
    }
}


/* ---------- evaluate (Phase 3) ----------
   Claude Haiku judges brand fit, demand and quality and suggests a market price range (about 0.3 cents).
   Cost, shipping, fees, margin and the overall score are worked out here with plain math, not by the AI. */

const PLL_BRIEF = `Prime Level Living (PLL) is a performance lifestyle brand and resource center for people training smarter, fueling better and staying focused.
Principle: "Build strength wherever life takes you." Look: black and gold, a gold geometric PLL monogram, Coach Marcus as the brand coach.
Pillars: TRAIN (workout gear, apparel, recovery), FUEL (nutrition, hydration, kitchen and meal-prep), FOCUS (mindset, sleep, journaling, calm clean spaces).
Apparel lines: h.i. (Human Intelligence) - short, clever tees, hoodies, caps and mugs; M.A.D. - premium minimalist activewear.
Business: just starting, $0 budget, so it prefers print-on-demand, dropship or affiliate products with no inventory to buy. It favors proven best-sellers that can be tied to a pillar.`;

async function printifyShipping(blueprintId, providerId) {
    const token = (process.env.PRINTIFY_TOKEN || "").trim();
    if (!token || !blueprintId || !providerId) return null;
    try {
        const d = await cached(`printify:ship:${blueprintId}:${providerId}`, DAY, () =>
            getJson(`https://api.printify.com/v1/catalog/blueprints/${blueprintId}/print_providers/${providerId}/shipping.json`, token));
        const us = (d.profiles || []).filter(p => (p.countries || []).includes("US"));
        const costs = us.map(p => Number(p.first_item && p.first_item.cost)).filter(Number.isFinite);
        return costs.length ? Math.max(...costs) / 100 : null;
    } catch (e) { return null; }
}

function profitScore(margin) {
    if (margin === null || !Number.isFinite(margin)) return null;
    if (margin >= 50) return 100;
    if (margin <= 5) return 5;
    return Math.round(5 + (margin - 5) * (95 / 45));
}

async function evaluate(body) {
    const p = body.product || {};
    const cat = p.catalog || {};
    const title = String(p.title || cat.name || "").slice(0, 200);
    if (!title) throw new Error("No product to evaluate.");
    const targetMargin = Math.min(Math.max(Number(body.targetMargin) || 50, 5), 90);

    // Cost: exact Printify cost when known, else the catalog base cost, else what the queue already has.
    let costRange = cat.costRange || null;
    let costNote = "";
    // Printify product with no exact cost yet: read it now (hidden, unpublished draft; free), preferring a US print shop.
    if (!costRange && cat.source === "printify" && cat.id && (process.env.PRINTIFY_TOKEN || "").trim()) {
        const shops = cat.printShops || [];
        const shop = shops.find(s => /\bUS\b|United States/.test(s.location || "")) || shops[0];
        try {
            let shopId = shop && shop.id, shopName = shop && shop.name;
            if (!shopId) {
                const prov = await getJson(`https://api.printify.com/v1/catalog/blueprints/${cat.id}/print_providers.json`, process.env.PRINTIFY_TOKEN.trim());
                const first = (Array.isArray(prov) ? prov : prov.data || [])[0];
                shopId = first && first.id; shopName = first && first.title;
            }
            if (shopId) {
                const c = await exactCost({ blueprintId: cat.id, providerId: shopId }, process.env.PRINTIFY_TOKEN.trim());
                if (c.max) { costRange = { min: c.min, max: c.max, bySize: c.bySize, shopId, shopName }; costNote = `Exact cost read from ${shopName}.`; }
            }
        } catch (e) { costNote = "Could not read the exact Printify cost: " + e.message; }
    }
    const num = v => { const n = Number(String(v ?? "").replace(/[^0-9.\-]/g, "")); return Number.isFinite(n) && n > 0 ? n : null; };
    const cost = num(costRange && costRange.max) ?? num(cat.cost) ?? num(p.averageCost);
    const costKind = costRange ? "exact Printify cost (highest size)" : cat.cost ? "catalog base cost" : cost ? "cost entered earlier" : "unknown";
    let shipping = null, shippingKind = "not known";
    if (cat.source === "printify") {
        shipping = await printifyShipping(cat.id, (costRange && costRange.shopId) || (cat.printShops && cat.printShops[0] && cat.printShops[0].id));
        if (shipping !== null) shippingKind = "Printify US shipping, first item";
    }

    const ai = await claude([{ type: "text", text: `${PLL_BRIEF}

Evaluate this product for the PLL store. Be honest and specific; a low score is fine.
Product: ${title}
Brand/model: ${[cat.brand, cat.model].filter(Boolean).join(" ") || "unknown"}
Source: ${cat.source || p.supplier || "unknown"} (print-on-demand if Printify or Printful)
Colors: ${(cat.colors || []).slice(0, 25).join(", ") || "unknown"}
Our cost: ${cost ? "$" + cost.toFixed(2) : "unknown"}

Answer with JSON only:
{"pillar":"TRAIN|FUEL|FOCUS",
 "brandFit":0-100, "brandFitWhy":"one short sentence",
 "demand":0-100, "demandWhy":"one short sentence on how well this kind of product sells online",
 "quality":0-100, "qualityWhy":"one short sentence on the blank or supplier",
 "marketLow":number, "marketHigh":number, (the typical US retail price range in dollars for a similar branded product)
 "pros":["2 or 3 short points"], "risks":["2 or 3 short points"],
 "designIdea":"one short idea for a PLL, h.i. or M.A.D. design on it, or empty if not apparel/printable",
 "summary":"one sentence verdict for the owner"}` }], 700);

    const clamp = v => Math.min(Math.max(Math.round(Number(v) || 0), 0), 100);
    const marketLow = num(ai.marketLow), marketHigh = num(ai.marketHigh);
    const marketMid = marketLow && marketHigh ? (marketLow + marketHigh) / 2 : (marketLow || marketHigh || null);
    const fee = price => price * 0.029 + 0.30; // card processing, about 2.9% + 30 cents
    const round99 = x => Math.max(Math.floor(x) + 0.99, 0.99);

    let suggestedPrice = null, profit = null, profitFreeShip = null, marginAtMarket = null, marketProfit = null;
    if (cost) {
        suggestedPrice = round99((cost + 0.30) / (1 - targetMargin / 100 - 0.029));
        profit = suggestedPrice - cost - fee(suggestedPrice);
        if (shipping !== null) profitFreeShip = profit - shipping;
        if (marketMid) {
            marketProfit = marketMid - cost - fee(marketMid);
            marginAtMarket = (marketProfit / marketMid) * 100;
        }
    }
    const pct = (p, price) => p === null || !price ? null : Math.round((p / price) * 100);
    let marketProfitFreeShip = null;
    if (cost && marketMid && shipping !== null) marketProfitFreeShip = marketProfit - shipping;
    {
    }
    const scores = {
        brandFit: clamp(ai.brandFit),
        demand: clamp(ai.demand),
        quality: clamp(ai.quality),
        profit: profitScore(marginAtMarket)
    };
    const weights = { brandFit: 0.3, demand: 0.25, profit: 0.3, quality: 0.15 };
    let total = 0, wsum = 0;
    for (const [k, w] of Object.entries(weights)) if (scores[k] !== null) { total += scores[k] * w; wsum += w; }
    const overall = Math.round(total / wsum);
    const verdict = overall >= 75 ? "Strong fit" : overall >= 60 ? "Maybe" : "Pass";
    const r2 = v => v === null ? null : Math.round(v * 100) / 100;

    return {
        evaluation: {
            at: new Date().toISOString(),
            overall, verdict,
            pillar: ["TRAIN", "FUEL", "FOCUS"].includes(ai.pillar) ? ai.pillar : null,
            scores,
            why: { brandFit: String(ai.brandFitWhy || ""), demand: String(ai.demandWhy || ""), quality: String(ai.qualityWhy || "") },
            pros: (ai.pros || []).slice(0, 3).map(String),
            risks: (ai.risks || []).slice(0, 3).map(String),
            designIdea: String(ai.designIdea || ""),
            summary: String(ai.summary || ""),
            costRange,
            money: {
                cost: r2(cost), costKind, costNote,
                shipping: r2(shipping), shippingKind,
                targetMargin,
                suggestedPrice: r2(suggestedPrice),
                profit: r2(profit), profitFreeShip: r2(profitFreeShip),
                marketLow: r2(marketLow), marketHigh: r2(marketHigh),
                marginAtMarket: marginAtMarket === null ? null : Math.round(marginAtMarket),
                marketProfit: r2(marketProfit),
                marketMid: r2(marketMid),
                marginAtSuggested: pct(profit, suggestedPrice),
                marginAtSuggestedFreeShip: pct(profitFreeShip, suggestedPrice),
                marketProfitFreeShip: r2(marketProfitFreeShip),
                marginAtMarketFreeShip: pct(marketProfitFreeShip, marketMid)
            }
        }
    };
}
