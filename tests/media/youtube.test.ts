import { describe, expect, it } from "vitest";
import { parseYouTubeId } from "../../src/server/media/images";

const ID = "dQw4w9WgXcQ";

describe("parseYouTubeId", () => {
  it("extracts ids from standard watch URLs", () => {
    expect(parseYouTubeId(`https://www.youtube.com/watch?v=${ID}`)).toBe(ID);
    expect(parseYouTubeId(`https://youtube.com/watch?v=${ID}`)).toBe(ID);
    expect(parseYouTubeId(`https://m.youtube.com/watch?v=${ID}`)).toBe(ID);
    expect(parseYouTubeId(`https://music.youtube.com/watch?v=${ID}`)).toBe(ID);
    expect(parseYouTubeId(`https://www.youtube.com/watch?t=42s&v=${ID}`)).toBe(ID);
    expect(parseYouTubeId(`http://www.youtube.com/watch?v=${ID}`)).toBe(ID);
    expect(parseYouTubeId(`  https://www.youtube.com/watch?v=${ID}  `)).toBe(ID);
  });

  it("extracts ids from youtu.be share links", () => {
    expect(parseYouTubeId(`https://youtu.be/${ID}`)).toBe(ID);
    expect(parseYouTubeId(`https://youtu.be/${ID}?t=12`)).toBe(ID);
    expect(parseYouTubeId(`https://youtu.be/${ID}/`)).toBe(ID);
  });

  it("extracts ids from shorts and embed URLs", () => {
    expect(parseYouTubeId(`https://www.youtube.com/shorts/${ID}`)).toBe(ID);
    expect(parseYouTubeId(`https://youtube.com/shorts/${ID}?feature=share`)).toBe(ID);
    expect(parseYouTubeId(`https://www.youtube.com/embed/${ID}`)).toBe(ID);
    expect(parseYouTubeId(`https://www.youtube-nocookie.com/embed/${ID}`)).toBe(ID);
  });

  it("accepts bare 11-character ids", () => {
    expect(parseYouTubeId(ID)).toBe(ID);
    expect(parseYouTubeId(`  ${ID}  `)).toBe(ID);
    expect(parseYouTubeId("abcDEF_12-3")).toBe("abcDEF_12-3");
  });

  it("rejects invalid inputs", () => {
    expect(parseYouTubeId("")).toBeNull();
    expect(parseYouTubeId("   ")).toBeNull();
    expect(parseYouTubeId("short")).toBeNull();
    expect(parseYouTubeId(`${ID}x`)).toBeNull();
    expect(parseYouTubeId("dQw4w9WgXc!")).toBeNull();
    expect(parseYouTubeId("https://vimeo.com/123456789")).toBeNull();
    expect(parseYouTubeId("not a url")).toBeNull();
    expect(parseYouTubeId("javascript:alert(1)")).toBeNull();
    expect(parseYouTubeId("https://www.youtube.com/watch")).toBeNull();
    expect(parseYouTubeId("https://www.youtube.com/watch?v=tooshort")).toBeNull();
    expect(parseYouTubeId(`https://www.youtube.com/watch?v=${ID}extra`)).toBeNull();
    expect(parseYouTubeId(`https://youtu.be/${ID}/extra`)).toBeNull();
    expect(parseYouTubeId(`https://www.youtube.com/channel/${ID}`)).toBeNull();
    expect(parseYouTubeId(`https://www.youtube.com/shorts/${ID}/extra`)).toBeNull();
    expect(parseYouTubeId(`https://example.com/watch?v=${ID}`)).toBeNull();
  });
});
