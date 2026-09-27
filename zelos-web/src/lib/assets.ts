import manifest from "../data/asset-provenance.json";
import { brand } from "../config/brand";
const files = Object.keys(manifest);
export const asset = (prefix: string) =>
  prefix === "zelos-logo"
    ? brand.logo
    : prefix === "zelos-orbit"
      ? brand.mascot
      : "/assets/" + (files.find((name) => name.startsWith(prefix)) || prefix);
