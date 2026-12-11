/*
==========================================
PLL EVALUATE STEP (Phase 3)
Scores a queued product before you approve it:
  brand fit, demand, quality (Claude Haiku, about 0.3 cents)
  cost, shipping, card fees, suggested price and margin (plain math)
For Printify products with no exact cost yet, it reads the cost from a hidden,
unpublished Printify draft first (free). It never approves anything by itself.
==========================================
*/

const Evaluate = {

    busy: {},

    esc(s) {
        return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    },

    money(n) { return n === null || n === undefined ? "—" : "$" + Number(n).toFixed(2); },

    buttonHtml(item) {
        const label = this.busy[item.id] ? "Evaluating…" : item.evaluation ? "Re-evaluate" : "Evaluate (≈0.3¢)";
        return `<button class="evaluateQueueItem" data-id="${item.id}" ${this.busy[item.id] ? "disabled" : ""}>${label}</button>`;
    },

    color(v) { return v === null || v === undefined ? "#8892a6" : v >= 75 ? "#59c98a" : v >= 60 ? "#f0c36a" : "#ff8b83"; },

    cardHtml(item) {
        const e = item.evaluation;
        if (this.busy[item.id]) return `<div style="margin-top:8px;opacity:.85">Evaluating… (about 10–20 seconds; longer if it is reading the Printify cost first)</div>`;
        if (item.evaluationError) return `<div style="margin-top:8px;color:#ff8b83">Evaluate: ${this.esc(item.evaluationError)}</div>`;
        if (!e) return "";
        const m = e.money || {};
        const bar = (label, v, why) => `
            <div style="display:flex;gap:8px;align-items:baseline">
                <span style="width:92px;opacity:.8">${label}</span>
                <b style="width:40px;color:${this.color(v)}">${v === null || v === undefined ? "—" : v}</b>
                <span style="opacity:.8;flex:1">${this.esc(why || "")}</span>
            </div>`;
        const sizes = e.costRange && e.costRange.bySize && e.costRange.bySize.length
            ? `<div style="opacity:.75">By size: ${e.costRange.bySize.map(x => `${this.esc(x.size)} ${this.money(x.max)}`).join(", ")}</div>` : "";
        return `
        <div style="margin-top:10px;background:#0f1724;border-radius:10px;padding:10px 12px;font-size:13px;line-height:1.45">
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
                <span style="font-size:22px;font-weight:800;color:${this.color(e.overall)}">${e.overall}</span>
                <b style="color:${this.color(e.overall)}">${this.esc(e.verdict)}</b>
                ${e.pillar ? `<span style="opacity:.8">· Pillar: ${this.esc(e.pillar)}</span>` : ""}
                <span style="opacity:.6">· ${new Date(e.at).toLocaleDateString()}</span>
            </div>
            <div style="margin:4px 0 8px">${this.esc(e.summary)}</div>
            ${bar("Brand fit", e.scores.brandFit, e.why.brandFit)}
            ${bar("Demand", e.scores.demand, e.why.demand)}
            ${bar("Profit", e.scores.profit, m.marginAtMarket !== null && m.marginAtMarket !== undefined ? `${m.marginAtMarket}% margin at a typical market price` : "Needs a cost to judge")}
            ${bar("Quality", e.scores.quality, e.why.quality)}
            <div style="border-top:1px solid #2b3a52;margin-top:8px;padding-top:8px">
                <div><b>Cost:</b> ${this.money(m.cost)} <span style="opacity:.7">(${this.esc(m.costKind)})</span>${m.shipping !== null && m.shipping !== undefined ? ` · <b>Shipping:</b> ${this.money(m.shipping)} <span style="opacity:.7">(${this.esc(m.shippingKind)})</span>` : ""}</div>
                ${m.costNote ? `<div style="opacity:.75">${this.esc(m.costNote)}</div>` : ""}
                ${sizes}
                <div><b>Market price:</b> ${m.marketLow ? `${this.money(m.marketLow)}–${this.money(m.marketHigh)}` : "—"} <span style="opacity:.7">(Claude's estimate for similar branded products)</span></div>
                ${this.priceTable(m)}
            </div>
            ${e.pros.length ? `<div style="margin-top:6px"><b style="color:#59c98a">Pros:</b> ${e.pros.map(x => this.esc(x)).join(" · ")}</div>` : ""}
            ${e.risks.length ? `<div><b style="color:#ff8b83">Risks:</b> ${e.risks.map(x => this.esc(x)).join(" · ")}</div>` : ""}
            ${e.designIdea ? `<div><b style="color:#f0c36a">Design idea:</b> ${this.esc(e.designIdea)}</div>` : ""}
            <div style="opacity:.6;margin-top:6px">Advice only. You still decide with Approve or Reject.</div>
        </div>`;
    },

    // Margin at two prices side by side: the lowest price that still hits the target margin, and the typical market price.
    priceTable(m) {
        if (!m.suggestedPrice) return "";
        m = this.fillMargins(m);
        const pct = v => v === null || v === undefined ? "—" : v + "%";
        const free = (p, mg) => p === null || p === undefined ? "—" : `${this.money(p)} (${pct(mg)})`;
        const cell = "padding:3px 8px;border-top:1px solid #2b3a52;text-align:left";
        const row = (label, price, profit, margin, fp, fm) => `<tr>
            <td style="${cell}">${label}</td><td style="${cell}"><b>${this.money(price)}</b></td>
            <td style="${cell}">${this.money(profit)}</td><td style="${cell}"><b>${pct(margin)}</b></td><td style="${cell}">${free(fp, fm)}</td></tr>`;
        return `
            <table style="border-collapse:collapse;margin-top:6px;width:100%;font-size:13px">
                <tr style="opacity:.75"><th style="${cell};border-top:0"></th><th style="${cell};border-top:0">Price</th><th style="${cell};border-top:0">Profit per sale</th><th style="${cell};border-top:0">Margin</th><th style="${cell};border-top:0">With free shipping</th></tr>
                ${row(`Lowest for ${m.targetMargin}% (floor)`, m.suggestedPrice, m.profit, m.marginAtSuggested, m.profitFreeShip, m.marginAtSuggestedFreeShip)}
                ${m.marketMid ? row("Typical market (middle)", m.marketMid, m.marketProfit, m.marginAtMarket, m.marketProfitFreeShip, m.marginAtMarketFreeShip) : ""}
            </table>
            <div style="opacity:.7;margin-top:4px">Profit is after card fees (about 2.9% + 30¢); the customer pays shipping unless noted. The Profit score uses the typical market price. The floor is the lowest price that still meets your target margin, so price at or above it.</div>`;
    },

    // Older evaluations were saved before the margin table existed: work the missing numbers out from what was saved, so no Re-evaluate is needed.
    fillMargins(m) {
        const out = { ...m };
        const has = v => v !== null && v !== undefined;
        const fee = p => p * 0.029 + 0.30;
        const pct = (p, price) => has(p) && price ? Math.round((p / price) * 100) : null;
        const r2 = v => has(v) ? Math.round(v * 100) / 100 : null;
        if (!has(out.marginAtSuggested)) out.marginAtSuggested = pct(out.profit, out.suggestedPrice);
        if (!has(out.marginAtSuggestedFreeShip)) out.marginAtSuggestedFreeShip = pct(out.profitFreeShip, out.suggestedPrice);
        if (!has(out.marketMid) && has(out.marketLow) && has(out.marketHigh)) out.marketMid = r2((out.marketLow + out.marketHigh) / 2);
        if (has(out.marketMid) && has(out.cost)) {
            if (!has(out.marketProfit)) out.marketProfit = r2(out.marketMid - out.cost - fee(out.marketMid));
            if (!has(out.marginAtMarket)) out.marginAtMarket = pct(out.marketProfit, out.marketMid);
            if (!has(out.marketProfitFreeShip) && has(out.shipping)) out.marketProfitFreeShip = r2(out.marketProfit - out.shipping);
            if (!has(out.marginAtMarketFreeShip)) out.marginAtMarketFreeShip = pct(out.marketProfitFreeShip, out.marketMid);
        }
        return out;
    },

    async run(id) {
        const item = Queue.items.find(x => String(x.id) === String(id));
        if (!item || this.busy[id]) return;
        this.busy[id] = true;
        delete item.evaluationError;
        Dashboard.render();
        try {
            const key = (typeof Pipeline !== "undefined" && Pipeline.key()) || "";
            const settings = (typeof PLL !== "undefined" && PLL.state && PLL.state.settings) || {};
            const res = await fetch("/api/catalog", {
                method: "POST",
                headers: { "Content-Type": "application/json", "x-pllca-key": key },
                body: JSON.stringify({
                    action: "evaluate",
                    targetMargin: Number(settings.defaultTargetMargin) || 50,
                    product: { title: item.product, supplier: item.supplier, averageCost: item.averageCost, catalog: item.catalog || {} }
                })
            });
            const data = await res.json().catch(() => ({}));
            if (!data.success) throw new Error(data.message || "Evaluation failed.");
            const e = data.evaluation;
            item.evaluation = e;
            item.pllScore = e.overall;
            item.recommendation = `${e.verdict} (${e.overall}/100): ${e.summary}`;
            if (e.pillar && (!item.pillar || item.pillar === "TRAIN" && !item.pillarReasoning)) item.pillar = e.pillar;
            if (e.costRange) item.catalog = { ...(item.catalog || {}), costRange: e.costRange, cost: e.costRange.max };
            if (e.money.cost) item.averageCost = Number(e.money.cost).toFixed(2);
            if (e.money.suggestedPrice) {
                item.pricingReport = { ...(item.pricingReport || {}), psychologicalPrice: e.money.suggestedPrice, cost: e.money.cost, margin: e.money.targetMargin };
                item.profitMargin = e.money.targetMargin;
            }
            Queue.save();
            Queue.push(item);
        } catch (err) {
            item.evaluationError = err.message;
        }
        delete this.busy[id];
        Dashboard.render();
    }
};
