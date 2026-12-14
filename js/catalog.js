/*
==========================================
PLL PRODUCT CATALOG SEARCH (Printify + Printful)
Type "hoodie" or "hat" and see matching blank products from both catalogs.
Looking is free and read-only. "Add to queue" only saves an idea to the
shared product list for your review; nothing is listed or charged.
==========================================
*/

const Catalog = {

    panel: null,
    state: { query: "", source: "both", results: [], counts: null, total: 0, notes: [], loading: false, more: false, error: "", open: {},
             photo: null, photoInfo: null, photoBusy: "", ranked: "", costs: {} },

    esc(s) {
        return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    },

    // Keep one panel element so results survive the dashboard redrawing the page.
    renderPanel() {
        const app = document.getElementById("app");
        if (!app) return;
        if (!this.panel) {
            this.panel = document.createElement("div");
            this.panel.id = "catalogPanel";
            this.panel.style.cssText = "max-width:1100px;margin:16px auto;padding:16px 18px;border-radius:12px;background:#1f2a3c;color:#e8edf5";
            this.draw();
        }
        const bar = document.getElementById("pipelineBar");
        const after = bar && bar.parentNode === app ? bar.nextSibling : app.firstChild;
        if (this.panel.parentNode !== app || this.panel.previousSibling !== bar) app.insertBefore(this.panel, after);
    },

    draw() {
        const s = this.state;
        const p = this.panel;
        p.innerHTML = `
            <h3 style="margin:0 0 8px">Browse product catalogs (Printify + Printful)</h3>
            <form id="catalogForm" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
                <input id="catalogQuery" type="text" placeholder="e.g. hoodie, hat, black tee, mug" value="${this.esc(s.query)}" style="flex:1;min-width:200px">
                <select id="catalogSource">
                    <option value="both" ${s.source === "both" ? "selected" : ""}>Both catalogs</option>
                    <option value="printify" ${s.source === "printify" ? "selected" : ""}>Printify only</option>
                    <option value="printful" ${s.source === "printful" ? "selected" : ""}>Printful only</option>
                </select>
                <button type="submit">${s.loading ? "Searching…" : "Search"}</button>
                <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;background:#33415c;border-radius:8px;padding:8px 12px;font-weight:600">
                    📷 Search by photo
                    <input id="catalogPhoto" type="file" accept="image/*" style="display:none">
                </label>
            </form>
            <div style="font-size:12px;opacity:.75;margin-top:4px">Tip: you can also paste a picture (⌘V) anywhere on this panel. Reading a photo costs about 0.2¢ (Claude).</div>
            ${this.photoHtml()}
            <div id="catalogOut">${this.resultsHtml()}</div>`;
        p.querySelector("#catalogForm").onsubmit = (e) => {
            e.preventDefault();
            this.search(p.querySelector("#catalogQuery").value, p.querySelector("#catalogSource").value);
        };
        p.querySelector("#catalogPhoto").onchange = (e) => { const f = e.target.files && e.target.files[0]; if (f) this.photoSearch(f); };
        if (!p.dataset.paste) {
            p.dataset.paste = "1";
            p.addEventListener("paste", (e) => {
                const item = [...(e.clipboardData && e.clipboardData.items || [])].find(i => i.type.startsWith("image/"));
                if (item) { e.preventDefault(); this.photoSearch(item.getAsFile()); }
            });
        }
        const rankBtn = p.querySelector("#catalogRank");
        if (rankBtn) rankBtn.onclick = () => this.rankByPhoto();
        const clearBtn = p.querySelector("#catalogPhotoClear");
        if (clearBtn) clearBtn.onclick = () => { s.photo = null; s.photoInfo = null; s.ranked = ""; this.draw(); };
        const moreBtn = p.querySelector("#catalogMore");
        if (moreBtn) moreBtn.onclick = () => this.loadMore();
        p.querySelectorAll(".catCost").forEach(b => b.onclick = () => this.exactCost(b.dataset.bp, b.dataset.pp));
        p.querySelectorAll(".catDetails").forEach(b => b.onclick = () => this.toggle(b.dataset.source, b.dataset.id));
        p.querySelectorAll(".catAdd").forEach(b => b.onclick = () => this.addToQueue(b.dataset.source, b.dataset.id));
    },

    resultsHtml() {
        const s = this.state;
        if (s.loading) return `<p>Searching… (the first search of the day can take up to 20 seconds while the catalogs load)</p>`;
        if (s.error) return `<p style="color:#ff9b9b">${this.esc(s.error)}</p>`;
        const notes = (s.notes || []).map(n => `<p style="color:#ffd27a">${this.esc(n)}</p>`).join("");
        if (!s.counts) return notes + `<p style="opacity:.8">Search looks at real blank products you can put your designs on. Same-meaning words are included (hat also finds caps and beanies).</p>`;
        if (!s.results.length) return notes + `<p>No matches for "${this.esc(s.query)}". Try a simpler word.</p>`;
        const head = `<p>${s.results.length} of ${s.total} shown · Printify ${s.counts.printify} · Printful ${s.counts.printful}${s.ranked ? ` · <b>sorted by closest look</b>` : ""}</p>`;
        const more = s.results.length < s.total
            ? `<p style="text-align:center;margin-top:12px"><button type="button" id="catalogMore">${s.more ? "Loading…" : `Show more (${s.total - s.results.length} left)`}</button></p>` : "";
        const cards = s.results.map(r => {
            const key = `${r.source}:${r.id}`;
            const open = s.open[key];
            const colors = r.colors && r.colors.length ? `<div style="font-size:12px;opacity:.85">${r.colors.length} colors</div>` : "";
            return `
            <div style="background:#0f1724;border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:6px">
                ${r.image ? `<img src="${this.esc(r.image)}" alt="" loading="lazy" style="width:100%;aspect-ratio:1;object-fit:contain;background:#fff;border-radius:8px">` : ""}
                <span style="font-size:11px;font-weight:700;letter-spacing:.05em;color:${r.source === "printify" ? "#7fd1a8" : "#8fb8ff"}">${r.source.toUpperCase()}</span>
                <strong style="font-size:14px">${this.esc(r.name)}</strong>
                <div style="font-size:12px;opacity:.8">${this.esc([r.brand, r.model].filter(Boolean).join(" · "))}</div>
                ${colors}
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                    <button type="button" class="catDetails" data-source="${r.source}" data-id="${r.id}">${open ? "Hide details" : "Details"}</button>
                    <button type="button" class="catAdd" data-source="${r.source}" data-id="${r.id}">Add to queue</button>
                </div>
                ${open ? this.detailsHtml(open) : ""}
            </div>`;
        }).join("");
        return notes + head + `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px">${cards}</div>` + more;
    },

    detailsHtml(d) {
        if (d.loading) return `<p style="font-size:12px">Loading details…</p>`;
        if (d.error) return `<p style="font-size:12px;color:#ff9b9b">${this.esc(d.error)}</p>`;
        const list = (arr, n = 30) => arr && arr.length ? this.esc(arr.slice(0, n).join(", ")) + (arr.length > n ? ` +${arr.length - n} more` : "") : "—";
        let body = "";
        if (d.source === "printful") {
            body = `
                <div><b>Base cost:</b> ${d.cost ? "$" + d.cost.toFixed(2) : "—"} <span style="opacity:.7">(${this.esc(d.costNote)})</span></div>
                <div><b>Colors:</b> ${list(d.colors)}</div>
                <div><b>Sizes:</b> ${list(d.sizes)}</div>
                <div><b>Print methods:</b> ${list(d.techniques)}</div>`;
        } else {
            body = (d.printShops || []).map(s => `
                <div style="border-top:1px solid #2b3a52;padding-top:4px">
                    <b>${this.esc(s.name)}</b> <span style="opacity:.75">${this.esc(s.location)}</span><br>
                    Colors: ${list(s.colors, 20)}<br>Sizes: ${list(s.sizes)}<br>
                    ${this.gapsHtml(s.sizesByColor)}
                    ${this.costHtml(d.id, s.id)}
                </div>`).join("") +
                (d.moreShops ? `<div style="opacity:.75">+${d.moreShops} more print shops</div>` : "") +
                `<div style="opacity:.75">"Exact cost" makes a hidden draft in your Printify account to read the price. It is free and never published.</div>`;
        }
        return `<div style="font-size:12px;display:flex;flex-direction:column;gap:4px">${body}</div>`;
    },

    // Sizes by color: say plainly which color/size pairs cannot be ordered at this print shop.
    gapsHtml(byColor) {
        if (!byColor) return "";
        const gaps = Object.entries(byColor).filter(([, c]) => c.outOfStock.length || c.notOffered.length);
        if (!gaps.length) return `<span style="color:#59c98a">Every size in every color.</span><br>`;
        return `<span style="color:#f0c36a">Not orderable now:</span> ` + gaps.map(([color, c]) => {
            const parts = [];
            if (c.outOfStock.length) parts.push(`${c.outOfStock.join(", ")} out of stock`);
            if (c.notOffered.length) parts.push(`${c.notOffered.join(", ")} not made`);
            return `<b>${this.esc(color)}</b> ${this.esc(parts.join("; "))}`;
        }).join(" · ") + "<br>";
    },

    async search(query, source) {
        const s = this.state;
        s.query = String(query || "").trim();
        s.source = source || "both";
        if (!s.query) return;
        s.loading = true; s.error = ""; s.open = {}; s.ranked = "";
        this.draw();
        try {
            const res = await fetch(`/api/catalog?q=${encodeURIComponent(s.query)}&source=${s.source}&limit=60`);
            const data = await res.json();
            if (!data.success) throw new Error(data.message || "Search failed.");
            s.results = data.results; s.counts = data.counts; s.total = data.total || data.results.length; s.notes = data.notes || [];
        } catch (e) {
            s.error = "Search failed: " + e.message; s.results = []; s.counts = null;
        }
        s.loading = false;
        this.draw();
    },

    async loadMore() {
        const s = this.state;
        if (s.more) return;
        s.more = true; this.draw();
        try {
            const res = await fetch(`/api/catalog?q=${encodeURIComponent(s.query)}&source=${s.source}&limit=60&offset=${s.results.length}`);
            const data = await res.json();
            if (!data.success) throw new Error(data.message || "Could not load more.");
            const seen = new Set(s.results.map(r => `${r.source}:${r.id}`));
            s.results = s.results.concat(data.results.filter(r => !seen.has(`${r.source}:${r.id}`)));
        } catch (e) { s.notes = [e.message]; }
        s.more = false; this.draw();
    },

    // The actions below spend a little money or create a hidden draft, so they send the PLLCA key.
    async act(payload) {
        const key = (typeof Pipeline !== "undefined" && Pipeline.key()) || "";
        const res = await fetch("/api/catalog", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-pllca-key": key },
            body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!data.success) throw new Error(data.message || "Something went wrong.");
        return data;
    },

    // Shrink the photo before sending (max 1024 px, JPEG) so it is quick and cheap to read.
    shrink(file) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            const url = URL.createObjectURL(file);
            img.onload = () => {
                const scale = Math.min(1, 1024 / Math.max(img.width, img.height));
                const c = document.createElement("canvas");
                c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
                const g = c.getContext("2d");
                g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
                g.drawImage(img, 0, 0, c.width, c.height);
                URL.revokeObjectURL(url);
                resolve(c.toDataURL("image/jpeg", 0.85));
            };
            img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file could not be read as a picture.")); };
            img.src = url;
        });
    },

    photoHtml() {
        const s = this.state;
        if (!s.photo) return "";
        const i = s.photoInfo;
        return `
            <div style="display:flex;gap:12px;align-items:flex-start;margin-top:10px;background:#0f1724;border-radius:10px;padding:10px">
                <img src="${s.photo}" alt="" style="width:90px;height:90px;object-fit:contain;background:#fff;border-radius:8px">
                <div style="flex:1;font-size:13px">
                    ${s.photoBusy ? `<p>${this.esc(s.photoBusy)}</p>` : ""}
                    ${i ? `<div><b>Claude sees:</b> ${this.esc(i.summary)}</div>
                           <div style="opacity:.8">Searching for <b>${this.esc(s.query)}</b>${i.details.length ? ` · details: ${this.esc(i.details.join(", "))}` : ""}. You can edit the words and search again.</div>` : ""}
                    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
                        ${i && s.results.length ? `<button type="button" id="catalogRank">${s.photoBusy === "Comparing…" ? "Comparing…" : "Sort by closest look (about 2¢)"}</button>` : ""}
                        <button type="button" id="catalogPhotoClear">Remove photo</button>
                    </div>
                    ${s.ranked ? `<div style="margin-top:6px;color:#7fd1a8">${this.esc(s.ranked)}</div>` : ""}
                </div>
            </div>`;
    },

    async photoSearch(file) {
        const s = this.state;
        s.photoInfo = null; s.ranked = ""; s.error = "";
        try {
            s.photo = await this.shrink(file);
            s.photoBusy = "Reading the photo…"; this.draw();
            const info = await this.act({ action: "describe", image: s.photo, mime: "image/jpeg" });
            s.photoInfo = info;
            s.photoBusy = "";
            await this.search([info.color, info.product].filter(Boolean).join(" "), this.panel.querySelector("#catalogSource").value);
            if (!s.results.length && info.color) await this.search(info.product, s.source);
        } catch (e) {
            s.photoBusy = ""; s.error = "Photo search: " + e.message; this.draw();
        }
    },

    async rankByPhoto() {
        const s = this.state;
        if (!s.photo || s.photoBusy) return;
        s.photoBusy = "Comparing…"; this.draw();
        try {
            const top = s.results.slice(0, 12);
            const out = await this.act({ action: "rank", image: s.photo, mime: "image/jpeg", candidates: top.map(r => ({ source: r.source, id: r.id, name: r.name, image: r.image })) });
            const order = out.order.map(o => top.find(r => r.source === o.source && String(r.id) === String(o.id))).filter(Boolean);
            s.results = order.concat(s.results.filter(r => !order.includes(r)));
            s.ranked = "Sorted the top 12 by closest look. " + (out.why || "");
        } catch (e) { s.ranked = ""; s.notes = ["Could not compare: " + e.message]; }
        s.photoBusy = ""; this.draw();
    },

    costHtml(bp, pp) {
        const c = this.state.costs[`${bp}:${pp}`];
        if (!c) return `<button type="button" class="catCost" data-bp="${bp}" data-pp="${pp}" style="margin-top:4px">Exact cost (free)</button>`;
        if (c.loading) return `<span>Getting the exact cost… (about 10 seconds)</span>`;
        if (c.error) return `<span style="color:#ff9b9b">${this.esc(c.error)}</span>`;
        const money = n => "$" + Number(n).toFixed(2);
        const price = c.min ? Pricing.calculate(c.max, 50) : null;
        const sizes = (c.bySize || []).map(x => `${this.esc(x.size)} ${money(x.min)}${x.max !== x.min ? "–" + money(x.max) : ""}`).join(", ");
        return `<div style="margin-top:4px;color:#ffd27a"><b>Exact cost: ${money(c.min)}${c.max !== c.min ? " – " + money(c.max) : ""}</b> before shipping<br>
                <span style="opacity:.85">${sizes}</span>
                ${price ? `<br>At a 50% margin on the highest cost: sell at about <b>${money(price.psychologicalPrice)}</b>` : ""}</div>`;
    },

    async exactCost(bp, pp) {
        const k = `${bp}:${pp}`;
        this.state.costs[k] = { loading: true }; this.draw();
        try { this.state.costs[k] = await this.act({ action: "cost", blueprintId: bp, providerId: pp }); }
        catch (e) { this.state.costs[k] = { error: e.message }; }
        this.draw();
    },

    async loadDetails(source, id) {
        const res = await fetch(`/api/catalog?source=${source}&id=${encodeURIComponent(id)}`);
        const data = await res.json();
        if (!data.success) throw new Error(data.message || "Could not load details.");
        return data.item;
    },

    async toggle(source, id) {
        const key = `${source}:${id}`;
        if (this.state.open[key]) { delete this.state.open[key]; this.draw(); return; }
        this.state.open[key] = { loading: true };
        this.draw();
        try { this.state.open[key] = await this.loadDetails(source, id); }
        catch (e) { this.state.open[key] = { error: e.message }; }
        this.draw();
    },

    // Saves the blank product as an idea in the shared list. Nothing is created in Printify, Printful or Shopify.
    async addToQueue(source, id) {
        const r = this.state.results.find(x => x.source === source && String(x.id) === String(id));
        if (!r) return;
        const label = source === "printify" ? "Printify" : "Printful";
        let details = this.state.open[`${source}:${id}`];
        if (!details || details.loading || details.error) {
            try { details = await this.loadDetails(source, id); } catch (e) { details = null; }
        }
        const shopWithCost = source === "printify" && details && details.printShops
            ? details.printShops.find(sh => { const c = this.state.costs[`${r.id}:${sh.id}`]; return c && c.max; })
            : null;
        const exact = shopWithCost ? { ...this.state.costs[`${r.id}:${shopWithCost.id}`], shopId: shopWithCost.id, shopName: shopWithCost.name } : null;
        const catalog = {
            source, id: r.id, name: r.name, brand: r.brand, model: r.model, image: r.image,
            cost: (exact && exact.max) || (details && details.cost) || null,
            costRange: exact ? { min: exact.min, max: exact.max, bySize: exact.bySize, shopId: exact.shopId, shopName: exact.shopName } : undefined,
            colors: details ? (details.colors || [...new Set((details.printShops || []).flatMap(s => s.colors))]) : (r.colors || []),
            printShops: details && details.printShops ? details.printShops.map(s => ({ id: s.id, name: s.name, location: s.location })) : undefined
        };
        Queue.add({
            product: `${r.name} (${label} #${r.id})`,
            supplier: label,
            pillar: "TRAIN",
            averageCost: exact ? exact.max.toFixed(2) : (details && details.cost ? details.cost.toFixed(2) : null),
            recommendation: "From catalog search: blank product to design on. Needs review.",
            catalog
        });
        if (typeof Dashboard !== "undefined") Dashboard.render();
        alertless(`Added "${r.name}" to the queue as an idea.`);

        function alertless(msg) {
            const out = document.getElementById("catalogOut");
            if (!out) return;
            const n = document.createElement("p");
            n.style.cssText = "color:#7fd1a8";
            n.textContent = msg;
            out.prepend(n);
            setTimeout(() => n.remove(), 4000);
        }
    }

};
