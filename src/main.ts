import { App, ItemView, Notice, Plugin, TFile, WorkspaceLeaf } from "obsidian";
import { DEFAULT_SETTINGS, PageRankGraphSettings, PageRankSettingTab } from "./settings";

// ─── Types ────────────────────────────────────────────────────────────────────

interface GraphNode {
	id: string;
	path: string;
	rank: number;
	radius: number;
	color: string;
	// d3 simulation injects these at runtime
	x?: number;
	y?: number;
	fx?: number | null;
	fy?: number | null;
}

interface GraphEdge {
	source: string | GraphNode;
	target: string | GraphNode;
}

// Minimal d3 type stubs — the real types arrive via the CDN bundle at runtime.
// Using `any` for the simulation/selection objects avoids installing @types/d3
// as a dev dependency just for type declarations that aren't shipped.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type D3 = any;

// ─── Constants ────────────────────────────────────────────────────────────────

export const VIEW_TYPE = "pagerank-graph-view";
const D3_CDN = "https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js";

// ─── PageRank ─────────────────────────────────────────────────────────────────

function computePageRank(
	nodeIds: string[],
	edges: { source: string; target: string }[],
	damping: number,
	iterations: number
): Map<string, number> {
	const n = nodeIds.length;
	if (n === 0) return new Map();

	const rank = new Map<string, number>(nodeIds.map((id) => [id, 1 / n]));
	const outDeg = new Map<string, number>(nodeIds.map((id) => [id, 0]));

	for (const e of edges) {
		if (outDeg.has(e.source)) {
			outDeg.set(e.source, (outDeg.get(e.source) ?? 0) + 1);
		}
	}

	for (let iter = 0; iter < iterations; iter++) {
		const next = new Map<string, number>(
			nodeIds.map((id) => [id, (1 - damping) / n])
		);
		for (const e of edges) {
			if (!rank.has(e.source) || !rank.has(e.target)) continue;
			const contrib =
				(damping * (rank.get(e.source) ?? 0)) /
				Math.max(outDeg.get(e.source) ?? 1, 1);
			next.set(e.target, (next.get(e.target) ?? 0) + contrib);
		}
		next.forEach((v, k) => rank.set(k, v));
	}

	// Normalise to [0, 1]
	const vals = [...rank.values()];
	const min = Math.min(...vals);
	const max = Math.max(...vals);
	const range = max - min || 1;
	rank.forEach((v, k) => rank.set(k, (v - min) / range));

	return rank;
}

// ─── d3 loader ────────────────────────────────────────────────────────────────

function loadD3(): Promise<D3> {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	if ((window as any).d3) return Promise.resolve((window as any).d3);
	return new Promise((resolve, reject) => {
		const script = document.createElement("script");
		script.src = D3_CDN;
		script.onload = () => resolve((window as any).d3); // eslint-disable-line @typescript-eslint/no-explicit-any
		script.onerror = () =>
			reject(new Error("Falha ao carregar d3 do CDN. Verifique sua conexão com a internet."));
		document.head.appendChild(script);
	});
}

// ─── Graph View ───────────────────────────────────────────────────────────────

