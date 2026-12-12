/*
==========================================
PLL MERCHANDISE DIRECTOR QUEUE
Now backed by the shared PLL product list (see pipeline.js).
A copy is kept in this browser so the page still works offline;
when connected, every change is saved to the shared list too.
==========================================
*/

const Queue = {

    storageKey: "pll-md-handoff-queue",

    items: [],

    // Merchandise Director wording <-> shared list status
    toShared(item) {
        const s = String(item.status || "");
        if (/Rejected/i.test(s)) return "rejected";
        if (item.addedToProducts || /Shopify|Added to Merchandise Director Products/i.test(s)) {
            return ["content_ready", "posted", "live"].includes(item.sharedStatus) ? item.sharedStatus : "listed";
        }
        if (item.approved) return "approved";
        return "idea";
    },

    statusText: {
        idea: "Pending Merchandise Director Review",
        approved: "Approved by Merchandise Director",
        rejected: "Rejected by Merchandise Director",
        listed: "Created in Shopify",
        content_ready: "Content ready (PLLCA)",
        posted: "Posted",
        live: "Live in the store"
    },

    init() {
        console.log("Merchandise Director Queue Loaded");
        this.load();
        this.sync().then(() => {
            if (typeof Pipeline !== "undefined") Pipeline.renderBar();
            if (typeof Dashboard !== "undefined") Dashboard.render();
        });
    },

    load() {
        try {
            const saved = localStorage.getItem(this.storageKey);
            this.items = saved ? JSON.parse(saved) : [];
        } catch (e) {
            this.items = [];
        }
        return this.items;
    },

    save() {
        try {
            localStorage.setItem(this.storageKey, JSON.stringify(this.items));
        } catch (e) { /* storage full or blocked: the shared list still has it */ }
    },

    fromProduct(p) {
        const d = p.data || {};
        const shared = p.status || "idea";
        return {
            ...d,
            id: p.id,
            remoteId: p.id,
            product: p.title,
            pillar: p.pillar || d.pillar || "",
            averageCost: d.averageCost ?? p.cost ?? null,
            profitMargin: d.profitMargin ?? p.margin ?? null,
            sharedStatus: shared,
            status: this.statusText[shared] || shared,
            approved: !["idea", "rejected"].includes(shared),
            addedToProducts: ["listed", "content_ready", "posted", "live"].includes(shared),
            shopifyProductId: d.shopifyProductId || p.shopify_id || null,
            designUrl: d.designUrl || p.design_url || "",
            content: p.content || [],
            hiddenInMD: !!d.hiddenInMD
        };
    },

    toProduct(item) {
        const { id, remoteId, product, content, sharedStatus, ...rest } = item;
        const num = (v) => {
            const n = Number(String(v ?? "").replace(/[^0-9.\-]/g, ""));
            return Number.isFinite(n) && String(v ?? "").trim() !== "" ? n : undefined;
        };
        return {
            ...(remoteId ? { id: remoteId } : {}),
            title: product,
            status: this.toShared(item),
            pillar: item.pillar || undefined,
            cost: num(item.averageCost),
            margin: num(item.profitMargin),
            price: num(item.pricingReport && item.pricingReport.psychologicalPrice),
            shopify_id: item.shopifyProductId || item.shopifyId || undefined,
            printify_id: (item.printify && item.printify.productId) || undefined,
            mockup_url: (item.printify && item.printify.mockups && item.printify.mockups[0] && item.printify.mockups[0].src) || undefined,
            design_url: item.designUrl || undefined,
            source: "merchandise-director",
            data: rest
        };
    },

    // Save one item to the shared list (in the background). Keeps the local copy either way.
    async push(item) {
        if (typeof Pipeline === "undefined" || !Pipeline.key()) return;
        try {
            const r = await Pipeline.call("save_product", this.toProduct(item));
            if (r && r.product) {
                const fresh = this.fromProduct(r.product);
                const i = this.items.findIndex(x => x === item || String(x.id) === String(item.id));
                if (i >= 0) this.items[i] = fresh;
                this.save();
            }
            Pipeline.lastError = "";
        } catch (e) {
            Pipeline.lastError = "Could not save to the shared list: " + e.message;
            Pipeline.renderBar();
        }
    },

    // Load the shared list; first upload anything that so far lived only in this browser.
    async sync() {
        if (typeof Pipeline === "undefined" || !Pipeline.key()) return;
        try {
            for (const item of this.items.filter(x => !x.remoteId)) {
                await Pipeline.call("save_product", this.toProduct(item));
            }
            const r = await Pipeline.call("list_products", { limit: 200 });
            this.items = (r.products || []).map(p => this.fromProduct(p));
            this.save();
            Pipeline.lastError = "";
        } catch (e) {
            Pipeline.lastError = e.message;
        }
    },

    add(report) {
        const existing = this.items.find(
            item => String(item.product).toLowerCase() === String(report.product).toLowerCase()
        );

        if (existing) {
            if (existing.hiddenInMD) {
                existing.hiddenInMD = false;
                this.save();
                this.push(existing);
            }
            return existing;
        }

        const item = {
            id: Date.now(),
            shopifyId: report.shopifyId || null,
            firstVariantId: report.firstVariantId || null,
            product: report.product,
            supplier: report.supplier,
            pillar: report.pillar,
            pillarReasoning: report.pillarReasoning || "",
            demand: report.demand,
            competition: report.competition,
            profitMargin: report.profitMargin,
            averageCost: report.averageCost,
            trendScore: report.trendScore,
            coachScore: report.coachScore,
            brandScore: report.brandScore,
            repeatPurchaseScore: report.repeatPurchaseScore,
            shippingScore: report.shippingScore,
            pllScore: report.pllScore,
            recommendation: report.recommendation,
            contentReport: report.contentReport || null,
            socialPost: report.socialPost || null,
            pricingReport: report.pricingReport || null,
            catalog: report.catalog || null,
            status: "Pending Merchandise Director Review",
            approved: false,
            addedToProducts: false,
            shopifyProductId: null,
            createdAt: new Date().toISOString()
        };

        this.items.push(item);
        this.save();
        this.push(item);

        return item;
    },

    approve(id) {
        const item = this.find(id);
        if (!item) return null;
        item.approved = true;
        item.status = this.statusText.approved;
        this.save();
        this.push(item);
        return item;
    },

    reject(id) {
        const item = this.find(id);
        if (!item) return null;
        item.approved = false;
        item.status = this.statusText.rejected;
        this.save();
        this.push(item);
        return item;
    },

    addToProducts(id, shopifyProductId = null, wasUpdate = false) {
        const item = this.find(id);

        if (!item || !item.approved || item.addedToProducts) {
            return null;
        }

        const product = Products.add({
            title: item.product,
            pillar: item.pillar,
            status: "Draft",
            pllScore: item.pllScore,
            seoScore: 0,
            recommendations: [
                `Research recommendation: ${item.recommendation}`
            ]
        });

        item.addedToProducts = true;
        item.shopifyProductId = shopifyProductId;
        item.status = wasUpdate
            ? "Updated Existing Shopify Product"
            : (shopifyProductId
                ? "Created in Shopify"
                : "Added to Merchandise Director Products");

        this.save();
        this.push(item);

        return product;
    },

    find(id) {
        return this.items.find(item => String(item.id) === String(id));
    },

    // "Remove" only hides the product in this app. It stays on the shared list,
    // so nothing is deleted.
    remove(id) {
        const item = this.find(id);
        if (!item) return;
        if (item.remoteId) {
            item.hiddenInMD = true;
            this.save();
            this.push(item);
        } else {
            this.items = this.items.filter(x => x !== item);
            this.save();
        }
    },

    list() {
        return this.items.filter(item => !item.hiddenInMD);
    }

};
