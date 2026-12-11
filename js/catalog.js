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
    state: { query: "", source: "both", results: [], counts: null, notes: [], loading: false, error: "", open: {} },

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
            </form>
            <div id="catalogOut">${this.resultsHtml()}</div>`;
        p.querySelector("#catalogForm").onsubmit = (e) => {
            e.preventDefault();
            this.search(p.querySelector("#catalogQuery").value, p.querySelector("#catalogSource").value);
        };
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
        const head = `<p>${s.results.length} shown · Printify ${s.counts.printify} · Printful ${s.counts.printful}</p>`;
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
        return notes + head + `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px">${cards}</div>`;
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
                    Colors: ${list(s.colors, 20)}<br>Sizes: ${list(s.sizes)}
                </div>`).join("") +
                (d.moreShops ? `<div style="opacity:.75">+${d.moreShops} more print shops</div>` : "") +
                `<div style="opacity:.75">${this.esc(d.costNote)}</div>`;
        }
        return `<div style="font-size:12px;display:flex;flex-direction:column;gap:4px">${body}</div>`;
    },

    async search(query, source) {
        const s = this.state;
        s.query = String(query || "").trim();
        s.source = source || "both";
        if (!s.query) return;
        s.loading = true; s.error = ""; s.open = {};
        this.draw();
        try {
            const res = await fetch(`/api/catalog?q=${encodeURIComponent(s.query)}&source=${s.source}&limit=60`);
            const data = await res.json();
            if (!data.success) throw new Error(data.message || "Search failed.");
            s.results = data.results; s.counts = data.counts; s.notes = data.notes || [];
        } catch (e) {
            s.error = "Search failed: " + e.message; s.results = []; s.counts = null;
        }
        s.loading = false;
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
        const catalog = {
            source, id: r.id, name: r.name, brand: r.brand, model: r.model, image: r.image,
            cost: (details && details.cost) || null,
            colors: details ? (details.colors || [...new Set((details.printShops || []).flatMap(s => s.colors))]) : (r.colors || []),
            printShops: details && details.printShops ? details.printShops.map(s => ({ id: s.id, name: s.name, location: s.location })) : undefined
        };
        Queue.add({
            product: `${r.name} (${label} #${r.id})`,
            supplier: label,
            pillar: "TRAIN",
            averageCost: details && details.cost ? details.cost.toFixed(2) : null,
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
