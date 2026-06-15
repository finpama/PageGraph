import { App, PluginSettingTab, Setting } from "obsidian";
import type PageRankGraphPlugin from "./main";

// ─── Settings Interface ────────────────────────────────────────────────────────

export interface PageRankGraphSettings {
	// PageRank algorithm
	dampingFactor: number;
	iterations: number;

	// Node appearance
	nodeMinRadius: number;
	nodeMaxRadius: number;
	colorLow: string;
	colorHigh: string;

	// Labels
	showLabels: boolean;
	labelMinRank: number;

	// Canvas appearance
	backgroundColor: string;
	linkColor: string;
	labelColor: string;

	// Simulation forces (persisted so the overlay sliders survive reload)
	chargeStrength: number;
	linkStrength: number;
	linkDistance: number;
	centerStrength: number;
	collideRadius: number;
	animationAlpha: number;
	// isolatedStrength: number;
}

// ─── Defaults ─────────────────────────────────────────────────────────────────

export const DEFAULT_SETTINGS: PageRankGraphSettings = {
	dampingFactor: 0.85,
	iterations: 50,

	nodeMinRadius: 4,
	nodeMaxRadius: 28,
	colorLow: "#564aff",
	colorHigh: "#ff353f",

	showLabels: true,
	labelMinRank: 0.3,

	backgroundColor: "#1e1e1e",
	linkColor: "#808080",
	labelColor: "#cccccc",

	chargeStrength: -300,
	linkStrength: 0.4,
	linkDistance: 80,
	centerStrength: 0.05,
	collideRadius: 6,
	animationAlpha: 0.3,
	// isolatedStrength: 0.02
};

// ─── Settings Tab ─────────────────────────────────────────────────────────────

export class PageRankSettingTab extends PluginSettingTab {
	plugin: PageRankGraphPlugin;