class PageRankGraphView extends ItemView {
	private plugin: PageRankGraphPlugin;
	private d3: D3 | null = null;
	private simulation: D3 | null = null;
	private svgEl!: SVGSVGElement;
	private svg: D3 = null;
	private gLinks: D3 = null;
	private gNodes: D3 = null;
	private gLabels: D3 = null;
	private statsEl: HTMLElement | null = null;
	private resizeObserver: ResizeObserver | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: PageRankGraphPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return "PageRank Graph";
	}

	getIcon(): string {
		return "git-fork";
	}

	async onOpen(): Promise<void> {
		const container = this.containerEl.children[1] as HTMLElement;
		container.empty();
		container.style.padding = "0";
		container.style.overflow = "hidden";
		container.style.position = "relative";

		// Loading placeholder
		const loading = container.createEl("div", {
			text: "⏳ Carregando d3 e calculando PageRank…",
		});
		loading.style.cssText = "color:var(--text-muted);padding:2rem;font-size:14px;";

		try {
			this.d3 = await loadD3();
		} catch (err) {
			loading.setText("❌ " + (err as Error).message);
			return;
		}
		loading.remove();

		this.buildSVG(container);
		this.buildControlPanel(container);
		this.render();

		// Re-render whenever links change
		this.registerEvent(
			this.app.metadataCache.on("resolved", () => this.render())
		);

		// Responsive: re-centre on resize
		this.resizeObserver = new ResizeObserver(() => this.onResize());
		this.resizeObserver.observe(container);
	}

	async onClose(): Promise<void> {
		this.simulation?.stop();
		this.resizeObserver?.disconnect();
	}

	// ── SVG skeleton ───────────────────────────────────────────────────────────

	private buildSVG(container: HTMLElement): void {
		const d3 = this.d3;
		const s = this.plugin.settings;

		this.svgEl = container.createSvg("svg");
		this.svgEl.style.cssText = `width:100%;height:100%;display:block;background:${s.backgroundColor};`;

		this.svg = d3.select(this.svgEl);

		// Arrowhead marker
		const defs = this.svg.append("defs");
		defs
			.append("marker")
			.attr("id", "prg-arrow")
			.attr("viewBox", "0 -5 10 10")
			.attr("refX", 60)
			.attr("refY", 0)
			.attr("markerWidth", 6)
			.attr("markerHeight", 6)
			.attr("orient", "auto")
			.append("path")
			.attr("d", "M0,-5L10,0L0,5")
			.attr("fill", s.linkColor);

		// Layer groups (order = z-index)
		this.gLinks = this.svg.append("g").attr("class", "prg-links");
		this.gNodes = this.svg.append("g").attr("class", "prg-nodes");
		this.gLabels = this.svg.append("g").attr("class", "prg-labels");

		// Zoom + pan
		const zoom = d3
			.zoom()
			.scaleExtent([0.05, 12])
			.on("zoom", (event: D3) => {
				this.gLinks.attr("transform", event.transform);
				this.gNodes.attr("transform", event.transform);
				this.gLabels.attr("transform", event.transform);
			});
		this.svg.call(zoom);
	}

	// ── Floating control panel ─────────────────────────────────────────────────

	private buildControlPanel(container: HTMLElement): void {
		const s = this.plugin.settings;

		const panel = container.createEl("div");
		panel.style.cssText = `
			position:absolute;top:8px;right:8px;
			background:rgba(30,30,46,0.93);
			border:1px solid #383860;border-radius:8px;
			padding:10px 14px;min-width:230px;
			font-size:12px;color:#ccc;z-index:10;
			backdrop-filter:blur(6px);
		`;

		const title = panel.createEl("div", { text: "⚙ Forças da Simulação" });
		title.style.cssText =
			"font-weight:600;font-size:13px;margin-bottom:8px;color:#fff;cursor:pointer;user-select:none;";

		const body = panel.createEl("div");
		let collapsed = false;
		title.onclick = () => {
			collapsed = !collapsed;
			body.style.display = collapsed ? "none" : "block";
		};

		const addSlider = (
			label: string,
			key: keyof PageRankGraphSettings,
			min: number,
			max: number,
			step: number
		) => {
			const row = body.createEl("div");
			row.style.cssText =
				"display:flex;align-items:center;gap:6px;margin:4px 0;";

			const lbl = row.createEl("span", { text: label });
			lbl.style.cssText = "width:126px;flex-shrink:0;";

			const val = row.createEl("span", { text: String(s[key]) });
			val.style.cssText = "width:44px;text-align:right;color:#adf;font-variant-numeric:tabular-nums;";

			const inp = row.createEl("input") as HTMLInputElement;
			inp.type = "range";
			inp.min = String(min);
			inp.max = String(max);
			inp.step = String(step);
			inp.value = String(s[key]);
			inp.style.cssText = "flex:1;accent-color:#4a9eff;";

			inp.oninput = () => {
				const num = parseFloat(inp.value);
				(this.plugin.settings[key] as number) = num;
				val.textContent = inp.value;
				this.applyForces();
			};
		};

		addSlider("Repulsão", "chargeStrength", -1500, -10, 10);
		addSlider("Atração com link", "linkStrength", 0.01, 1, 0.01);
		//addSlider("Atração sem link", "isolatedStrength", 0, 0.2, 0.005);
		addSlider("Dist. link (px)", "linkDistance", 20, 400, 5);
		addSlider("Centrípeta", "centerStrength", 0.01, 1, 0.01);
		addSlider("Colisão r (px)", "collideRadius", 0, 80, 1);
		addSlider("Alpha restart", "animationAlpha", 0.05, 1, 0.05);

		// Recalculate button
		const btn = body.createEl("button", { text: "↻ Recalcular" });
		btn.style.cssText = `
			margin-top:8px;width:100%;padding:5px;
			background:#2a2a4a;color:#ccc;
			cursor:pointer;font-size:11px;
		`;
		btn.onclick = () => this.render();

		// Stats line
		this.statsEl = body.createEl("div");
		this.statsEl.style.cssText =
			"margin-top:6px;color:#666;font-size:10px;text-align:right;";
	}

	// ── Data extraction ────────────────────────────────────────────────────────

	private buildGraph(): {
		nodes: GraphNode[];
		edges: { source: string; target: string }[];
	} {
		const files = this.app.vault.getMarkdownFiles();
		const nodeMap = new Map<string, GraphNode>();
		const edges: { source: string; target: string }[] = [];

		for (const f of files) {
			nodeMap.set(f.basename, {
				id: f.basename,
				path: f.path,
				rank: 0,
				radius: 4,
				color: "#4a9eff",
			});
		}

		for (const file of files) {
			const cache = this.app.metadataCache.getFileCache(file);
			if (!cache?.links) continue;
			for (const link of cache.links) {
				const target = link.link.split("#")[0].split("|")[0].trim();
				if (nodeMap.has(target) && target !== file.basename) {
					edges.push({ source: file.basename, target });
				}
			}
		}

		return { nodes: [...nodeMap.values()], edges };
	}

	// ── Main render ───────────────────────────────────────────────────────────

	private render(): void {
		if (!this.d3) return;
		const d3 = this.d3;
		const s = this.plugin.settings;

		const { nodes, edges } = this.buildGraph();
		const rank = computePageRank(
			nodes.map((n) => n.id),
			edges,
			s.dampingFactor,
			s.iterations
		);

		if (this.statsEl) {
			this.statsEl.textContent = `${nodes.length} notas · ${edges.length} links`;
		}

		const w = this.svgEl.clientWidth || 800;
		const h = this.svgEl.clientHeight || 600;

		// Scales
		const colorScale = d3
			.scaleLinear<string>()
			.domain([0, 1])
			.range([s.colorLow, s.colorHigh]);

		const radiusOf = (id: string): number => {
			const r = rank.get(id) ?? 0;
			return s.nodeMinRadius + r * (s.nodeMaxRadius - s.nodeMinRadius);
		};

		// Enrich nodes
		nodes.forEach((n) => {
			n.rank = rank.get(n.id) ?? 0;
			n.radius = radiusOf(n.id);
			n.color = colorScale(n.rank) as string;
		});

		// Stop previous simulation
		this.simulation?.stop();

		// Clear layers
		this.gLinks.selectAll("*").remove();
		this.gNodes.selectAll("*").remove();
		this.gLabels.selectAll("*").remove();

		// ── Links ──────────────────────────────────────────────────────────────

		const link = this.gLinks
			.selectAll("line")
			.data(edges)
			.join("line")
			.attr("stroke", s.linkColor)
			.attr("stroke-width", 1)
			.attr("stroke-opacity", 0.55)
			.attr("marker-end", "url(#prg-arrow)");

		// ── Nodes ──────────────────────────────────────────────────────────────

		const node = this.gNodes
			.selectAll<SVGCircleElement, GraphNode>("circle")
			.data(nodes, (d: GraphNode) => d.id)
			.join("circle")
			.attr("r", (d: GraphNode) => d.radius)
			.attr("fill", (d: GraphNode) => d.color)
			.attr("stroke", "#ffffff1a")
			.attr("stroke-width", 1)
			.style("cursor", "pointer")
			.call(
				d3
					.drag<SVGCircleElement, GraphNode>()
					.on("start", (event: D3, d: GraphNode) => {
						if (!event.active)
							this.simulation.alphaTarget(0.3).restart();
						d.fx = d.x;
						d.fy = d.y;
					})
					.on("drag", (event: D3, d: GraphNode) => {
						d.fx = event.x;
						d.fy = event.y;
					})
					.on("end", (event: D3, d: GraphNode) => {
						if (!event.active) this.simulation.alphaTarget(0);
						d.fx = null;
						d.fy = null;
					})
			)
			.on("click", (_event: MouseEvent, d: GraphNode) => {
				const file = this.app.vault.getAbstractFileByPath(d.path);
				if (file instanceof TFile) {
					this.app.workspace.openLinkText(d.id, d.path, false);
				}
			})
			.on("mouseover", function (this: SVGCircleElement, _e: MouseEvent, d: GraphNode) {
				d3.select(this)
					.transition()
					.duration(120)
					.attr("r", d.radius * 1.2)
					.attr("stroke", "#ffffffbb")
					.attr("stroke-width", 2);
			})
			.on("mouseout", function (this: SVGCircleElement, _e: MouseEvent, d: GraphNode) {
				d3.select(this)
					.transition()
					.duration(120)
					.attr("r", d.radius)
					.attr("stroke", "#ffffff1a")
					.attr("stroke-width", 1);
			});

		// Tooltip
		node
			.append("title")
			.text(
				(d: GraphNode) =>
					`${d.id}\nPageRank: ${(d.rank * 100).toFixed(1)}%`
			);

		// ── Labels ─────────────────────────────────────────────────────────────

		const visibleNodes = s.showLabels
			? nodes.filter((n) => n.rank >= s.labelMinRank)
			: [];

		this.gLabels
			.selectAll("text")
			.data(visibleNodes, (d: GraphNode) => d.id)
			.join("text")
			.text((d: GraphNode) => d.id)
			.attr("font-size", (d: GraphNode) => Math.max(9, 8 + d.rank * 6))
			.attr("fill", s.labelColor)
			.attr("text-anchor", "middle")
			.attr("dy", (d: GraphNode) => d.radius + 11)
			.style("pointer-events", "none")
			.style("user-select", "none");

		// ── Simulation ─────────────────────────────────────────────────────────

		this.simulation = d3
			.forceSimulation<GraphNode>(nodes)
			.force(
				"link",
				d3
					.forceLink<GraphNode, GraphEdge>(edges)
					.id((d: GraphNode) => d.id)
					.strength(s.linkStrength)
					.distance(s.linkDistance)
			)
			.force("charge", d3.forceManyBody().strength(s.chargeStrength))
			.force(
				"center",
				d3.forceCenter(w / 2, h / 2).strength(s.centerStrength)
			)
			.force(
				"collide",
				d3
					.forceCollide<GraphNode>()
					.radius((d: GraphNode) => d.radius + s.collideRadius)
			)
			.alpha(s.animationAlpha)
			.on("tick", () => {
				link
					.attr("x1", (d: D3) => (d.source as GraphNode).x ?? 0)
					.attr("y1", (d: D3) => (d.source as GraphNode).y ?? 0)
					.attr("x2", (d: D3) => (d.target as GraphNode).x ?? 0)
					.attr("y2", (d: D3) => (d.target as GraphNode).y ?? 0);

				node
					.attr("cx", (d: GraphNode) => d.x ?? 0)
					.attr("cy", (d: GraphNode) => d.y ?? 0);

				this.gLabels
					.selectAll("text")
					.attr("x", (d: GraphNode) => d.x ?? 0)
					.attr("y", (d: GraphNode) => d.y ?? 0);
			});
	}

	// ── Live force update (no full re-render) ──────────────────────────────────

	private applyForces(): void {
		if (!this.simulation || !this.d3) return;
		const d3 = this.d3;
		const s = this.plugin.settings;

		// Atualiza as forças que podem ser recriadas sem perda de estado
		this.simulation
			.force("charge", d3.forceManyBody().strength(s.chargeStrength))
			.force(
				"center",
				d3.forceCenter(
					this.svgEl.clientWidth / 2,
					this.svgEl.clientHeight / 2
				).strength(s.centerStrength)
			);

		// Atualiza forças existentes sem recriar (preserva edges/radii)
		const existingLink = this.simulation.force("link");
		if (existingLink) {
			existingLink.strength(s.linkStrength).distance(s.linkDistance);
		}

		const existingCollide = this.simulation.force("collide");
		if (existingCollide) {
			existingCollide.radius((d: GraphNode) => d.radius + s.collideRadius);
		}

		this.simulation.alpha(s.animationAlpha).restart();
	}

	private onResize(): void {
		if (!this.simulation || !this.d3) return;
		this.simulation
			.force(
				"center",
				this.d3
					.forceCenter(
						this.svgEl.clientWidth / 2,
						this.svgEl.clientHeight / 2
					)
					.strength(this.plugin.settings.centerStrength)
			)
			.alpha(0.1)
			.restart();
	}
}

