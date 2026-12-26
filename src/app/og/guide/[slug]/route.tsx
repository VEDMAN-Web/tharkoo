import { ImageResponse } from "next/og";
import { GUIDE_IMAGE } from "@/lib/content/guide-image";
import { getBlog } from "@/lib/queries";

export const dynamic = "force-dynamic";

/** H27.1: a 1200 x 630 picture for a published guide: its title on the brand colours. Unknown and draft guides answer 404. */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const post = /^[a-z0-9-]{1,80}$/.test(slug) ? await getBlog(slug) : null;
  if (!post?.title) return new Response("Not found", { status: 404 });
  const title = post.title.replace(/\s*\|\s*Tharkoo$/, "").slice(0, 110);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "72px 80px", background: "linear-gradient(120deg, #fff0f7, #f5f0ff 55%, #fff8ec)", color: "#110520" }}>
        <div style={{ display: "flex", fontSize: 34, color: "#a8124f" }}>Tharkoo guide</div>
        <div style={{ display: "flex", fontSize: title.length > 60 ? 64 : 78, lineHeight: 1.12, letterSpacing: "-0.03em" }}>{title}</div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 30, color: "#4a2870" }}>
          <div style={{ display: "flex" }}>tharkoo.com</div>
          <div style={{ display: "flex", width: 220, height: 14, borderRadius: 7, background: "linear-gradient(90deg, #d1137a, #7c3aed)" }} />
        </div>
      </div>
    ),
    { ...GUIDE_IMAGE, headers: { "cache-control": "public, max-age=86400, s-maxage=604800" } },
  );
}
