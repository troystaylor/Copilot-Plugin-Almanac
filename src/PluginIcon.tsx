import { useState } from "react";
import type { Plugin } from "./types";

const PALETTE = ["#0f6cbd", "#107c10", "#8764b8", "#c239b3", "#ca5010", "#038387", "#986f0b", "#5c2e91"];

export function colorFor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

/**
 * Publisher logo shown the way the Copilot Plugin Catalog does: a plain image, contained, with no tile or
 * background, inside a box 16px larger than the image. The site's own icon is the fallback when the plugin has
 * no logo or the image fails to load.
 */
export function PluginIcon({ plugin, size }: { plugin: Plugin; size: number }) {
  const [failed, setFailed] = useState(false);
  const box = { width: size + 16, height: size + 16 };
  const hasLogo = plugin.iconUrl && !failed;

  return (
    <span className="logo-box" style={box} aria-hidden="true">
      <img
        src={hasLogo ? plugin.iconUrl : "/favicon.svg"}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        className="logo"
        onError={() => setFailed(true)}
      />
    </span>
  );
}