	constructor(app: App, plugin: PageRankGraphPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		const s = this.plugin.settings;
		containerEl.empty();

		containerEl.createEl("h2", { text: "PageRank Graph View" });

		// ── PageRank ──────────────────────────────────────────────────────────

		containerEl.createEl("h3", { text: "Algoritmo PageRank" });

		new Setting(containerEl)
			.setName("Fator de amortecimento")
			.setDesc(
				"Damping factor (0–1). Probabilidade de seguir um link em vez de saltar aleatoriamente. Padrão: 0.85."
			)
			.addSlider((sl) =>
				sl
					.setLimits(0.5, 0.99, 0.01)
					.setValue(s.dampingFactor)
					.setDynamicTooltip()
					.onChange(async (v) => {
						this.plugin.settings.dampingFactor = v;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Iterações")
			.setDesc("Número de iterações do algoritmo. Mais iterações = maior precisão, mais lento.")
			.addSlider((sl) =>
				sl
					.setLimits(10, 200, 5)
					.setValue(s.iterations)
					.setDynamicTooltip()
					.onChange(async (v) => {
						this.plugin.settings.iterations = v;
						await this.plugin.saveSettings();
					})
			);

		// ── Nodes ─────────────────────────────────────────────────────────────

		containerEl.createEl("h3", { text: "Tamanho dos nós" });

		new Setting(containerEl)
			.setName("Raio mínimo (px)")
			.setDesc("Tamanho do menor nó (rank mais baixo).")
			.addSlider((sl) =>
				sl
					.setLimits(2, 20, 1)
					.setValue(s.nodeMinRadius)
					.setDynamicTooltip()
					.onChange(async (v) => {
						this.plugin.settings.nodeMinRadius = v;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Raio máximo (px)")
			.setDesc("Tamanho do maior nó (rank mais alto).")
			.addSlider((sl) =>
				sl
					.setLimits(8, 80, 1)
					.setValue(s.nodeMaxRadius)
					.setDynamicTooltip()
					.onChange(async (v) => {
						this.plugin.settings.nodeMaxRadius = v;
						await this.plugin.saveSettings();
					})
			);

		// ── Cores ─────────────────────────────────────────────────────────────

		containerEl.createEl("h3", { text: "Cores" });

		new Setting(containerEl)
			.setName("Cor — rank baixo")
			.setDesc("Cor dos nós com PageRank mais baixo.")
			.addColorPicker((cp) =>
				cp.setValue(s.colorLow).onChange(async (v) => {
					this.plugin.settings.colorLow = v;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName("Cor — rank alto")
			.setDesc("Cor dos nós com PageRank mais alto.")
			.addColorPicker((cp) =>
				cp.setValue(s.colorHigh).onChange(async (v) => {
					this.plugin.settings.colorHigh = v;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName("Cor de fundo")
			.addColorPicker((cp) =>
				cp.setValue(s.backgroundColor).onChange(async (v) => {
					this.plugin.settings.backgroundColor = v;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName("Cor dos links")
			.addColorPicker((cp) =>
				cp.setValue(s.linkColor).onChange(async (v) => {
					this.plugin.settings.linkColor = v;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName("Cor dos rótulos")
			.addColorPicker((cp) =>
				cp.setValue(s.labelColor).onChange(async (v) => {
					this.plugin.settings.labelColor = v;
					await this.plugin.saveSettings();
				})
			);

		// ── Labels ────────────────────────────────────────────────────────────

		containerEl.createEl("h3", { text: "Rótulos" });

		new Setting(containerEl)
			.setName("Mostrar rótulos")
			.setDesc("Exibe o nome das notas abaixo dos nós.")
			.addToggle((t) =>
				t.setValue(s.showLabels).onChange(async (v) => {
					this.plugin.settings.showLabels = v;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName("Rank mínimo para rótulo")
			.setDesc(
				"Só exibe rótulo para notas com rank normalizado acima deste valor (0 = todas, 1 = nenhuma)."
			)
			.addSlider((sl) =>
				sl
					.setLimits(0, 1, 0.05)
					.setValue(s.labelMinRank)
					.setDynamicTooltip()
					.onChange(async (v) => {
						this.plugin.settings.labelMinRank = v;
						await this.plugin.saveSettings();
					})
			);

		// ── Simulação ─────────────────────────────────────────────────────────

		containerEl.createEl("h3", { text: "Forças da simulação (padrões)" });
		containerEl.createEl("p", {
			text: "Estes valores são os padrões ao abrir a view. Podem ser ajustados em tempo real pelo painel flutuante dentro do grafo.",
		}).style.cssText = "font-size:12px;color:var(--text-muted);margin-bottom:8px;";

		const forceSlider = (
			name: string,
			desc: string,
			key: keyof PageRankGraphSettings,
			min: number,
			max: number,
			step: number
		) =>
			new Setting(containerEl)
				.setName(name)
				.setDesc(desc)
				.addSlider((sl) =>
					sl
						.setLimits(min, max, step)
						.setValue(s[key] as number)
						.setDynamicTooltip()
						.onChange(async (v) => {
							(this.plugin.settings[key] as number) = v;
							await this.plugin.saveSettings();
						})
				);

		forceSlider(
			"Repulsão (charge)",
			"Força de afastamento entre nós. Valores mais negativos = mais espaço.",
			"chargeStrength",
			-1500,
			-10,
			10
		);
		forceSlider(
			"Intensidade dos links",
			"Força de atração entre nós conectados (0–1).",
			"linkStrength",
			0.01,
			1,
			0.01
		);
		forceSlider(
			"Distância dos links (px)",
			"Distância de repouso entre nós conectados.",
			"linkDistance",
			20,
			400,
			5
		);
		forceSlider(
			"Força centrípeta",
			"Atração em direção ao centro do canvas (0–1).",
			"centerStrength",
			0.01,
			1,
			0.01
		);
		forceSlider(
			"Raio de colisão (px)",
			"Padding extra ao redor de cada nó para evitar sobreposição.",
			"collideRadius",
			0,
			60,
			1
		);
		forceSlider(
			"Alpha de reinício",
			"Energia inicial ao atualizar forças em tempo real (0.05–1).",
			"animationAlpha",
			0.05,
			1,
			0.05
		);
	}
}
