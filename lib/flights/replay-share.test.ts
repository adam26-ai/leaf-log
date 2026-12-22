import { describe, expect, it } from "vitest";
import { readReplayShare, replaySharePath, type ReplayShareAudience } from "./replay-share";

describe("replay share links", () => {
  it.each<ReplayShareAudience>(["public", "friends"])("preserves flight IDs, the playhead and opening modes in a %s link", audience => {
    const options = { seconds: -15, basemap: "streets", camera: "orbit" } as const;
    const companionIds = ["yz70", "ui-demo-feed-four-silver"];
    const url = new URL(replaySharePath("8d24", companionIds, options, audience), "http://localhost");
    const query = { ...Object.fromEntries(url.searchParams), with: url.searchParams.getAll("with") };
    expect(readReplayShare(query)).toEqual({ audience, companionIds, options });
  });

  it("ignores ordinary flight page links and unsupported opening modes", () => {
    expect(readReplayShare({ with: "yz70", at: "10" })).toBeNull();
    expect(readReplayShare({ replay: "1", with: ["yz70", "yz70", "?"], at: "1e9", map: "unknown", camera: "manual" }))
      .toEqual({ audience: "public", companionIds: ["yz70"], options: { seconds: undefined, basemap: undefined, camera: undefined } });
  });
});