// ─── Plugin ───────────────────────────────────────────────────────────────────

export default class PageRankGraphPlugin extends Plugin {
	settings!: PageRankGraphSettings;

	async onload(): Promise<void> {
		await this.loadSettings();

		// Register the custom view
		this.registerView(
			VIEW_TYPE,
			(leaf: WorkspaceLeaf) => new PageRankGraphView(leaf, this)
		);

		// Ribbon icon
		this.addRibbonIcon("git-fork", "Abrir PageRank Graph", () => {
			this.activateView();
		});

		// Command palette
		this.addCommand({
			id: "open-pagerank-graph",
			name: "Abrir PageRank Graph View",
			callback: () => this.activateView(),
		});

		// Settings tab
		this.addSettingTab(new PageRankSettingTab(this.app, this));

		new Notice("PageRank Graph carregado ✓");
	}

	onunload(): void {
		this.app.workspace.detachLeavesOfType(VIEW_TYPE);
	}

	async activateView(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE);
		if (existing.length > 0) {
			this.app.workspace.revealLeaf(existing[0]);
			return;
		}
		const leaf = this.app.workspace.getLeaf("tab");
		await leaf.setViewState({ type: VIEW_TYPE, active: true });
		this.app.workspace.revealLeaf(leaf);
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			(await this.loadData()) as Partial<PageRankGraphSettings>
		);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}
