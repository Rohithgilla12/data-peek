import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import DatabasePage from "../page";
import { observers, setReducedMotion } from "../../../../../vitest.setup";

const MOTION_DIR = resolve(
  __dirname,
  "..",
  "..",
  "..",
  "..",
  "..",
  "public",
  "motion",
);

describe("DatabasePage", () => {
  beforeEach(() => {
    observers.length = 0;
    setReducedMotion(false);
  });

  it("renders the ClickHouse motion loop on /databases/clickhouse", async () => {
    const ui = await DatabasePage({
      params: Promise.resolve({ database: "clickhouse" }),
    });
    render(ui);

    const video = screen.getByTestId("clickhouse-video") as HTMLVideoElement;
    expect(video).toBeInTheDocument();
    expect(video).toHaveAttribute("poster", "/motion/clickhouse-poster.webp");
    expect(video).toHaveAttribute("width", "1920");
    expect(video).toHaveAttribute("height", "1200");

    const label = video.getAttribute("aria-label") ?? "";
    expect(label.trim().length).toBeGreaterThan(0);

    const sources = Array.from(video.querySelectorAll("source")).map((s) => [
      s.getAttribute("src"),
      s.getAttribute("type"),
    ]);
    expect(sources).toEqual([
      ["/motion/clickhouse.webm", "video/webm"],
      ["/motion/clickhouse.mp4", "video/mp4"],
    ]);
  });

  it("does not render a motion loop for databases without one configured", async () => {
    const ui = await DatabasePage({
      params: Promise.resolve({ database: "postgresql" }),
    });
    const { container } = render(ui);

    expect(container.querySelector('[data-testid$="-video"]')).toBeNull();
  });

  it("has all committed ClickHouse motion assets on disk", () => {
    const expectedFiles = [
      "clickhouse.mp4",
      "clickhouse.webm",
      "clickhouse.webp",
      "clickhouse-poster.webp",
    ];
    for (const file of expectedFiles) {
      const fullPath = resolve(MOTION_DIR, file);
      expect(existsSync(fullPath), `missing motion asset: ${fullPath}`).toBe(
        true,
      );
    }
  });
});
