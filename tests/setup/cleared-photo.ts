import type { Types } from "mongoose";
import { MediaAsset } from "@/server/models";

/** H25.3: every ad needs at least one photo, so tests that publish give the draft one cleared photo. */
export async function clearedPhotoId(ownerId: string | Types.ObjectId) {
  const asset = await MediaAsset.create({
    ownerId,
    kind: "image",
    objectKey: `/uploads/test-${Math.random().toString(36).slice(2)}.jpg`,
    status: "cleared",
    clearedAt: new Date(),
    contentType: "image/jpeg",
  });
  return asset._id;
}
