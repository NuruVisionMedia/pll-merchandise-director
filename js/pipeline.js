/*
==========================================
PLL SHARED PRODUCT LIST
The Merchandise Director's queue lives in the same database as PLLCA,
so both apps, your phone and the chat connector see the same products.
It talks to PLLCA's connector (pll-creative-agent.vercel.app/api/mcp)
with your PLLCA connector key, which is kept only in this browser.
==========================================
*/

const Pipeline = {

    storageKey: "pll-md-pllca-key",
    endpoint: "https://pll-creative-agent.vercel.app/api/mcp",
    connected: false,
    lastError: "",

    key() {
        try { return localStorage.getItem(this.storageKey) || ""; } catch (e) { return ""; }
    },

    setKey(value) {
        try {
            if (value) localStorage.setItem(this.storageKey, value.trim());
            else localStorage.removeItem(this.storageKey);
        } catch (e) { /* private mode: key lasts until the page closes */ }
    },

    async call(name, args = {}) {
        const key = this.key();
        if (!key) throw new Error("Not connected to the shared list yet.");
        const res = await fetch(this.endpoint + "?key=" + encodeURIComponent(key), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method: "tools/call", params: { name, arguments: args } })
        });
        if (res.status === 401) {
            this.connected = false;
            throw new Error("The PLLCA key was not accepted. Enter it again.");
        }
        const data = await res.json();
        const result = data && data.result;
        if (!result) throw new Error((data && data.error && data.error.message) || "No answer from PLLCA.");
        if (result.isError) throw new Error(result.content && result.content[0] ? result.content[0].text : "PLLCA error.");
        this.connected = true;
        return result.structuredContent;
    },

    // The bar at the top: shows whether the shared list is connected, and lets you enter the key once.
    renderBar() {
        let bar = document.getElementById("pipelineBar");
        if (!bar) {
            bar = document.createElement("div");
            bar.id = "pipelineBar";
            bar.className = "result-box";
        }
        // Always first on the page, above the dashboard.
        const app = document.getElementById("app");
        if (app.firstElementChild !== bar) app.insertBefore(bar, app.firstChild);
        bar.style.cssText = "max-width:1100px;margin:16px auto;padding:14px 18px;border-radius:12px;background:#1f2a3c;color:#e8edf5";
        if (this.key() && this.connected) {
            bar.innerHTML = `<strong>Shared product list: connected</strong> · the queue is shared with PLLCA. <button id="pipelineForget" type="button">Disconnect this browser</button>`;
            document.getElementById("pipelineForget").onclick = () => { this.setKey(""); this.connected = false; this.renderBar(); };
            return;
        }
        bar.innerHTML = `
            <strong>Shared product list: ${this.key() ? "not connected" : "not set up on this browser"}</strong>
            <p>${this.lastError ? this.lastError + " " : ""}Enter your PLLCA connector key (the same key used for the Claude connector) to share this queue with PLLCA. It is saved only in this browser.</p>
            <input id="pipelineKey" type="password" placeholder="PLLCA connector key" autocomplete="off">
            <button id="pipelineConnect" type="button">Connect</button>`;
        document.getElementById("pipelineConnect").onclick = async () => {
            const v = document.getElementById("pipelineKey").value.trim();
            if (!v) return;
            this.setKey(v);
            await Queue.sync();
            this.renderBar();
            if (typeof Dashboard !== "undefined") Dashboard.render();
        };
    }

};
