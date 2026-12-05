/** The trigger legend in the panel: groups by category, entries by label, each with a checkbox,
 *  a colour swatch, a count and a focus button. Visibility of a trigger = "Show trigger boxes"
 *  checked, its entry checked, and the filter text matching it. */
import type { LevelTrigger } from "./levelFormat.ts";
import { entriesShown, legend, matches, type LegendGroup, type TriggerScene } from "./triggerScene.ts";

export interface LegendCallbacks {
  changed(): void;                    // visibility changed: draw again
  focus(triggers: number[]): void;    // the focus button of an entry or group was pressed
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function hex(colour: number): string {
  return `#${colour.toString(16).padStart(6, "0")}`;
}

export class Legend {
  private scene: TriggerScene | null = null;
  private groups: LegendGroup[] = [];
  private readonly checked = new Map<string, boolean>(); // "category\nlabel" -> checked
  private readonly open = new Set<string>();             // expanded categories
  private filter = "";
  private enabled = true;
  private readonly container: HTMLElement;
  private readonly callbacks: LegendCallbacks;

  constructor(container: HTMLElement, callbacks: LegendCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
  }

  /** Show the legend of a new level. Choices made for a category or label carry over. */
  setScene(scene: TriggerScene | null): void {
    this.scene = scene;
    this.groups = scene ? legend(scene.triggers) : [];
    this.render();
    this.apply();
  }

  setFilter(text: string): void {
    this.filter = text;
    this.render();
    this.apply();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.apply();
  }

  /** Check or uncheck every entry the filter shows; the entries it hides keep their state. */
  setAll(checked: boolean): void {
    for (const { category, label } of entriesShown(this.groups, this.scene?.triggers ?? [], this.filter)) {
      this.checked.set(this.key(category, label), checked);
    }
    this.render();
    this.apply();
  }

  expandAll(expand: boolean): void {
    this.open.clear();
    if (expand) for (const group of this.groups) this.open.add(group.category);
    this.render();
  }

  private key(category: string, label: string): string {
    return `${category}\n${label}`;
  }

  private isChecked(category: string, label: string): boolean {
    return this.checked.get(this.key(category, label)) ?? true;
  }

  private shown(indices: number[]): number[] {
    const triggers = this.scene?.triggers ?? [];
    return indices.filter((index) => matches(triggers[index] as LevelTrigger, this.filter));
  }

  /** Push the effective visibility of every trigger to the scene. */
  private apply(): void {
    const scene = this.scene;
    if (!scene) return;
    for (const group of this.groups) {
      for (const entry of group.entries) {
        const on = this.enabled && this.isChecked(group.category, entry.label);
        for (const index of entry.triggers) scene.setVisible(index, on && matches(scene.triggers[index], this.filter));
      }
    }
    this.callbacks.changed();
  }

  private render(): void {
    const scene = this.scene;
    this.container.replaceChildren();
    if (!scene || this.groups.length === 0) {
      this.container.append(element("div", "legend-row", scene ? "No trigger boxes in this level." : ""));
      return;
    }
    for (const group of this.groups) {
      const visibleEntries = group.entries.filter((entry) => this.shown(entry.triggers).length > 0);
      if (visibleEntries.length === 0) continue;
      const wrapper = element("div", "legend-group");
      const row = element("div", "legend-row");
      const box = element("input");
      box.type = "checkbox";
      const states = visibleEntries.map((entry) => this.isChecked(group.category, entry.label));
      box.checked = states.every(Boolean);
      box.indeterminate = !box.checked && states.some(Boolean);
      box.addEventListener("change", () => {
        for (const entry of visibleEntries) this.checked.set(this.key(group.category, entry.label), box.checked);
        this.render();
        this.apply();
      });
      const isOpen = this.open.has(group.category) || this.filter.trim() !== "";
      const twisty = element("button", "twisty", isOpen ? "▾" : "▸");
      twisty.type = "button";
      twisty.title = isOpen ? "Collapse" : "Expand";
      twisty.addEventListener("click", () => {
        if (this.open.has(group.category)) this.open.delete(group.category);
        else this.open.add(group.category);
        this.render();
      });
      const shownCount = visibleEntries.reduce((sum, entry) => sum + this.shown(entry.triggers).length, 0);
      const name = element("span", "name", `${group.category} (${shownCount})`);
      const focus = element("button", "focus", "⌖");
      focus.type = "button";
      focus.title = "Show all of these";
      focus.addEventListener("click", () => this.callbacks.focus(visibleEntries.flatMap((entry) => this.shown(entry.triggers))));
      row.append(box, twisty, name, focus);
      wrapper.append(row);
      if (isOpen) {
        const list = element("div", "legend-entries");
        for (const entry of visibleEntries) list.append(this.entryRow(group.category, entry.label, this.shown(entry.triggers)));
        wrapper.append(list);
      }
      this.container.append(wrapper);
    }
  }

  private entryRow(category: string, label: string, indices: number[]): HTMLElement {
    const scene = this.scene!;
    const row = element("div", "legend-row");
    const box = element("input");
    box.type = "checkbox";
    box.checked = this.isChecked(category, label);
    box.addEventListener("change", () => {
      this.checked.set(this.key(category, label), box.checked);
      this.render();
      this.apply();
    });
    const swatch = element("span", "swatch");
    swatch.style.background = hex(scene.colour(indices[0]));
    const name = element("span", "name", indices.length > 1 ? `${label} (${indices.length})` : label);
    name.title = label;
    const focus = element("button", "focus", "⌖");
    focus.type = "button";
    focus.title = "Go to";
    focus.addEventListener("click", () => this.callbacks.focus(indices));
    row.append(box, swatch, name, focus);
    return row;
  }
}
