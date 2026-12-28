// Lazy queries over the screen, in the Playwright sense: a Locator holds a
// query, not a result, and runs it again against each fresh capture. That is
// what lets an auto-waiting assertion retry until the screen catches up.

import { describeSpec, type StyleSpec } from "./ansi";
import {
  describePattern,
  type Rect,
  type Screen,
  type TextMatch,
  type TextPattern,
} from "./screen";

export interface ScreenSource {
  screen(): Promise<Screen>;
}

export type Query = (screen: Screen) => readonly TextMatch[];

export interface RegionSpec {
  // Negative `top` counts from the bottom of the parent area.
  readonly top?: number;
  readonly left?: number;
  readonly width?: number;
  readonly height?: number;
}

function subRect(parent: Rect, spec: RegionSpec): Rect {
  const rawTop = spec.top ?? 0;
  const top = Math.max(
    0,
    Math.min(parent.height, rawTop < 0 ? parent.height + rawTop : rawTop),
  );
  const left = Math.max(0, Math.min(parent.width, spec.left ?? 0));
  return {
    top: parent.top + top,
    left: parent.left + left,
    height: Math.max(
      0,
      Math.min(parent.height - top, spec.height ?? parent.height - top),
    ),
    width: Math.max(
      0,
      Math.min(parent.width - left, spec.width ?? parent.width - left),
    ),
  };
}

function describeRegion(spec: RegionSpec): string {
  const parts = (["top", "left", "width", "height"] as const)
    .filter((k) => spec[k] !== undefined)
    .map((k) => `${k}: ${String(spec[k])}`);
  return `region({ ${parts.join(", ")} })`;
}

export class Locator {
  constructor(
    readonly source: ScreenSource,
    readonly description: string,
    readonly query: Query,
  ) {}

  static root(source: ScreenSource): Locator {
    return new Locator(source, "screen", (screen) => [
      { ...screen.full, text: screen.text() },
    ]);
  }

  private child(description: string, query: Query): Locator {
    const desc =
      this.description === "screen"
        ? description
        : `${this.description} >> ${description}`;
    return new Locator(this.source, desc, query);
  }

  getByText(pattern: TextPattern): Locator {
    return this.child(`getByText(${describePattern(pattern)})`, (screen) =>
      this.query(screen).flatMap((area) => screen.findText(pattern, area)),
    );
  }

  // Runs of adjacent cells drawn in a style, e.g. the highlighted row:
  // `getByStyle({ bg: "#fab283" })`. Unset fields match anything.
  getByStyle(spec: StyleSpec): Locator {
    return this.child(`getByStyle(${describeSpec(spec)})`, (screen) =>
      this.query(screen).flatMap((area) => screen.findStyle(spec, area)),
    );
  }

  region(spec: RegionSpec): Locator {
    return this.child(describeRegion(spec), (screen) =>
      // A region clamped to nothing (row(99) on a 30-row screen) is no match,
      // so toBeVisible and count() see it as absent.
      this.query(screen).flatMap((area) => {
        const rect = subRect(area, spec);
        if (rect.width === 0 || rect.height === 0) return [];
        return [{ ...rect, text: screen.text(rect) }];
      }),
    );
  }

  row(index: number): Locator {
    const loc = this.region({ top: index, height: 1 });
    return new Locator(
      this.source,
      this.description === "screen"
        ? `row(${index})`
        : `${this.description} >> row(${index})`,
      loc.query,
    );
  }

  nth(index: number): Locator {
    return this.child(`nth(${index})`, (screen) => {
      const all = this.query(screen);
      const pick = all.at(index);
      return pick === undefined ? [] : [pick];
    });
  }

  first(): Locator {
    return this.nth(0);
  }

  last(): Locator {
    return this.nth(-1);
  }

  resolve(screen: Screen): readonly TextMatch[] {
    return this.query(screen);
  }

  textIn(screen: Screen): string {
    return this.resolve(screen)
      .map((m) => m.text)
      .join("\n");
  }

  async count(): Promise<number> {
    return this.resolve(await this.source.screen()).length;
  }

  async text(): Promise<string> {
    return this.textIn(await this.source.screen());
  }

  async isVisible(): Promise<boolean> {
    return (await this.count()) > 0;
  }

  async boundingBox(): Promise<Rect | null> {
    const first = this.resolve(await this.source.screen())[0];
    return first === undefined
      ? null
      : {
          top: first.top,
          left: first.left,
          width: first.width,
          height: first.height,
        };
  }
}
