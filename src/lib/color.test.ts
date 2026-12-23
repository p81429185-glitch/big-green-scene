import { describe, it, expect } from "vitest";
import { brandColorValue, hexToHsv, hsvToHex, parseHex, toHex, withAlpha } from "./color";

describe("color — narzędzia próbnika", () => {
  it("parseHex: #rgb, #rrggbb, bez #, wielkie litery; reszta to null", () => {
    expect(parseHex("#16A34A")).toBe("#16a34a");
    expect(parseHex("16a34a")).toBe("#16a34a");
    expect(parseHex(" #fa0 ")).toBe("#ffaa00");
    for (const bad of ["", "#", "#12", "#1234", "#12345", "#ggg", "red", "#16a34a80", "rgb(1,2,3)"]) {
      expect(parseHex(bad), bad).toBeNull();
    }
  });

  it("toHex: wartości z brand_settings (hex, rgb, rgba) → #rrggbb; śmieci → wartość zapasowa", () => {
    expect(toHex("#FFF")).toBe("#ffffff");
    expect(toHex("rgba(22,163,74,0.8)")).toBe("#16a34a");
    expect(toHex("rgba(0, 0, 0, 0.45)")).toBe("#000000");
    expect(toHex("rgb(255 128 0)")).toBe("#ff8000");
    expect(toHex("url(x)")).toBe("#16a34a");
    expect(toHex(null, "#000000")).toBe("#000000");
  });

  it("withAlpha i brandColorValue: tła przycisków dostają stałą przezroczystość, pozostałe pola zostają jako hex", () => {
    expect(withAlpha("#16a34a", 0.8)).toBe("rgba(22,163,74,0.8)");
    expect(brandColorValue("play_bg_color", "#ff0000")).toBe("rgba(255,0,0,0.8)");
    expect(brandColorValue("skip_bg_color", "#000000")).toBe("rgba(0,0,0,0.45)");
    expect(brandColorValue("player_color", "#FF0000")).toBe("#ff0000");
    expect(brandColorValue("icon_color", "#fff")).toBe("#ffffff");
  });

  it("hex → HSV → hex wraca do tej samej wartości (próbnik nie zmienia koloru samym otwarciem)", () => {
    const samples = ["#000000", "#ffffff", "#16a34a", "#808080", "#ff0000", "#00ff00", "#0000ff", "#010203", "#fefdfc", "#7f8081"];
    // Do tego siatka po całej przestrzeni RGB.
    for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 17) for (let b = 0; b < 256; b += 51) {
      samples.push("#" + [r, g, b].map((c) => c.toString(16).padStart(2, "0")).join(""));
    }
    for (const hex of samples) expect(hsvToHex(hexToHsv(hex)), hex).toBe(hex);
  });

  it("hsvToHex: narożniki pola nasycenie × jasność i pełny obrót odcienia", () => {
    expect(hsvToHex({ h: 0, s: 100, v: 100 })).toBe("#ff0000");
    expect(hsvToHex({ h: 120, s: 100, v: 100 })).toBe("#00ff00");
    expect(hsvToHex({ h: 240, s: 100, v: 100 })).toBe("#0000ff");
    expect(hsvToHex({ h: 360, s: 100, v: 100 })).toBe("#ff0000");
    expect(hsvToHex({ h: 200, s: 0, v: 100 })).toBe("#ffffff");
    expect(hsvToHex({ h: 200, s: 100, v: 0 })).toBe("#000000");
    // Wartości spoza zakresu są przycinane.
    expect(hsvToHex({ h: -120, s: 150, v: 150 })).toBe("#0000ff");
  });
});
