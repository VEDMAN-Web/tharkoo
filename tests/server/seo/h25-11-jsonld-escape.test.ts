import { describe, expect, it } from "vitest";
import { jsonForScript } from "@/lib/jsonld";

describe("H25.11 structured data in a script tag", () => {
  it("an ad title cannot close the script tag, and the data reads back unchanged", () => {
    const data = { name: 'Sofa </script><script>alert(1)</script> & <!-- "x" \u2028' };
    const out = jsonForScript(data);
    expect(out).not.toMatch(/[<>&\u2028]/);
    expect(JSON.parse(out)).toEqual(data);
  });
});
