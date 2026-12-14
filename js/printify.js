/*
==========================================
PLL PRINTIFY PANEL (after Approve)
1. Create in Printify: your print file on the approved blank, print shop, color, sizes, price. Free.
2. Mockups: Printify makes them; Refresh shows them here.
3. Send to Shopify: through Printify's own Shopify connection, then set to a hidden DRAFT.
   Only with your OK (it asks first). Nothing is ordered, charged or shown to customers.
==========================================
*/

const PrintifyPanel = {

    busy: {},

    esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); },

    applies(item) { return item.approved && item.catalog && item.catalog.source === "printify"; },

    defaults(item) {
        const c = item.catalog || {};
        const shops = c.printShops || [];
        const shopId = (c.printShop && c.printShop.id) || (c.costRange && c.costRange.shopId) || (shops[0] && shops[0].id) || "";
        const colors = c.colors || [];
        return {
            title: item.listingTitle || "",
            designUrl: item.designUrl || "",
            color: colors.find(x => /^black$/i.test(x)) || colors[0] || "Black",
            shopId,
            price: (item.pricingReport && item.pricingReport.psychologicalPrice) || ""
        };
    },

    html(item) {
        if (!this.applies(item)) return "";
        const p = item.printify;
        const id = this.esc(item.id);
        const box = (inner) => `<div style="margin-top:10px;background:#0f1724;border-radius:10px;padding:10px 12px;font-size:13px;line-height:1.5">${inner}</div>`;
        const err = item.printifyError ? `<div style="color:#ff8b83;margin-top:6px">${this.esc(item.printifyError)}</div>` : "";
        if (this.busy[item.id]) return box(`<b>Printify:</b> ${this.esc(this.busy[item.id])}`);

        if (!p) {
            const d = this.defaults(item);
            const c = item.catalog || {};
            const shops = (c.printShops || []).map(s => `<option value="${this.esc(s.id)}" ${String(s.id) === String(d.shopId) ? "selected" : ""}>${this.esc(s.name)}${s.location ? " · " + this.esc(s.location) : ""}</option>`).join("");
            const colors = (c.colors || ["Black"]).map(x => `<option ${x === d.color ? "selected" : ""}>${this.esc(x)}</option>`).join("");
            const field = "width:100%;box-sizing:border-box;margin:2px 0 8px;padding:6px;border-radius:6px;border:1px solid #2b3a52;background:#0b111c;color:inherit";
            return box(`
                <b>Step 1 · Create in Printify (free)</b>
                <div style="opacity:.75;margin-bottom:6px">Makes the real product in Printify. Nothing is ordered, charged or shown to customers.</div>
                <label>Product title customers will see</label>
                <input class="pf-title" data-id="${id}" style="${field}" value="${this.esc(d.title)}" placeholder="e.g. a.i. learned from h.i. Heavyweight Hoodie">
                <label>Print file (PNG link, or a file stored in this app such as /print/hi-stacked-ai-learned-from-hi-front.png)</label>
                <input class="pf-design" data-id="${id}" style="${field}" value="${this.esc(d.designUrl)}">
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                    <div style="flex:1;min-width:140px"><label>Print shop</label><select class="pf-shop" data-id="${id}" style="${field}">${shops}</select></div>
                    <div style="flex:1;min-width:100px"><label>Color</label><select class="pf-color" data-id="${id}" style="${field}">${colors}</select></div>
                    <div style="width:100px"><label>Price ($)</label><input class="pf-price" data-id="${id}" style="${field}" value="${this.esc(d.price)}"></div>
                </div>
                <label>Description (shown on the Shopify listing; you can edit it there too)</label>
                <textarea class="pf-desc" data-id="${id}" rows="3" style="${field}">${this.esc(item.listingDescription || "")}</textarea>
                <button class="pfCreate" data-id="${id}">Create in Printify (free)</button>
                ${err}`);
        }

        const mock = (p.mockups || []).slice(0, 4).map(m => `<a href="${this.esc(m.src)}" target="_blank" rel="noopener"><img src="${this.esc(m.src)}" style="width:110px;height:110px;object-fit:cover;border-radius:8px;background:#fff"></a>`).join("");
        const sh = p.shopify || {};
        const shopifyLine = p.external
            ? `<div><b>Step 3 · In Shopify:</b> ${sh.status ? this.esc(sh.status) : "sent"}${sh.status === "DRAFT" ? " (hidden from customers)" : ""}${sh.adminUrl ? ` · <a href="${this.esc(sh.adminUrl)}" target="_blank" rel="noopener">Open in Shopify</a>` : ""}${sh.warning ? `<div style="color:#f0c36a">${this.esc(sh.warning)}</div>` : ""}</div>`
            : `<button class="pfPublish" data-id="${id}">Send to Shopify as a hidden draft</button>`;
        return box(`
            <div><b>Step 1 · In Printify:</b> ${this.esc(p.title)} · ${this.esc(p.enabledVariants)} sizes${p.sizes && p.sizes.length ? " (" + this.esc(p.sizes.join(", ")) + ")" : ""} · $${Number(p.price).toFixed(2)} · cost up to $${Number(p.cost).toFixed(2)}
                · <a href="${this.esc(p.editUrl)}" target="_blank" rel="noopener">Open in Printify</a></div>
            <div style="margin:6px 0"><b>Step 2 · Mockups</b> ${mock ? "" : "<span style='opacity:.75'>(not ready yet; Printify can take a minute)</span>"}</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">${mock}</div>
            <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
                <button class="pfRefresh" data-id="${id}">Refresh</button>
                <button class="pfAddSizes" data-id="${id}">Add in-stock sizes it is missing</button>
                ${shopifyLine}
            </div>
            ${err}`);
    },

    async call(payload) {
        const key = (typeof Pipeline !== "undefined" && Pipeline.key()) || "";
        const res = await fetch("/api/catalog", { method: "POST", headers: { "Content-Type": "application/json", "x-pllca-key": key }, body: JSON.stringify(payload) });
        const data = await res.json().catch(() => ({}));
        if (!data.success) throw new Error(data.message || "Printify step failed.");
        return data.printify;
    },

    async step(id, label, fn) {
        const item = Queue.items.find(x => String(x.id) === String(id));
        if (!item || this.busy[id]) return;
        this.busy[id] = label;
        delete item.printifyError;
        Dashboard.render();
        try {
            await fn(item);
        } catch (e) {
            item.printifyError = e.message;
        }
        delete this.busy[id];
        Queue.save();
        Queue.push(item);
        Dashboard.render();
    },

    val(cls, id) { const el = document.querySelector(`.${cls}[data-id="${CSS.escape(String(id))}"]`); return el ? el.value.trim() : ""; },

    create(id) {
        const title = this.val("pf-title", id), designUrl = this.val("pf-design", id);
        const shopId = this.val("pf-shop", id), color = this.val("pf-color", id), price = this.val("pf-price", id), desc = this.val("pf-desc", id);
        return this.step(id, "Creating in Printify… (about 10–20 seconds)", async (item) => {
            item.listingTitle = title; item.designUrl = designUrl; item.listingDescription = desc;
            const c = item.catalog || {};
            // A print file stored in this app (/print/...) is read by the browser and sent along, so Printify never has to reach a test link.
            let designBase64 = "";
            if (designUrl.startsWith("/")) {
                const blob = await (await fetch(designUrl)).blob();
                if (!/^image\//.test(blob.type)) throw new Error("Could not read the print file " + designUrl);
                designBase64 = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = bad; r.readAsDataURL(blob); });
            }
            const p = await this.call({ action: "printify_create", blueprintId: c.id, providerId: Number(shopId), title, designUrl, designBase64, designName: designUrl.split("/").pop(), colors: [color], price: Number(price),
                description: desc ? "<p>" + desc.replace(/[<>&]/g, "").replace(/\n+/g, "</p><p>") + "</p>" : "" });
            item.printify = p;
        });
    },

    refresh(id) {
        return this.step(id, "Checking Printify…", async (item) => {
            item.printify = await this.call({ action: "printify_status", productId: item.printify.productId });
            this.markListed(item);
        });
    },

    publish(id) {
        const item = Queue.items.find(x => String(x.id) === String(id));
        if (!item) return;
        if (!window.confirm("Send this product to Shopify? It will be set to a hidden DRAFT, so customers cannot see it until you publish it in Shopify.")) return;
        return this.step(id, "Sending to Shopify through Printify… (up to about 40 seconds)", async (item) => {
            item.printify = await this.call({ action: "printify_publish", productId: item.printify.productId, confirm: true });
            this.markListed(item);
        });
    },

    addSizes(id) {
        const item = Queue.items.find(x => String(x.id) === String(id));
        if (!item) return;
        if (!window.confirm("Add every in-stock size this product is missing (same color, same print, same price)? If it is in Shopify, it is re-sent and kept as a hidden DRAFT.")) return;
        return this.step(id, "Adding sizes… (up to about a minute)", async (item) => {
            const r = await this.call({ action: "printify_add_sizes", productId: item.printify.productId, confirm: true });
            item.printify = r;
            if (!r.added || !r.added.length) item.printifyError = r.note || "No new sizes to add.";
            this.markListed(item);
        });
    },

    markListed(item) {
        const p = item.printify || {};
        if (p.external && p.external.id) {
            item.shopifyProductId = p.external.id;
            item.addedToProducts = true;
            item.status = "Created in Shopify";
        }
    },

    attach() {
        document.querySelectorAll(".pfCreate").forEach(b => b.addEventListener("click", () => this.create(b.dataset.id)));
        document.querySelectorAll(".pfRefresh").forEach(b => b.addEventListener("click", () => this.refresh(b.dataset.id)));
        document.querySelectorAll(".pfPublish").forEach(b => b.addEventListener("click", () => this.publish(b.dataset.id)));
        document.querySelectorAll(".pfAddSizes").forEach(b => b.addEventListener("click", () => this.addSizes(b.dataset.id)));
    }
};
