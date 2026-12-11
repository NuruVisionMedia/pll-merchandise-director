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
    hoodie: ["hoodie", "hooded", "hoody", "pullover", "zip"],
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

async function printifyDetails(token, id) {
    return cached(`printify:${id}`, DAY, async () => {
        const base = `https://api.printify.com/v1/catalog/blueprints/${encodeURIComponent(id)}`;
        const [bp, providers] = await Promise.all([
            getJson(`${base}.json`, token),
            getJson(`${base}/print_providers.json`, token)
        ]);
        const provList = Array.isArray(providers) ? providers : (providers.data || []);
        // Colors and sizes for up to 6 print shops (each shop stocks its own).
        const shops = await Promise.all(provList.slice(0, 6).map(async p => {
            let colors = [], sizes = [], variantCount = 0;
            try {
                const v = await getJson(`${base}/print_providers/${p.id}/variants.json`, token);
                const variants = v.variants || [];
                variantCount = variants.length;
                colors = [...new Set(variants.map(x => x.options && x.options.color).filter(Boolean))];
                sizes = [...new Set(variants.map(x => x.options && x.options.size).filter(Boolean))];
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
                colors, sizes, variantCount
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
        results: results.slice(0, limit).map(({ description, score, ...r }) => ({ ...r, summary: description.slice(0, 160) })),
        notes
    });
}
